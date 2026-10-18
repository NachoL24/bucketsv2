# Privacidad y retención local de notificaciones

La revisión usa proveedor, importe decimal, moneda, dirección, comercio, fecha,
confianza, issues del parser y fingerprint. El texto original es una ayuda
temporal, nunca un campo necesario del movimiento ni un payload de diagnóstico.
No hay opt-in de debugging que conserve textos tras la revisión.

| Copia | Protección | Retención |
| --- | --- | --- |
| Cola nativa pendiente | EncryptedSharedPreferences, AES-256 y clave protegida por Android Keystore | Hasta entrega confirmada al inbox; máximo 100 avisos y siete días |
| Texto de revisión en IndexedDB Android | AES-256-GCM con clave no exportable de Android Keystore; IV aleatorio y candidate ID como AAD | Hasta confirmar/ignorar o siete días desde la notificación |
| IndexedDB de navegador sin Keystore | No se persiste texto original | Sólo metadata derivada para revisión |
| Candidato confirmado/ignorado | Sin texto ni ciphertext | Se conserva metadata derivada; no se agrega historial de texto |

`deferred` sigue pendiente, pero no extiende los siete días. No se renueva el
plazo al reintentar la captura o reabrir el candidato. Fechas inválidas o más de
cinco minutos en el futuro no habilitan retención. Nuevos avisos nativos se
truncan a 8192 caracteres; el texto agrupado de revisión tiene límite de 65536.

La depuración de vencidos se ejecuta al leer/guardar/actualizar el inbox y al
leer/agregar/confirmar entregas de la cola nativa. No hay tarea en background que
borre archivos exactamente a los siete días si la app no se ejecuta. Mientras
tanto los textos quedan cifrados. La metadata de un movimiento real no se borra
por esta política; revisar la persistencia de metadata financiera es otro alcance.

## Guardado, errores y actualización desde versiones anteriores

Android ofrece lectura sin eliminación y acknowledge por IDs. El cliente sólo
confirma la entrega después de que todos los candidatos se guardan en IndexedDB.
Un fallo de cifrado o de la transacción deja la cola nativa disponible para
reintentar. Los reintentos no reactivan candidatos confirmados, ignorados o
pospuestos. La confirmación del movimiento y el cambio de estado mantienen las
reglas existentes: si crear el movimiento/outbox falla, no se completa el candidato.
Estado y eliminación del ciphertext se confirman en una misma transacción IDB.

El antiguo `queue` de SharedPreferences se migra bajo un único lock: primero se
confirma la copia cifrada y después se elimina la copia en claro. Los IDs hacen
el reintento idempotente. No hay fallback en claro ante un error del Keystore.
Las preferencias de configuración del parser no contienen notificaciones.

Al leer IndexedDB se elimina todo `rawText` antiguo, incluso pendiente, y se
conserva la metadata. Se elige esa eliminación en vez de mantener una copia en
claro durante una migración asíncrona. Los nuevos textos se cifran antes de abrir
la transacción. Un fallo de apertura permite revisar metadata sin devolver texto;
conserva el ciphertext hasta su vencimiento para permitir reintentar.

Estas APIs requieren actualizar el APK; un cliente antiguo conserva sus propias
limitaciones. La API `drain` permanece por compatibilidad, pero el nuevo cliente
usa exclusivamente lectura + acknowledge. No se cambia la versión de la base
offline compartida, ni se envían notificaciones crudas al backend/outbox.

## Evaluación de cifrado y límites

Se descarta cifrar sólo SharedPreferences porque dejaría IndexedDB sin proteger.
También se descarta guardar una clave exportable junto al ciphertext en IndexedDB.
La implementación usa Keystore tanto para proteger la cola como para cifrar el
texto almacenado por el WebView. Las claves nunca cruzan el bridge. AES-GCM liga
el texto al ID del candidato, evitando intercambiar ciphertexts entre filas.
`android:allowBackup="false"` ya está configurado en el manifest.

Esto protege copias de almacenamiento sin la clave del dispositivo. No protege
frente a un dispositivo rooteado/desbloqueado comprometido o código del mismo
origen ejecutándose en el WebView: la app necesita poder descifrar para revisar.
No se promete borrado forense de flash/backups. El texto descifrado vive en memoria
mientras se muestra; no se persiste de nuevo. La pérdida de la clave puede hacer
irrecuperable el texto, pero deja disponible la metadata para revisión manual.

## Revisión de logs y Sentry

El logger expone sólo eventos y campos enumerados: operación, resultado, scope,
latencia agregada y cold/warm. Elimina payloads anidados, texto libre, excepciones,
mensajes adicionales, headers, tokens y bindings de child loggers; tampoco emite
IDs de usuario/reminder. Telegram registra recepción sin el update. MCP responde
errores genéricos y registra un código, sin serializar el error. Auth.js usa el
mismo límite de logging. Prisma no imprime queries/errores y usa formato mínimo
para evitar renderizar argumentos completos en excepciones.

El paquete Sentry está instalado, pero no hay inicialización, instrumentation,
`captureException` ni envío de eventos en este checkout. `SENTRY_DSN` por sí solo
no lo activa. No se habilita telemetría externa como parte de este cambio.
Cualquier integración futura debe filtrar `beforeSend`/breadcrumbs y deshabilitar
PII, cuerpos, headers, replay y capturas de consola antes de activarla. Los logs
de plataforma/proxy externos al repositorio requieren su propia configuración;
no registrar los headers de prueba del gateway ni cuerpos de autenticación.

## Validación

Fixtures y textos de tests son sintéticos. Se prueban ciphertext sin texto en IDB,
apertura tras recrear el repositorio, expiración, limpieza legacy, confirmación y
descarte atómicos, errores de cifrado/persistencia y ausencia de acknowledge antes
del commit. Se prueban el bridge tipado y la salida real del logger con tokens,
errores, payloads y child bindings sintéticos. El build Android valida compilación.

La verificación real de Keystore queda como aceptación en dispositivo: capturar
un aviso sintético, revisar archivos IDB/SharedPreferences sin texto en claro,
reiniciar y revisar el texto, confirmar/ignorar y verificar eliminación, interrumpir
un guardado y verificar reintento, y comprobar expiración con datos sintéticos.
El entorno cloud no dispone de dispositivo/emulador; compilar el APK no acredita
esas comprobaciones. Mantener #110 abierto hasta completar esa aceptación.
