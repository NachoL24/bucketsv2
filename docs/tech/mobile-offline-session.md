# Sesión y lecturas locales de Capacitor

La app conserva el bundle Vite dentro del APK (`dist/mobile-shell`), sin `server.url`.
El arranque lee SecureSession primero y permite navegar localmente mientras renueva
la sesión. Red caída, timeout, HTTP 429 y errores de servidor no borran credenciales.
Respuestas 400/401/403 e intercambios de tokens inválidos siguen rechazándose. La
renovación tiene timeout y single-flight; logout espera una rotación en curso antes
de revocar la credencial actual y elimina el snapshot de ese usuario si es posible.

`GET /api/mobile/overview` exige bearer móvil, reutiliza el overview canónico y no
acepta una sesión de cookies como sustituto. Sólo anuncia CORS a `https://localhost`
y responde `private, no-store`. No modifica el ledger.

El shell lee el snapshot de ese usuario antes de esperar renovación o red. Summary,
Accounts y Buckets usan rutas locales y comparten la lectura; los montos se muestran
como strings por moneda. Se indica si se está viendo el último resumen guardado.
El evento de reconexión y el botón Actualizar resumen reintentan la lectura.
Una respuesta del servidor reemplaza el snapshot validado; una respuesta tardía no
puede reemplazar los datos de otra sesión ni reabrir una pantalla tras logout.

## Validación y límites

Pruebas automatizadas cubren pérdida de red/500/429, rechazo de credenciales,
lectura de caché antes de red, aislamiento entre usuarios, navegación local, logout
durante arranque y autorización del endpoint con PostgreSQL aislado.

El build local usa `VITE_MOBILE_API_BASE_URL=https://buckets-staging.zaosx.com npm run build:mobile-shell`; no se incluyen credenciales en el bundle.

Antes de cerrar #102, verificar también el APK en Android: abrir con snapshot,
activar modo avión, navegar Summary → Accounts → Buckets, volver a abrir y confirmar
que no aparece login; reconectar y verificar datos actualizados; cerrar sesión y
comprobar que otra cuenta no ve el snapshot previo. Esta máquina no dispone de
Android SDK/emulador, por lo que esa comprobación no se afirma como realizada.

Movements y Notifications del shell siguen siendo superficies incompletas; este
cambio no implementa escritura offline ni migración de datos desde el antiguo
origen remoto del WebView. La copia histórica sólo se carga si está en el origen
local y corresponde al usuario autenticado.
