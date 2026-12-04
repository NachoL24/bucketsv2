# Cierre, vencimiento y movimientos de un resumen

- Los días habituales son opcionales y sirven como referencia. Nunca deciden qué se debe pagar ni sustituyen las fechas confirmadas de un resumen.
- Cada resumen guarda su fecha local de cierre y su vencimiento real. Enlazar cargos y pagos existentes con los movimientos que muestra el banco: el importe aplicado de un pago no puede superar el importe asentado. El enlace es reversible y no crea un movimiento.
- La cobertura de un recupero usa el vencimiento guardado del resumen asociado a su cargo y no confunde un pago marcado del resumen anterior con el pago de esa compra. Un cargo sin vínculo sigue requiriendo fecha verificada; no se infiere por el día habitual.
- Primera entrega vía MCP y API web autenticada. No importa, crea ni paga resúmenes por sí sola; no guarda promesas de cobro ni cambia los sobres.
