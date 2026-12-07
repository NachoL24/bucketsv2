# Prueba aislada de descarga desde GHCR

La prueba opcional de **Deploy to Staging** con `registry_canary` no reemplaza el servicio en funcionamiento. Solo se habilita al lanzar manualmente el workflow del repositorio privado original y seleccionar la rama `staging`. Los pushes y PRs normales conservan su comportamiento. Todo PR a staging prueba la imagen y el script con PostgreSQL sintético en un runner de GitHub, sin publicar ni usar el homeserver.

Antes de la primera ejecución, confirmar en GitHub Packages que el nombre dedicado de canary no esté ocupado por un paquete público. GHCR crea un paquete nuevo privado por defecto. El target canary empaqueta el CLI de Prisma con sus dependencias del lockfile en un directorio separado; la imagen normal conserva su target. El job hospedado etiqueta la imagen con el commit, la publica y pasa su digest al job de descarga. Ambos usan tokens efímeros del workflow, con escritura solo en el publicador y lectura en el descargador.

El runner privado del servidor descarga por digest, ejecuta migraciones contra un Postgres temporal y comprueba el arranque. No conecta a la red de Athlium, no lee el archivo de entorno de staging, no reserva puertos y no usa la base real. El script elimina los contenedores y la red de prueba al terminar. La imagen puede quedar en la caché local y en el registro; no hay limpieza automática del paquete.

Si este ensayo funciona, el paso siguiente es migrar el despliegue real a un proceso local que reciba una referencia aprobada e inmutable. Antes de desregistrar el runner se debe ensayar el reemplazo del servicio, el chequeo de salud y el rollback compatible con las migraciones.

## Piloto de reemplazo real de staging

Solo desde `staging` en el repositorio privado original, iniciar **Deploy to Staging** con `registry_deploy=true` y `registry_canary=false`. Ambos quedan desactivados por defecto. Usa el paquete privado ya probado; el servidor solo descarga por digest, sin compilar. Los jobs que reemplazan el mismo servicio se serializan.

Antes de reemplazar, el piloto exige una instancia actual sana, una imagen anterior con ID conocido y que `prisma migrate status` confirme que no hay cambios pendientes ni historial divergente. Se usa la red y configuración de staging para esa lectura; **no ejecuta migraciones ni realiza cambios de esquema**. El piloto entonces es apto solo para una versión con el esquema ya aplicado. Las migraciones habituales siguen en el camino existente. Si hay un fallo al reemplazar o arrancar, intenta volver a la imagen anterior y verifica su salud. No se revierte una base automáticamente. La etiqueta `buckets-staging:registry-rollback-latest` retiene la imagen anterior para reversión manual con el mismo compose y una sobreescritura de `image`; no usar `--build` ni tocar otros servicios.

El resumen separa descarga, preflight y reemplazo con health. Comparar el tiempo del job en el servidor y el total de GitHub Actions con un despliegue normal reciente; no cambiar el default según un tiempo parcial. El cambio no afecta producción ni la visibilidad del repo.
