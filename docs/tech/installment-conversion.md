# Conversión auditada de una compra existente a cuotas

La operación `installmentConvert` (API de features) / `convert_expense_to_installments`
(MCP) convierte una compra **ya contabilizada por su total**. No crea una segunda
compra ni edita el movimiento original. Requiere la migración
`20261116120000_installment_conversion` y regenerar Prisma Client.

## Contabilidad

- El gasto original conserva ID, importe, fecha, clasificación, parte propia,
  recuperos y asientos de contacto. Los cobros previos, incluidos parciales, quedan
  intactos. El presupuesto sigue consumido una sola vez por la compra completa.
- Un movimiento `adjustment` de origen `installment_deferral`, exclusivamente de
  cuenta, resta el total futuro a la deuda actual. Tiene la fecha contable del
  gasto original y se vincula mediante FK a la serie. No es un pago, un reintegro
  ni un ajuste de saldo absoluto. La auditoría conserva motivo, usuario, clave,
  campos originales, recuperos, IDs del ledger y cronograma exacto.
- La cuota 1 queda confirmada y vinculada al gasto original. Su importe es el neto
  de **gasto original + diferimiento**; el importe bruto del movimiento vinculado
  sigue siendo el de toda la compra. Los consumidores deben leer `items[].amount`
  para mostrar el importe de cada cuota.
- Confirmar una cuota futura crea únicamente un `adjustment` de origen
  `installment_posting` que aumenta la deuda de tarjeta. No hay otra afectación
  de presupuesto, reserva, gasto en reportes o deuda de contacto. La fecha de
  contabilización predeterminada es la medianoche de la fecha explícita de la cuota en la zona
  horaria del usuario; puede enviarse
  `occurredAt` para usar la fecha real del cargo.
- Las reservas existentes (incluidos slices extranjeros y fondeos de cobros)
  permanecen intactas. Cobertura, retiro de excedente, liberación de slices y
  nuevos cobros consideran deuda actual **más** compromisos futuros convertidos.
  El archivado exige saldo contabilizado cero y ninguna cuota convertida futura,
  incluso si existe un pago anticipado que compensa su importe. Estas operaciones
  se serializan con conversión/confirmación mediante el lock de usuario.
- `list_installment_series` / `installmentList` devuelve deuda futura, proyección por mes,
  cronograma y auditoría. El saldo de cuenta y los indicadores que ya lo usan
  representan deuda contabilizada, no deuda futura. La UI actual del extracto
  mostrará el gasto bruto y el diferimiento como renglones separados; no se agregó
  una pantalla para convertir ni se cambió el cálculo global de patrimonio.

Los primeros N−1 importes se redondean hacia abajo a centavos; la última cuota
absorbe el remanente. La suma siempre coincide con el total. Esto aplica a la
**conversión**; no cambia la precisión histórica de las series ordinarias.

## Contrato y uso para PSA (ejemplo, no ejecutado)

Se necesitan el ID del gasto y las tres fechas reales de los resúmenes. No se
pueden inferir del importe o del nombre de la tarjeta. Elegir una clave UUID nueva
para esta conversión y conservar exactamente el mismo payload para reintentar.
Los marcadores de fecha siguientes deben reemplazarse por las fechas reales en
formato `YYYY-MM-DD` antes de enviar el request:

```json
{
  "movementId": "<UUID del gasto PSA existente>",
  "clientMutationId": "<UUID nuevo para esta conversión>",
  "expectedTotal": "103000",
  "dueDates": ["<fecha real cuota 1>", "<fecha real cuota 2>", "<fecha real cuota 3>"],
  "reason": "Corregir PSA cargado por total: compra en tres cuotas"
}
```

MCP: llamar `convert_expense_to_installments` con ese objeto (permiso
`buckets:write`), luego `list_installment_series` (`buckets:read`). En la API autenticada:

```json
{
  "operation": "installmentConvert",
  "input": {
    "movementId": "<UUID del gasto PSA existente>",
    "clientMutationId": "<UUID nuevo para esta conversión>",
    "expectedTotal": "103000",
    "dueDates": ["<fecha real cuota 1>", "<fecha real cuota 2>", "<fecha real cuota 3>"],
    "reason": "Corregir PSA cargado por total: compra en tres cuotas"
  }
}
```

El cuerpo se envía a `POST /api/features`
con la sesión/origen o bearer móvil admitidos por la API existente.
La respuesta contiene `id` (serie), `sourceMovementId` y `deferralMovementId`.

PSA queda en 34.333,33 + 34.333,33 + 34.333,34; diferimiento inicial 68.666,67.
El recupero original de 51.500 conserva su ID y estado. Si había cobros, conserva
el pendiente y toda su historia. Con deuda inicial 692.752,18, la deuda actual
resultante sería 624.085,51, manteniendo 68.666,67 de compromiso futuro. Esta
aritmética está cubierta con datos sintéticos; no se consultaron ni cambiaron
registros reales.

Para cuotas 2 y 3, enviar `confirm_installment` con el `id` del ítem devuelto por
`list_installment_series` (API: `installmentConfirm`). El mismo ítem se confirma una sola
vez incluso con solicitudes concurrentes. Reintentar con otra fecha explícita
tras confirmar devuelve conflicto. No se acepta `existingMovementId` ni `rate`
para series convertidas: vincular otro gasto duplicaría el consumo ya registrado.

## Guardas y límites

La transacción bloquea al usuario y crea diferimiento, serie, cuotas y evento
juntos. Si falla cualquiera, no queda ninguna escritura. Una clave repetida con
el mismo request devuelve los IDs originales incluso después de modificar fechas
de cuotas. Cambiar el request con esa clave o intentar convertir nuevamente el
mismo gasto con otra clave devuelve conflicto. Hay restricciones únicas de DB y
FKs con propietario para reforzar la exclusión y conservar las referencias.

Se rechazan: compras con reintegros previos o recuperos cancelados sin cobro, gasto ajeno/inexistente, tipo distinto de `credit_expense`, tarjeta o
categoría archivada, monedas/vínculos inconsistentes, gasto recurrente o hijo,
gasto ya asociado a cuotas, marcas de cobertura histórica ausentes, total distinto
del esperado, importe con fracción de centavo, menos de dos cuotas o importes que
no alcancen, fechas inválidas/repetidas/no crecientes. Las series ordinarias siguen
usando su flujo previo.

No se permite borrar la compra, el diferimiento ni los cargos confirmados;
tampoco reclasificar la compra o cancelar las proyecciones de una conversión.
Los reintegros de comercio posteriores a una conversión también se rechazan hasta
contar con una reversión que contemple el cronograma. Cancelar una obligación exigiría una reversión contable específica, fuera de este
alcance. Sí se pueden cambiar las fechas o adelantar cuotas con las operaciones
existentes y su auditoría.

La UI de conversión y la presentación agrupada en el extracto quedan pendientes.
Este contrato soporta la operación desde MCP/API sin depender de esa UI. Los
reportes de gasto conservan el consumo original; no distribuyen el costo propio
entre meses. Publicar esta mejora y aplicar su migración no ejecuta ninguna
conversión: el caso real requiere un request explícito con las fechas verificadas.
