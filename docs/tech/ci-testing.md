# Pruebas del CI y pruebas con Postgres

El CI normal ejecuta `npm run test:unit`, lint y typecheck. En staging
también se comprueba la imagen antes de publicarla; esa comprobación
breve de arranque y migraciones no ejecuta la suite de integración.
No hay otro check automático de integración ni un segundo build en el modo normal de PR.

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
