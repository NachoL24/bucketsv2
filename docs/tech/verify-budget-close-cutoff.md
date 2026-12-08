# Verificar el corte mensual sin mover plata

Llamá a `get_budget_close_cutoff` con un mes local ya terminado (`YYYY-MM`). La lectura autenticada separa por fecha efectiva: incluye movimientos del mes hasta el primer instante del mes siguiente, sin incluir ese instante; cuenta aparte lo ingresado o editado tarde y los movimientos del mes nuevo. Por ejemplo, para Buenos Aires el 1/12/2026 a las 03:00 UTC ya pertenece a diciembre: no se archiva con noviembre.

No usa el estado de hoy para inventar importes históricos. Un borrador guardado no es un saldo de apertura conciliado. Sin ese saldo y sin una operación de cierre validada, el chequeo siempre devuelve `canApply: false`. No duplica movimientos, no escribe sobres, no aplica el cierre. Mantiene como objetivo futuro empezar los sobres comunes en cero, liberar excedentes y conservar los negativos en el historial, dejando deudas, cuotas, ahorros y la actividad ya ocurrida en el mes nuevo intactos.

El chequeo solo admite UTC (incluido `Etc/UTC`) y Buenos Aires (`America/Argentina/Buenos_Aires`, cortes entre enero de 2010 y enero de 2028 inclusive). El [registro IANA de Buenos Aires](https://github.com/eggert/tz/blob/main/southamerica) mantiene UTC−03 en ese intervalo. Para otras zonas, fechas fuera del rango revisado o una discrepancia con el reloj del servidor, se rechaza la consulta antes de leer movimientos: no se arriesga cortar un mes dividido por un retroceso del reloj. Para ampliar el rango hay que revisar primero los cambios publicados en la base IANA.

## Confirmar una apertura histórica

El diagnóstico anterior sigue siendo de solo lectura. La operación separada
`preview_budget_month_close_candidate` compara los saldos de extracto en su
moneda, proyecta los ajustes y entrega un hash solo si no hay bloqueos. La
confirmación explícita usa el mismo plan y el hash con
`confirm_budget_month_close`. Web y MCP ejecutan el mismo servicio. El recibo
conserva el ajuste sin mover plata ni reescribir los movimientos del mes nuevo.
Si el mes de apertura ya se reinició desde hoy, no se puede aplicar encima otro
ajuste de arrastre. Un cambio material del libro exige calcular otra vista previa.

El cierre impide escribir o modificar importes y fechas anteriores al corte,
así como cambiar el fondeo de meses ya cerrados. Revisá los movimientos que se
cargan tarde antes de confirmar. No se cierra ninguna cuenta de débito.
