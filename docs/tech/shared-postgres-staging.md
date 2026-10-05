# PostgreSQL compartido en homeserver (staging)

Athlium y Buckets usan **una instancia PostgreSQL 17** (`athlium-postgres`, red Docker `athlium_default`), con **dos bases y roles distintos**: `athlium`/`athlium` y `buckets_dev`/`buckets`. Cada app conserva sus migraciones y su base; una caída/reinicio del servidor afecta a las dos.

## Fuente de verdad operativa

- Athlium administra el contenedor y volumen persistente `athlium_athlium_pgdata` mediante `/home/nacho/athlium/docker-compose.yml`.
- Buckets staging administra **solo** su app mediante `docker-compose.staging.yml`. Ni `docker compose down --volumes` ni su workflow deben administrar el volumen de PostgreSQL.
- `/opt/buckets/staging.env` (fuera de Git, modo 0600) contiene `DATABASE_URL` y `DATABASE_DIRECT_URL` apuntando a `athlium-postgres:5432/buckets_dev?schema=public`. Nunca copiar credenciales a docs o al repo.
- La migración Prisma de CI entra en la red `athlium_default`. La validación de PR usa un PostgreSQL 17 efímero independiente.
- `docker-compose.local.yml` es **opcional para desarrollo aislado**; no levantar su servicio `db` en homeserver, porque crearía una segunda instancia permanente. Los tests de PR usan su DB efímera.

## Backups y rollback

Respaldar **ambas** bases antes de cambios de instancia; usar el cliente `pg_dump` de PostgreSQL 17 contra el servidor compartido. Guardar los dumps fuera del volumen y comprobar `pg_restore -l`, checksums y conteos de tablas importantes. La cobertura/automatización y retención de backups periódicos se deben gestionar para ambas bases.

Durante el corte desde PG16, detener la app de Buckets para congelar escrituras, hacer un último dump de `buckets_dev`, reconstruir esa base en PG17 y verificar conteos de todas las tablas y una consulta de la app. Después cambiar las URLs de entorno y hacer el deploy normal desde `staging`, comprobando migración, build/restart y salud. Conservar temporalmente el contenedor/volumen PG16 **detenido** y el dump final; ante fallo, volver las URLs al host viejo, levantar PG16 y recrear solo la app, sin sobrescribir datos nuevos sin una decisión explícita.

No reutilizar esta base de staging para pruebas destructivas locales. No eliminar el volumen antiguo hasta verificar también un deploy automatizado posterior y tener un backup periódico comprobado.
