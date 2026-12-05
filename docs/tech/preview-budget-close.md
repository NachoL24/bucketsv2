# Previsualizar el cierre del presupuesto

En el dashboard, entrá a **Previsualizar cierre**. Para MCP llamá a `preview_budget_close` (solo lectura, con los mismos permisos que `get_overview`). Ambos usan el mismo cálculo y la moneda y zona horaria configuradas por el usuario.

1. Confirmá qué cuentas o sobres son ahorro protegido. Si representan lo mismo, vinculá el sobre a la cuenta. Marcarlos en esta vista no cambia cómo figuran en el libro.
2. La primera lectura ofrece una propuesta acumulada de los sobres actuales, no un cierre histórico. Se puede fijar como plan en el navegador o reenviar `reusablePlan` al MCP. La moneda y el mes local de ese plan no pueden cambiar silenciosamente.
3. La vista previa simula cerrar ahora: las asignaciones operativas quedan en cero al abrir; se conservan las deudas, las cuotas futuras, el ahorro protegido y las reservas pendientes de conciliación. Los negativos quedan en noviembre o en el mes que corresponda en la simulación; no se vuelven a descontar.
4. Usa la misma cobertura de reintegros confirmados que `get_spendable_budget`, evaluada al momento de la consulta. El reintegro no suma efectivo ni reduce la deuda publicada: reduce solo la reserva propia elegible. No proyecta acreditaciones futuras ni usa confirmaciones posteriores para reconstruir un cierre histórico.
5. Si la cotización baja, el plan fijo no se recorta ni se recalcula. Se muestra el faltante conjunto y no se promete cuánto puede gastarse por sobre si el respaldo es insuficiente.

## Guardar un borrador explícitamente

Desde la vista previa se puede guardar un borrador mensual o cargar el que ya se guardó. Esto guarda únicamente los importes fijos y la selección de protecciones (incluida su cuenta de respaldo, si corresponde). No cambia las asignaciones, los saldos ni la cotización. No se usa por defecto y los gastos nuevos no reescriben el borrador: volvé a generar la propuesta para incorporar gastos y reemplazalo explícitamente.

Por MCP, `get_budget_close_draft` devuelve el borrador del mes local activo. Si `draft.input` está presente, pasalo tal cual a `preview_budget_close`. Un borrador con cuentas/sobres ya no válidos o moneda distinta no se aplica. Para guardar explícitamente llamá a `save_budget_close_draft` (permiso de escritura), con `reusablePlan` como `plan`, las protecciones de esa vista, y `expectedRevision: null` para la primera versión o la revisión vista para reemplazarla. Si otra sesión lo cambió, volvé a leerlo antes de reintentar.

No cambia el dashboard normal ni migra o aplica un cierre. Los borradores no son registros de cierres históricos. Las cuotas duplicadas por cargos manuales sin vincular, la protección sin clasificar y los cierres históricos requieren conciliación explícita.

### Compensación acordada (simulación)

En `get_spendable_budget` y `preview_budget_close`, podés pasar `agreedContactOffset` con
`contactId`, `currency`, `payableMovementIds` (IDs de gastos pagados por ese contacto) y
`amount` (el importe acordado). La respuesta indica cuánto de la reserva se liberaría.
Sin este dato explícito, se sigue reservando el importe bruto. No se registra un pago, no
se acredita caja, no se modifican saldos de tarjeta, no se toca el consumo del sobre y el
acuerdo no se guarda con el plan. La interfaz de cierre sigue usando el cálculo base si
no se le pasa una simulación.

Solo se usa crédito del mismo contacto y la misma moneda. Un recupero abierto de tarjeta
queda fuera. Si después de un gasto seleccionado hubo pagos sin asignación explícita, el
cálculo los descuenta de lo seleccionable antes de simular para no liberar dos veces.
