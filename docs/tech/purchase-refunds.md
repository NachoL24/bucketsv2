# Reintegros de compras

`movement.refund` (tRPC) y `refund_purchase` (MCP, `buckets:write`) registran una
**devolución ya acreditada por el comercio** sobre un `expense` o `credit_expense`.
No solicitan el reintegro al comercio ni mueven dinero fuera de Buckets.
`movement.refunds` / `list_purchase_refunds` permiten consultar la auditoría.

## Contrato

- `purchaseId`: movimiento original, propiedad del usuario autenticado.
- `amount`: total positivo, string decimal, hasta cuatro decimales.
- `contactAmount`: parte del reintegro que pertenece al contacto, explícita incluso
  si es cero. La parte propia es `amount - contactAmount`. Esto permite devolver un
  ítem 50/50 dentro de un carrito que tenía otro reparto agregado.
- `occurredAt`: fecha efectiva de acreditación, ISO 8601 con zona horaria.
- `description`: concepto de 1–500 caracteres.
- `clientMutationId`: UUID estable por reintegro. Repetir exactamente el mismo
  payload devuelve el mismo resultado; cambiarlo con esa clave produce conflicto.
  Ante resultado incierto, consultar el historial; no generar otra clave a ciegas.

Se validan acumulados total, parte propia y parte del contacto contra la compra.
La operación usa bloqueo por usuario y transacción, igual que cobros y
liquidaciones. Un vínculo compuesto `(originalPurchaseId,userId)` impide enlazar
compras de otro usuario. El movimiento original, sus cobros y su reparto no se
reescriben. Las devoluciones y las compras con devoluciones no se pueden borrar ni
reclasificar con los comandos existentes.

## Efectos

- Cuenta bancaria/efectivo: suma el crédito en la **misma cuenta y moneda** de la
  compra. Por ahora no admite devolución en otra cuenta ni conversiones FX.
- Tarjeta: reduce deuda mediante una pata saliente de tarjeta. Puede dejar un saldo
  acreedor; no crea dinero en la cuenta bancaria ni un pago ficticio de tarjeta.
- Contacto: cancela su parte pendiente en recuperos, conservando los fragmentos
  cobrados. Los fragmentos cancelados llevan `settlementKind=refund`, nunca `cash`.
  Si ya había pagado esa parte, el excedente queda como deuda hacia el contacto.
  La devolución requiere un contacto canónico si hay parte compartida: las compras
  legacy se deben vincular primero, no se infiere identidad por nombre.
- Reportes: la parte propia es costo negativo en la fecha del reintegro, no ingreso.
  El historial mantiene ambos movimientos y expone el ID de la compra original.
- **Presupuesto sin reasignación automática:** no restaura categorías ni libera
  reservas. Las reservas pueden haberse gastado al pagar la tarjeta; invertir los
  slices históricos fabricaría liquidez. El resultado devuelve `budgetPolicy:
  unchanged` y el bucket de pago. Revisar la cobertura resultante y usar los flujos
  explícitos de liberación/fondeo si corresponde. Un saldo acreedor nunca permite
  retirar más que el dinero realmente reservado.

La reversión automática de una liquidación de contactos que afectó una compra
luego reintegrada se bloquea: no puede recrear recuperos cancelados por el comercio.
No hay reversión/edición de reintegro en esta versión; una devolución de una compra
pagada por el contacto (`contact_expense`) tampoco se admite.

## Ejemplo de regresión

Compra ARS 100.904; parte propia ARS 80.904; contacto ARS 20.000. Ya cobrado
ARS 3.720,70. Un reintegro de ARS 5.999, repartido ARS 2.999,50 por persona, reduce
el recupero abierto de ARS 16.279,30 a ARS 13.279,80. El cobro previo permanece
intacto; la deuda de tarjeta baja ARS 5.999; no cambia el saldo bancario.

## Publicación

Aplicar la migración `20261110150000_purchase_refunds` y desplegar el código antes
de refrescar el conector MCP. Abrir o mergear una PR no actualiza por sí solo el
servicio. No se aplican reintegros reales como parte de las migraciones/tests.

En staging, las compras con recuperos cancelados sin cobro requieren revisión
antes de un reintegro: no se presume que esa parte se cobró. Tampoco se permite
corregir el medio de pago de una compra que ya tiene reintegros.
