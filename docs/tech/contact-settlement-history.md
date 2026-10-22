# Liquidación neta con cobros históricos

Los asientos anteriores a la introducción de `kind` conservan `adjustment`.
Un asiento negativo de contacto vinculado a un movimiento `income` representa
un cobro que reduce el crédito, aunque el movimiento tenga `source: mcp`.
La clasificación compartida de cuenta corriente y patrimonio reconoce ese
caso al leer. No modifica importes, movimientos ni asientos históricos y no
necesita migración de datos o esquema. Los saldos iniciales negativos sin
movimiento conservan su carácter de deuda; los tipos explícitos tienen prioridad.

Caso de regresión sintético: crédito histórico 203.404 y su cobro 203.404,
recuperos abiertos 56.980, gasto pagado por contacto 6.386,40. Antes, el bruto
mostraba crédito 260.384 y deuda 209.790,40. El neto 50.593,60 era correcto,
pero la compensación cerraba todos los recuperos como `netting` y el efectivo
quedaba como ingreso genérico sin reservarlo para la tarjeta.

Ahora el bruto pendiente es crédito 56.980 / deuda 6.386,40. La liquidación
existente compensa exactamente 6.386,40 (`netting`) y registra los 50.593,60
recibidos como cobros reales (`cash`), vinculados a sus recuperos. Las entradas
de compensación no afectan cuentas y el ingreso nunca es 56.980. Se conservan
el recibo idempotente, el bloqueo por usuario y los asientos de reversión.

La reserva de tarjeta sólo incorpora efectivo cobrado hasta el faltante de
cobertura actual, usando el servicio de cobro existente. La compensación no
crea dinero ni vuelve a consumir categorías. Si la tarjeta ya está cubierta,
el efectivo queda en Para asignar; si sigue descubierta por la porción
compensada, ese faltante sigue visible y se cubre mediante el flujo existente
con fondos reales. No se reserva dinero ficticio para ocultarlo.

Verificación: fixtures PostgreSQL para neto completo, reintento concurrente,
claves distintas concurrentes, compensación pura, cobros parciales, reversión,
históricos inmutables, reservas de tarjeta y cobertura previa. La corrección
no registra ningún cobro real durante su desarrollo. Antes de una liquidación
real hay que releer cuenta, contacto y recuperos para descartar duplicados.

Rollback: revertir esta unidad vuelve a la clasificación anterior; no deshace
liquidaciones. Los recibos nuevos usan tipos explícitos y conservan su auditoría.
