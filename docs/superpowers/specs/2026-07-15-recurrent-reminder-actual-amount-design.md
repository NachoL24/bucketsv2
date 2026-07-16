# Monto real al confirmar un recordatorio recurrente

## Objetivo

Permitir que un recordatorio recurrente se confirme con un monto distinto al estimado, sin alterar la regla para los meses siguientes.

## Alcance

- Al presionar **Confirmar**, abrir un diálogo.
- Precargar el único campo `Monto` con `amountExpected`.
- Validar que el monto sea positivo.
- Crear el movimiento con el monto ingresado.
- Conservar la regla y el snapshot del recordatorio sin cambios.

## Flujo

1. Se materializa un recordatorio con su monto esperado.
2. El usuario presiona **Confirmar**.
3. Ajusta el monto si corresponde y envía el diálogo.
4. El backend reclama el recordatorio pendiente y crea exactamente un movimiento con el monto real.

## Contrato

`recurrentRule.confirmReminder` recibe `id` y `amount` opcionalmente. Si no llega `amount`, conserva el comportamiento actual usando `amountExpected`; la UI siempre lo envía.

## Errores y pruebas

- Rechazar montos inválidos o no positivos.
- Mantener la protección de confirmación única.
- Cubrir que un importe ajustado se use en el movimiento y no modifique la regla ni el recordatorio.

## Fuera de alcance

- Editar la descripción en la confirmación.
- Propagar el cambio a ejecuciones futuras.
- Historial o analítica de diferencia entre estimado y real.
