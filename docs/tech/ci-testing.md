# Pruebas del CI y pruebas con Postgres

El CI de cada PR ejecuta `npm run test:unit`, lint y typecheck. No
construye ni publica la imagen de la app, ni inicia Postgres.
Al mergear a staging se reutiliza la validación del mismo árbol si existe;
si no, se corren esas verificaciones antes de desplegar. El deploy compila la
imagen una sola vez con una etiqueta temporal. Si pasan el build y las
migraciones, la activa, reinicia el contenedor y verifica `/api/health`. Un
fallo antes de ese punto no cambia la etiqueta de la versión activa.
El canary de GHCR con Postgres queda manual; el piloto que reutiliza una imagen
no tiene nuevas imágenes de PR a partir de este cambio.

En el homeserver se reutilizan las descargas de npm entre PRs desde una
carpeta propia del runner. Solo se comparte `_cacache`; `npm ci` respeta el
lockfile e instala un `node_modules` nuevo cada vez. Los faltantes se descargan
normalmente. Las pruebas y la construcción de la imagen no montan esa caché.
Si al iniciar o terminar la instalación supera 1 GiB, solo se descarta esa
caché de descargas. El log separa los tiempos de npm, Prisma, tipos, lint y unitarios.

Las pruebas nuevas que requieren base de datos deben llamarse
`*.integration.test.ts` (o `*.integration.test.tsx`). Los nombres
históricos excluidos están en `scripts/postgres-vitest-files.txt`.

Para probar migraciones o cambios de persistencia antes del merge, ejecutá
desde un checkout en el servidor con Docker, cuando no esté corriendo otro CI:

```bash
GITHUB_SHA="$(git rev-parse HEAD)" BUCKETS_TEST_POSTGRES=1 bash scripts/validate-staging-on-host.sh
```

Esto usa el commit indicado, crea Postgres descartable sin puerto del host
y ejecuta la suite completa y las pruebas de navegador. No modifica staging,
no aplica migraciones a datos reales, no construye ni publica la imagen de la app.
También podés usar `npm run test:run` con tu base de test local ya preparada.
