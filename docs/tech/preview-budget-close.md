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

### Diagnóstico de un cierre histórico

En MCP, `get_budget_close_cutoff({ month: "2026-11", reconstruct: true })` agrega saldos de
cuentas de apertura y de cierre, y efectos de los movimientos del mes siguiente por
separado. Usa la hora local de ocurrencia para que una compra de noviembre registrada
en diciembre pertenezca a noviembre. Los sobres muestran la parte firme y las reservas
por moneda, sin revalorizar el pasado a la cotización actual. Los efectos de diciembre
no incluyen su nuevo fondeo, y el total de tarjeta contabilizado no incluye cuotas
futuras. Incluye cuentas y sobres archivados que sigan en el libro actual.

Es un diagnóstico del libro **actual**, no un estado histórico congelado ni conciliado:
el fondeo por período y los movimientos pueden haberse editado más tarde. El resultado
no autoriza ni aplica un cierre. La apertura requiere un ancla conciliada independiente;
el cierre aplicable debe fijar también las obligaciones, compromisos y protecciones
exactos al corte, conservar la actividad posterior y verificar una revisión vigente con
confirmación explícita. Cambiar o repetir una confirmación nunca debería borrar ni
duplicar movimientos, saldos o reservas.

## Resúmenes de tarjeta en el corte histórico

En la misma pantalla, **Revisar un mes anterior** consulta `get_budget_close_cutoff` con `{ "month": "YYYY-MM", "reconstruct": true }`. Usa este corte para revisar el historial, no el presupuesto estimado del mes en curso.

`reconstruction.cardActivity` desglosa los cargos y pagos positivos de cada tarjeta, en su moneda. La fecha del movimiento decide en qué mes se muestra la actividad. El enlace existente decide a qué resumen corresponde; un pago de diciembre aplicado al resumen de noviembre queda en diciembre y bajo ese resumen. La parte no aplicada de un pago aparece una sola vez en «Sin vincular». No se deducen vínculos por fecha ni se infiere que un resumen esté saldado. El desglose no es un estado de cuenta completo: no calcula reversas netas, cuotas futuras ni cobertura de reintegros. No modifica los saldos reconstruidos ni agrega una segunda deducción al presupuesto.

## Comparar saldos con un extracto

Desde la vista histórica se puede comparar la apertura y/o el cierre de una cuenta con importes externos en moneda nativa. En MCP, `get_budget_close_cutoff` admite `accountAnchors`: una lista de objetos con `accountId`, `currency` y al menos `opening` o `closing` como texto decimal. El resultado distingue coincidencia, diferencia exacta (libro menos extracto), ausencia de referencia y moneda incompatible. Nunca cambia el libro, guarda la referencia ni habilita «Aplicar»; comparar una cuenta no concilia el mes.

Cuando se pide reconstrucción, `cashEvidence` resume qué saldos de caja al inicio y al
final del mes coinciden en su moneda original. Sin referencia no se presume que el
saldo sea cero. Si una cuenta se creó después del corte, se considera relevante solo
si tiene movimientos al corte. Las tarjetas conservan su verificación por resumen;
esta comprobación de caja no las concilia ni habilita un cierre.

Con `openingPlan`, `openingBlockers` reúne saldos cuyo reinicio podría alterar la
cobertura de un consumo de tarjeta o reinterpretar fondeo del mes nuevo. El
diagnóstico no hace un cierre parcial ni crea movimientos de corrección.
