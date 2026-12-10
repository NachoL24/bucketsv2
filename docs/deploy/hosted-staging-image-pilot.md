# Piloto: imagen de staging compilada fuera del homeserver

Este PR solo mide la compilación y prueba que la imagen arranca en un runner de GitHub. No publica paquetes, no toca el despliegue activo y no usa la base real. El endpoint de salud comprueba el proceso, no la conexión a PostgreSQL.

## Separación por etapas

1. Comparar la compilación hospedada con el tramo de Docker del último deploy self-hosted. Conservar el flujo existente hasta validar el piloto.
2. Publicar desde una rama protegida del repositorio privado en un paquete GHCR privado. El build no recibe secretos de staging. Guardar el digest de cada imagen, sin promover etiquetas mutables como `latest`.
3. Hacer que un proceso local fuera de GitHub Actions consuma solo el digest autorizado, con acceso de lectura al registro. Antes de reemplazar el contenedor: descargar la imagen, validar la revisión y la arquitectura, correr migraciones con la red y configuración actuales y conservar la referencia anterior. Después: esperar la prueba de salud. Un rollback de imagen solo es seguro si la migración sigue siendo compatible; no revertir la base automáticamente.
4. Probar el camino alternativo y verificar tiempos y recuperación en staging. Solo después considerar desregistrar el runner de este flujo; no tocar el de otros servicios.
5. Si se publica una copia limpia, usar un repositorio nuevo sin historial, secretos, logs, fixtures reales ni detalles operativos no destinados a publicación. Nunca registrar el homeserver como runner de esa copia. Confirmar qué código se autoriza a publicar y conservar el original privado.
