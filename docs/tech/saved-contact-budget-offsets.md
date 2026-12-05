# Compensaciones acordadas guardadas

Una compensación guardada es **metadato de presupuesto**, no una liquidación.
No crea movimientos, saldos a favor, cobros, pagos ni transferencias.
El importe elegible se recalcula a partir del libro actual en cada lectura.

1. `preview_contact_budget_offset`: contacto, moneda, IDs de las compras que
   pagó el contacto, importe acordado. Revisar el total liberable.
2. `confirm_contact_budget_offset`: con aprobación explícita, enviar el
   objeto `input` como `agreement`, junto al `previewToken` anterior.
   Si la base cambia, revisar una nueva vista previa. Un reintento exacto
   no genera otro acuerdo, incluso si el original ya se canceló.
3. `list_contact_budget_offsets`: ver acuerdos y efecto vigente.
4. `cancel_contact_budget_offset`: detener la reducción del acuerdo indicado
   sin cambiar la deuda. Para reemplazar un acuerdo, cancelar y volver a previsualizar.

El presupuesto corriente y la vista previa de cierre comparten este cálculo
via web y MCP. Un escenario explícito reemplaza, no suma, un acuerdo para ese
mismo contacto y moneda solo en esa lectura. El presupuesto deja de contar
acuerdos no elegibles por reversas, archivo del contacto o falta de saldo.
No se aplica un cierre mensual real ni se registra una liquidación.

En web se encuentra en la ficha del contacto, bajo «Compensación para el presupuesto».
La pantalla deja revisar el importe liberado y confirmar o cancelar el acuerdo.
