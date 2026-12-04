# Reintegros confirmados en tarjetas

El saldo «Para asignar» incorpora automáticamente los reintegros que guardaste y cuya cobertura todavía aplica. Para guardar uno en MCP, usá `save_reimbursement_confirmation` con el ID del recupero abierto, su importe confirmado en moneda original y la última fecha prometida por la otra persona. `list_reimbursement_confirmations` muestra el estado y la porción pendiente; se puede quitar la confirmación con `mode: clear` sin cancelar el recupero.

El cargo debe estar vinculado al resumen correspondiente con vencimiento verificado. Los días habituales no son evidencia. Si el resumen no está vinculado, se venció la promesa o el monto ya se cobró, se conserva la reserva que corresponda. Los pagos ya registrados no se duplican. Si se registra un cobro parcial, se descuenta primero de la parte confirmada hasta que vuelva a confirmarse lo pendiente.

El flujo guarda una intención de cobro, no un ingreso. El dinero real recién entra cuando se registra el cobro. Si pasás un escenario manual para el mismo recupero en `get_spendable_budget`, ese escenario reemplaza al guardado solo durante esa consulta, nunca se suma. El comparador legado de proyecciones conserva su base sin confirmaciones guardadas para no contar un mismo importe dos veces.
