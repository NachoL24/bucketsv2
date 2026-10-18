# Retención local de notificaciones

Primera entrega de [#110](https://github.com/NachoL24/bucketsv2/issues/110):
limitar la retención del texto original al período de revisión.

| Estado | Texto original (`rawText`) |
| --- | --- |
| `needs_review` | Se conserva para permitir revisión humana. |
| `deferred` (Más tarde) | Se conserva: la revisión sigue pendiente. |
| `confirmed` | Se elimina al guardar el estado, también al confirmar offline. |
| `ignored` (Ignorar) | Se elimina al guardar el estado. |

Se conservan el identificador, los proveedores, importe, moneda, fecha y los
campos derivados opcionales de comercio y cuenta. No se agrega una copia del
texto, ni una opción de debugging que lo retenga después de completar la revisión.

La cola nativa Android guarda avisos pendientes en SharedPreferences privadas y
los retira al drenarlos hacia el cliente. El inbox web usa IndexedDB. Al leer el
inbox se elimina también `rawText` de candidatos confirmados o ignorados por
versiones anteriores, conservando los pendientes y pospuestos. Esta limpieza no
cambia la versión de la base compartida con el resto del almacenamiento offline.
La actualización del estado y la eliminación del texto se confirman en una sola
transacción; si se aborta, se rechaza la operación y se conserva el estado previo.

La confirmación online elimina el texto después de crear el movimiento; la
confirmación offline lo elimina después de guardar el comando en la outbox. Si
esa creación o guardado falla, el candidato sigue pendiente con su texto para
permitir el reintento. El payload del movimiento se construye con campos
explícitos y no contiene `rawText`; no se incorpora ese campo a la outbox ni al
backend. Los tests usan únicamente notificaciones sintéticas.

## Límites y trabajo pendiente de #110

Esta eliminación es lógica en el almacenamiento de la aplicación; no garantiza
borrado forense de archivos o backups del dispositivo. Los avisos pendientes o
pospuestos no tienen todavía un vencimiento automático.

Los almacenes actuales no cifran el contenido de notificaciones a nivel de la
aplicación. `MODE_PRIVATE` e IndexedDB limitan el acceso, pero no equivalen a
cifrado mediante Android Keystore. Para proteger también el texto durante la
revisión hay que diseñar juntos la cola nativa y el almacenamiento del WebView;
cifrar sólo SharedPreferences dejaría la copia de IndexedDB sin esa protección.
Esa evaluación e implementación, la política de vencimiento y una revisión más
amplia de logs/Sentry siguen pendientes. Esta entrega no cierra el issue completo.
