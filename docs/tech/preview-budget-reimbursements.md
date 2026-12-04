# Reintegros confirmados y Para asignar proyectado

`preview_budget_reimbursements` compara el presupuesto estimado actual con un escenario de cobro de recuperos. Usa la referencia manual actual y las mismas protecciones que `get_spendable_budget`.

- Elegir un horizonte y recuperos abiertos con importe y fecha límite explícitamente confirmados por el usuario. No usar fechas de vencimiento como promesa de pago sin confirmación. Los importes cobrables mayores a lo pendiente y los IDs repetidos, desconocidos o liquidados se rechazan.
- El dato de hoy no se altera. El escenario incluye solo lo que se espera cobrar hasta el horizonte y no pronostica otras operaciones. Primero se cubre un faltante existente; no se inventa un excedente a partir de un valor actual mostrado como cero.
- No persiste confirmaciones ni hace cobros, conciliaciones, compensación entre contactos o cierres. Web puede consultar el mismo endpoint autenticado; el control visual y la política de compensación siguen siendo entregas separadas de #193.
