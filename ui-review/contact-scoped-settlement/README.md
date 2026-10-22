# QA de liquidación seleccionada

Dos recorridos Chromium: web 1280×900 y componente ContactsWorkspace compartido
con mobile a 390×844. API y PostgreSQL reales locales con usuarios sintéticos;
ningún dato de staging. El harness sustituye sólo el contenedor nativo y el
almacenamiento de sesión, no las respuestas de negocio. No se probó dispositivo
físico/APK. Las capturas están en screenshots/.

Usar exclusivamente PostgreSQL en 127.0.0.1:55439/buckets_test, con migraciones
aplicadas y Prisma generado. Compilar e iniciar Next con DATABASE_URL y
DATABASE_DIRECT_URL de esa base, AUTH_SECRET sintético,
NEXTAUTH_URL=http://127.0.0.1:3139 y AUTH_TRUST_HOST=true.

```sh
npm run start -- --hostname 127.0.0.1 --port 3139
npx vite --config ui-review/contact-scoped-settlement/vite.config.ts
npx playwright test --config ui-review/contact-scoped-settlement/playwright.config.ts
```

Ejecutar cada servidor en su terminal; Playwright necesita DATABASE_URL local.
No ejecutar a la vez que la suite Vitest que resetea esa base.

Comprobaciones: selección de once recuperos y una deuda, motivo obligatorio,
cerrar el detalle sin escribir, importe excesivo rechazado sin efectos,
respuesta perdida después del commit, doble clic/reintento con una sola clave,
un único recibo e ingreso total 50.593,60, recuperos cerrados, ajustes manuales
intactos y visibles por separado, neto cero y sin desborde horizontal móvil.
