# Liquidar gastos identificados sin interpretar ajustes manuales

Un contacto puede tener recuperos abiertos y gastos pagados por él, además de
ajustes manuales antiguos sin vínculos que expliquen su significado. El neto
de esos ajustes no permite concluir que fueron anulaciones o cobros. La opción
compartida web/mobile **Liquidar gastos identificados** permite seleccionar
recuperos y deudas de gastos concretos; los demás asientos quedan intactos.

El contrato opcional `contactsSettle.scope` contiene `recoveries` y `debts`,
cada uno con pares `{id, amount}` observados en la vista previa. `amount` es
el pendiente completo observado, no una asignación arbitraria. Las deudas
elegidas se compensan completamente; el efectivo puede ser parcial. Se admite
cobro o compensación pura, no pago con selección. El flujo general permanece
compatible cuando se omite `scope`.

Ejemplo sintético: recuperos 56.980, deuda por verdulería 6.386,40 y cuatro
ajustes manuales +18.000/+18.000/−18.000/−18.000. El bruto general es
92.980/42.386,40 y el neto 50.593,60. Al seleccionar los recuperos y sólo la
verdulería, el recibo registra netting 6.386,40 y efectivo 50.593,60. Los gastos
identificados quedan en cero. Los ajustes siguen visibles con +36.000/−36.000:
neto total cero **no significa** que se haya conciliado esa historia.

## Invariantes y auditoría

- La transacción toma el bloqueo por usuario existente. Revalida propietario,
  contacto, moneda, tipo de deuda e importes observados. Duplicados, IDs ajenos,
  filas cerradas o importes desactualizados se rechazan antes de escribir.
- Se conserva el recibo único por usuario/clientMutationId. La selección se
  normaliza por ID y la comparación del JSON es recursiva, independiente del
  orden de claves que PostgreSQL devuelve. Un resultado perdido se reintenta
  con la misma clave y el mismo alcance, sin otro cobro.
- `ContactSettlement.request.scope` guarda la selección. `detail.scope` y
  `detail.debts` guardan el alcance y el consumo por asiento, junto con los
  recuperos, efectivo y reservas que ya auditaba el flujo general.
- Una deuda explícita sólo se ofrece por su remanente tras asignaciones activas.
  Una liquidación general anterior con compensación/pago pero sin asignación
  por asiento impide seleccionar deudas de esa moneda: no se inventa trazabilidad.
  La reversión existente restaura recuperos y disponibilidad de deuda mediante
  el recibo revertido; no elimina originales.
- No hay ingreso genérico de respaldo si faltan recuperos seleccionados.
  El efectivo se registra mediante settleRecovery. Sólo cobros reales de
  recuperos de tarjeta pueden fondear reservas, hasta el faltante de cobertura.
  La compensación no crea dinero ni vuelve a consumir la categoría del gasto.
- No se infieren anulaciones por texto, fecha, importe o neto cero; tampoco
  se modifica contactGross para ocultar obligaciones manuales legítimas.

No requiere migración de esquema ni backfill: usa los JSON de auditoría
existentes. No reescribe historia ni clasifica los ajustes antiguos. Revertir
el código no revierte liquidaciones; los recibos conservan los tipos contables
existentes y se deshacen mediante el contramovimiento auditado de la app.

## Validación

Fixtures PostgreSQL con once recuperos y mezcla cash/card, ajustes ambiguos,
deuda identificada, historial intacto, efectivo neto, cobertura de tarjeta,
selección parcial, compensación pura, cobros parciales, reversión, concurrencia,
duplicados, propiedad, monedas y selección desactualizada. Los tests previos
del flujo general continúan pasando. El E2E recorre web y el mismo workspace
usado por mobile contra la API real local; simula una respuesta perdida tras
ejecutar el cobro y verifica que reintentar no lo duplique.
