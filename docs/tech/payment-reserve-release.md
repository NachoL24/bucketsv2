# Liberación revisada de reserva de pago

## Alcance

La pantalla de un sobre de pago separa deuda, reserva nominal en cada moneda y cobertura estimada. **Ajustar reserva** devuelve un importe de la moneda extranjera a **Para asignar**, sin cambiar cuentas ni deuda. **Registrar cambio** registra una conversión real ya realizada. **Reservar fondos para pagar** asigna presupuesto en la moneda de la tarjeta; tampoco registra un pago.

No hay liberación automática ni combinación implícita con fondos disponibles en ARS/USD. No se agrega margen de cotización automáticamente: el usuario puede liberar menos del máximo. Registrar un pago sigue siendo una operación separada.

## Cálculo y límites

- Deuda objetivo: `max(deuda, 0)`.
- Cobertura faltante: deuda objetivo menos reserva en moneda de tarjeta, incluyendo una reserva negativa si existe.
- Si falta cobertura, convertir ese faltante a la moneda de origen con la cotización de referencia y redondear **hacia arriba** a cuatro decimales.
- Máximo liberable: reserva extranjera menos lo que debe retenerse; redondear **hacia abajo**, nunca bajo cero, y limitar cada movimiento a `NUMERIC(18,4)`.
- Si la reserva en moneda de tarjeta ya cubre la deuda objetivo, no hace falta cotización para devolver toda la reserva extranjera.
- Sin cotización positiva, no puede liberarse una reserva necesaria para sostener la cobertura estimada.
- La cobertura por cotización no garantiza el resultado de una conversión futura. Una cotización o gasto posterior puede producir faltante. Los saldos nominales nunca se convierten con fines contables en esta operación.

## Contratos

| Transporte | Vista previa | Confirmación |
| --- | --- | --- |
| tRPC | `bucket.previewPaymentRelease` | `bucket.releasePaymentReserve` |
| Feature gateway (web/mobile) | `bucketPreviewPaymentRelease` | `bucketReleasePaymentReserve` |
| MCP | `preview_payment_reserve_release` (read) | `release_payment_reserve` (write) |

Vista previa: `{ bucketId, sourceCurrency }`. Devuelve montos como strings, deuda, reservas, cotización, cobertura, máximo, estado `available`/`no_excess`/`missing_fx` y `previewToken`.

Confirmación: `{ bucketId, sourceCurrency, amount, previewToken, clientMutationId }`. Importe positivo de hasta cuatro decimales; UUID estable por intento lógico. Devuelve ID del movimiento, importe liberado y recibos antes/después. Una vista previa vieja se rechaza con conflicto; revisar nuevamente antes de crear otro intento.

## Atomicidad e idempotencia

La confirmación toma el bloqueo presupuestario del usuario y bloquea tarjeta/sobre antes de volver a comprobar propiedad, archivo, deuda, reservas y cotización. Verifica el token y recalcula el máximo dentro de la misma transacción.

Crea un solo `bucket_transfer` con `bucketDelta=0`, `reserveDelta` negativo y ninguna cuenta o pierna de pago/cambio. Su `source` es `payment_reserve_release`. El recibo de auditoría versionado, la petición normalizada y el resultado quedan en `Movement.notes`, dentro de la misma transacción. No requiere migración. El movimiento no puede borrarse desde el historial; no existe deshacer automático.

Reintentar la misma petición con el mismo UUID devuelve el recibo original, incluso si después cambia la cotización o se archiva el recurso. Reutilizar el UUID con otros datos se rechaza. Dos UUID distintos no pueden gastar el excedente de la misma vista previa.

La UI deshabilita la operación sin conexión y no la pone en la cola offline. Ante resultado incierto, conserva la petición original para reintentar sin duplicarla. Guarda solo esa petición en `sessionStorage`, nunca los saldos ni credenciales. Al reabrir, requiere una lectura autenticada actual antes de ofrecer el reintento. La recuperación local dura la sesión de la pestaña; si se archiva el recurso o se pierde esa sesión, el recibo del servidor sigue existiendo y el cliente que conserve la petición original puede recuperarlo. No crear una operación nueva para reemplazar una de resultado desconocido.

El endpoint legacy `paymentReleaseForeignSlice` conserva su condición anterior: cobertura completa en moneda de tarjeta. No permite eludir los nuevos controles para liberar excedente estimado.

## Pruebas y revisión antes de publicar

Las pruebas usan datos sintéticos y PostgreSQL de test aislado:

```sh
npm ci
npx prisma generate
npx prisma migrate deploy # únicamente contra la base de test aislada
npm run test:run
npm run typecheck
npm run lint
npm run build
VITE_MOBILE_API_BASE_URL=https://example.test npm run build:mobile-shell
```

La batería cubre límites/decimales, ambos pares de moneda, deuda negativa, cotización ausente, invariantes de cuentas/deuda/patrimonio/Para asignar, concurrencia, replay, UUID conflictivo, cambios de estado, autorización, archivo, rollback del recibo y contratos UI/MCP.

Revisión manual pendiente en navegador y Android: pantalla angosta, scroll del diálogo, foco/teclado, cierre durante confirmación, desconexión/reintento, recarga tras pérdida de respuesta y aspecto visual. No hace falta backfill, cambio de saldos existentes ni ejecutar liberaciones al desplegar.
