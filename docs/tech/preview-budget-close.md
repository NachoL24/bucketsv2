# Previsualizar el cierre del presupuesto

En el dashboard, entrá a **Previsualizar cierre**. Para MCP llamá a `preview_budget_close` (solo lectura, con los mismos permisos que `get_overview`). Ambos usan el mismo cálculo y la moneda y zona horaria configuradas por el usuario.

1. Confirmá qué cuentas o sobres son ahorro protegido. Si representan lo mismo, vinculá el sobre a la cuenta. Marcarlos en esta vista no cambia cómo figuran en el libro.
2. La primera lectura ofrece una propuesta acumulada de los sobres actuales, no un cierre histórico. Se puede fijar como plan en el navegador o reenviar `reusablePlan` al MCP. La moneda y el mes local de ese plan no pueden cambiar silenciosamente.
3. La vista previa simula cerrar ahora: las asignaciones operativas quedan en cero al abrir; se conservan las deudas, las cuotas futuras, el ahorro protegido y las reservas pendientes de conciliación. Los negativos quedan en noviembre o en el mes que corresponda en la simulación; no se vuelven a descontar.
4. Si la cotización baja, el plan fijo no se recorta ni se recalcula. Se muestra el faltante conjunto y no se promete cuánto puede gastarse por sobre si el respaldo es insuficiente.

No cambia el dashboard normal, no persiste la configuración de protección ni migra o aplica un cierre. Las cuotas duplicadas por cargos manuales sin vincular, la protección sin clasificar y los cierres históricos requieren conciliación explícita.
