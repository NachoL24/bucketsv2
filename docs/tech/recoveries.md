# Cobros de gastos compartidos

App y MCP cobran mediante `settleRecovery`. Cada cobro crea un ingreso real,
reduce el pendiente y registra el asiento del contacto en una sola transacción.
Un gasto en efectivo/débito deja el ingreso completo en Para asignar.

Para gastos de tarjeta, el cobro reserva como máximo el faltante de cobertura
total: deuda menos firme y slices extranjeros valuados a la referencia vigente.
No convierte esos slices ni modifica la deuda. El resto queda en Para asignar.
La asignación se redondea hacia abajo a cuatro decimales para no sobre-reservar.
Tarjetas pagadas, cubiertas o archivadas no reciben fondeo adicional. Si falta
la referencia y hay slices extranjeros, se registra el cobro sin fondear y se
devuelve `allocationReason: missing_fx`. La app explica ese resultado.

`clientMutationId` es un UUID obligatorio que identifica un cobro, incluso parcial.
Reintentar con el mismo UUID y datos devuelve el resultado original sin nuevas
escrituras. Cambiar los datos con ese UUID falla; otro cobro usa otro UUID.
La app conserva la clave en sessionStorage hasta recibir confirmación.
Los cobros se serializan por usuario para evitar doble cobro y doble cobertura.
MCP devuelve `reservedAmount`, `unallocatedAmount`, moneda, motivo e IDs vinculados.

El fondeo es un movimiento hijo del ingreso. Los endpoints de borrado bloquean
el cobro, su fondeo y el gasto que ya tiene cobros, incluso en registros históricos
sin asiento de contacto. Deshacer un cobro requiere una futura reversión con
movimientos y asientos compensatorios; borrar sólo una parte no está permitido.
La relación padre/hijo también conserva el vínculo auditable y su FK en la DB.

Este cambio no reasigna cobros históricos. La cobertura es global por tarjeta:
no existe una imputación de pagos a consumos individuales.

Capturas del flujo real contra PostgreSQL temporal, con datos sintéticos:
[reserva/excedente](screenshots/recovery-reservation.png) y
[falta de cotización](screenshots/recovery-missing-fx.png).
