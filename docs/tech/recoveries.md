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

## Cancelación por acuerdo sin cobro

`recovery.cancel` y `recoveryCancel` comparten `cancelRecovery`. Reciben
`recoveryId`, `amount` positivo (hasta cuatro decimales), `reason` obligatorio
(hasta 500 caracteres) y `clientMutationId` UUID. La clave identifica una
operación: repetir los mismos datos devuelve su resultado; cambiarlos falla.
El bloqueo por usuario serializa cancelaciones, cobros y borrados.

Se conserva el gasto original. Una cancelación total marca el recupero como
`cancelled`, con `settlementKind: non_monetary`; una parcial separa la parte
cancelada y mantiene abierto el resto. El ajuste hijo guarda motivo, solicitud
y resultado, y resta el importe de la cuenta corriente mediante un asiento
inmutable. El legado sin contacto sigue siendo migrable, incluida su cancelación.
No se crea ingreso ni se modifica cuenta bancaria, efectivo o deuda de tarjeta.
El ajuste y el gasto resuelto no pueden borrarse ni reclasificarse.

La pérdida se reconoce como costo propio en reportes e historial de la categoría.
En efectivo, consume presupuesto de la categoría para un desembolso ya realizado:
la disminución del sobre se reconcilia con Para asignar, sin agregar dinero real.
En tarjeta, usa el consumo por monedas del gasto original: sólo los fondos ya
existentes pasan a la reserva de pago. La parte sin fondos deja descubierto y
no aumenta Para asignar. No convierte moneda ni paga la tarjeta. Una tarjeta ya
cubierta o pagada puede quedar con exceso de reserva, liberable mediante el flujo
existente; nunca se reduce su deuda por esta cancelación. Si se necesita una
cotización y no está disponible, se rechaza toda la operación. Categorías o
reservas archivadas requieren revisión antes de cancelar.

La migración `20261022220000_recovery_cancellation` agrega el valor `cancelled`
al enum; no modifica registros históricos. Debe desplegarse antes del código.
No hay reversión de cancelación implementada: una corrección posterior necesita
un flujo compensatorio auditable, nunca SQL ni borrado del historial. Retirar la
función de la UI no debe retirar la lectura de estados y ajustes ya registrados.

En compras [convertidas a cuotas](installment-conversion.md), la reserva respalda
la deuda contabilizada más los compromisos convertidos aún futuros. El diferimiento
no libera reservas ni duplica presupuesto o recuperos.
