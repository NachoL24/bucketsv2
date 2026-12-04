# Verificar el corte mensual sin mover plata

Llamá a `get_budget_close_cutoff` con un mes local ya terminado (`YYYY-MM`). La lectura autenticada separa por fecha efectiva: incluye movimientos del mes hasta el primer instante del mes siguiente, sin incluir ese instante; cuenta aparte lo ingresado o editado tarde y los movimientos del mes nuevo. Por ejemplo, para Buenos Aires el 1/12/2026 a las 03:00 UTC ya pertenece a diciembre: no se archiva con noviembre.

No usa el estado de hoy para inventar importes históricos. Un borrador guardado no es un saldo de apertura conciliado. Sin ese saldo y sin una operación de cierre validada, el chequeo siempre devuelve `canApply: false`. No duplica movimientos, no escribe sobres, no aplica el cierre. Mantiene como objetivo futuro empezar los sobres comunes en cero, liberar excedentes y conservar los negativos en el historial, dejando deudas, cuotas, ahorros y la actividad ya ocurrida en el mes nuevo intactos.
