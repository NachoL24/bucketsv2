# Un solo Para asignar con cobertura de terceros

`get_spendable_budget` y `overview.getSpendableBudget` devuelven un solo `toAssignArs`. Opcionalmente, la consulta acepta recuperos abiertos confirmados antes del vencimiento verificado del resumen correspondiente. Solo se reduce la reserva implícita por el cargo de tarjeta vinculado todavía impago y en su misma moneda, sin liberar fondos ya asignados. El cargo bruto se sigue mostrando; el cobro pendiente nunca se suma a la caja.

Por ejemplo, si hay $500.000 en efectivo y $100.000 impagos totalmente cubiertos por un tercero, quedan $500.000 para asignar. Si el titular adelanta el pago de la tarjeta, quedan $400.000 hasta que cobre. Si el tercero solo confirma $70.000, quedan $470.000.

Si la aplicación del pago es ambigua, el cálculo lo descuenta conservadoramente del cargo antes de reducir la reserva. Para no descontar un pago ya asentado contra un resumen anterior, pasar por separado el ID, importe aplicado y fecha de cierre anterior al cargo, verificados en el documento bancario. No inferir pertenencia por fecha o importe. La confirmación que quedó vencida sin cobro vuelve a dejar la reserva necesaria en la próxima consulta.

Esta entrega es de solo lectura: no guarda confirmaciones entre consultas, no hace notificaciones automáticas, no altera la pantalla de cierre y no mueve ni reasigna saldo. El preview anterior sigue para compatibilidad y no es el saldo operativo.
