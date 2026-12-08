# RFC: presupuesto multimoneda y cierre mensual

Estado: propuesta para revisar. El primer PR de producto agrega una consulta MCP de lectura. No cambia el historial contable, no crea reservas permanentes ni cierra meses.

## Problema

Hoy el saldo de una cuenta, lo que se puede gastar, «Para asignar» y lo que queda en un sobre son números distintos. En particular, los dólares ya cobrados pueden respaldar compras en pesos sin estar en Galicia. Mostrar un faltante por moneda no alcanza para saber si el presupuesto tiene respaldo.

## Modelo propuesto

1. **Cuentas y movimientos.** Conservar montos y monedas originales. El sueldo cuenta cuando se acredita; los cambios entre cuentas propias se registran con lo que salió y entró. Cambiar moneda o fondear un sobre no es un gasto ni un ingreso.
2. **Disponible para gastar.** Caja acreditada menos ahorro protegido, deuda registrada, cuotas futuras y otros importes ya comprometidos. Una reserva que cubre una obligación no vuelve a restarse. Un reintegro esperado o un importe a cobrar no se trata como caja; la compensación con un contacto solo cuenta cuando se registra.
3. **Para asignar y sobres.** Para asignar es el disponible que todavía no tiene destino. Mostrar cuánto se puede gastar por sobre y qué asignaciones exceden el respaldo total. Si faltan fondos, informar el faltante conjunto sin elegir en silencio qué sobre se desfinancia.
4. **Estimación en pesos.** Usar una referencia manual ARS/USD para el total y cada sobre. Ignacio usa ARQ como referencia. El sistema solo muestra fuente y fecha cuando estén registradas; la cotización estimada no cambia gastos históricos ni promete un monto de liquidación.
5. **Tarjetas y cuotas.** La compra se descuenta una vez. El pago cancela deuda y baja la caja en el mismo importe. Cuando una cuota pasa al resumen debe dejar de contarse como futura. Guardar el compromiso total y ofrecer reservarlo cuando alcance; no hacer una reserva parcial sin explicitarla.

## Ahorros y corte de mes

Propuesta a validar: distinguir **dinero protegido** por propósito y **cuentas donde está depositado**. Un fondo puede estar en una cuenta dedicada o representar solo parte de una billetera. Si también se muestra en un sobre, es la misma plata y se excluye una vez. No inferir vínculos por igualdad de nombre o monto.

El corte usa la fecha local del presupuesto (La Plata para el caso de Ignacio). Al abrir el mes siguiente:

- Excedentes operativos vuelven a Para asignar. La apertura del sobre operativo es cero antes de imputar gastos del mes nuevo.
- Los negativos operativos del mes anterior quedan en su historial. Una obligación pendiente sigue visible y respaldada aparte, sin otro gasto.
- La protección de ahorros y las reservas de obligaciones continúan. Los movimientos y saldos de cuentas no se reescriben.
- La primera entrega del cierre debe ser una **vista previa reproducible**. Mostrar qué vuelve, qué queda reservado y cómo quedan total, sobres y Para asignar. No aplicar cierre ni recalcular meses previos por defecto.

## Casos de aceptación (montos ficticios)

| Caso | Resultado esperado |
| --- | --- |
| USD 500 a ARS 1.700/USD; Súper asignado ARS 300.000. Compra Visa ARS 120.000; cambio USD 100 por ARS 169.000; pago Visa ARS 120.000. | Disponible ARS 850.000 → 730.000 → 729.000 → 729.000. Súper queda en ARS 180.000. La diferencia al cambiar es de cotización. |
| ARS 300.000 disponibles: ARS 100.000 Súper y ARS 200.000 sin asignar. | Próxima apertura: Súper ARS 0, Para asignar ARS 300.000; mismo disponible total. |
| ARS 500.000 caja y tres cuotas reservadas de ARS 100.000. | Disponible ARS 200.000 al planificar, cuando se contabiliza la primera cuota y al pagarla. |
| ARS 350.000 asignados con ARS 300.000 de respaldo. | Faltante ARS 50.000; no afirmar que cada sobre se puede gastar íntegramente. |
| Una reserva figura en su cuenta y su sobre; otra protege solo parte de una billetera. | La primera se excluye una vez; la parte operativa de la billetera sigue disponible. |
| Un gasto en el último milisegundo del 30/11 en La Plata (02:59:59.999 UTC del 1/12). | Queda en noviembre. Un cargo posterior al corte pertenece al mes nuevo. |

## Entregas

1. **Historial:** corregir el sentido del tipo de cambio y validar ambos sentidos antes de confiar en los cierres históricos.
2. **Consulta MCP:** sumar una lectura optativa del modelo con protección declarada por IDs, sin inferirla ni modificar el dashboard. Contrastar el resultado con el libro y probar deudas, cuotas y protección.
3. **Diseño pendiente:** decidir dónde guardar protección y qué hacer cuando no alcanza para todos los sobres. Después hacer la vista previa de apertura/cierre y validarla con el usuario antes de proponer persistencia, migración o cambios de UI. Mantener el libro contable como fuente de los movimientos.

### Apertura operativa desde hoy (#192)

El reinicio del presupuesto y el cierre conciliado de un período son operaciones
distintas. El reinicio desde hoy usa un punto de corte actual y no requiere
conciliar un mes anterior ni crea resúmenes para cuentas de débito.

- Mostrar «Para asignar» y los sobres antes y después, con la misma tasa de
  referencia y las mismas obligaciones. Volver a cero no crea efectivo.
- Compensar los saldos acumulados de sobres comunes en sus monedas nativas;
  conservar gastos y fondeos históricos. Los saldos negativos anteriores no
  se trasladan al saldo inicial. El historial debe mostrar el ajuste efectivo
  dentro del mes, no moverlo al inicio del mes ni reetiquetar las compras.
- Excluir de ambos ajustes los sobres protegidos y los de pago de tarjeta.
  Preservar deuda bruta, recuperos confirmados, cuotas, efectivo y ahorros.
  Si un sobre respalda cuotas pendientes, conservar lo que las cubre en su
  moneda original; devolver únicamente el excedente.
  Una compra impaga no puede reducir el efectivo disponible dos veces.
- Separar «simulación» y «confirmación». La confirmación tiene que usar un
  comprobante de la vista revisada, verificar la revisión del libro (también
  ante cambios de cotización, fondeos y pagos) e impedir el doble reinicio
  por reintentos. Sin ejecutar el reinicio cuando cambia el presupuesto.
- Para preservar la apertura confirmada, un sobre reiniciado no admite
  movimientos monetarios con fecha anterior al corte ni cambios a su fondeo
  de meses anteriores. Las correcciones se registran después del corte.
  Las cuentas de débito, los sobres protegidos y el fondeo actual siguen abiertos.
- Validar aplicación, idempotencia y paridad de web y MCP con datos sintéticos
  antes de ofrecer una confirmación con saldos reales.
