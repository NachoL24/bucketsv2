# CI y despliegue de staging

## GitHub Actions

Las PR a staging se validan en runners estándar de GitHub. Corren tipos, lint,
unitarios sin DB real y pruebas simuladas del flujo de despliegue. Solo los
pushes a staging en el repositorio original pueden publicar una imagen en GHCR.
No hay token de escritura de paquetes en PRs y ningún workflow usa el runner
del homeserver. Si el árbol que se mergeó coincide con el validado, el build
reutiliza ese resultado; si no, GitHub corre los checks antes de publicar.

Cada release exitoso guarda staging-release.txt con dos valores en una línea:
la referencia GHCR por digest y el SHA exacto de Git. La imagen se construye una
vez en GitHub e incluye Prisma y sus dependencias para las migraciones del deploy.
El paquete nuevo puede permanecer privado aunque el código sea público.

## Instalar un release

El homeserver no necesita un runner registrado en GitHub. Usar un checkout
confiable y actualizado de staging, autenticar Docker en GHCR con permiso de
solo lectura si el paquete es privado, y tomar los valores del release exitoso
de staging (no de un PR ni de un tag mutable). Usar el mismo proyecto Compose
que ya está ejecutando staging. En el homeserver:

    COMPOSE_PROJECT_NAME="<proyecto-staging-actual>" bash scripts/deploy-hosted-staging-image.sh "<imagen@sha256:digest>" "<commit-sha>"

El script serializa despliegues, descarga la imagen exacta, comprueba que coincide
con la revisión y aplica las migraciones reales antes de cambiar el contenedor.
No instala dependencias, compila ni ejecuta suites en el homeserver. Solo verifica
que el servicio arrancó. Si el nuevo contenedor no responde, restaura la imagen
anterior; las migraciones de DB no se revierten automáticamente y deben ser
compatibles con la aplicación anterior. Los secretos y la base no salen del host.

La primera descarga es explícita para comprobar permisos de GHCR y salud antes
de desvincular el runner anterior o automatizar el pull. Si GitHub no entrega
una imagen nueva, se mantiene el contenedor actual: no hay fallback que compile.

## Integración opcional

Las pruebas con Postgres descartable y navegador siguen disponibles manualmente
en una máquina de desarrollo. No ejecutarlas en el homeserver compartido.

    GITHUB_SHA="$(git rev-parse HEAD)" BUCKETS_TEST_POSTGRES=1 bash scripts/validate-staging-on-host.sh
