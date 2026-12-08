# Buckets

Finanzas personales con presupuesto por sobres, ARS/USD, tarjetas y gastos
compartidos. El objetivo es reducir la fricción de mantener las finanzas
actualizadas y explicar cuánto dinero hay, cuánto está asignado y cuánto falta
cubrir. El registro manual sigue siendo el flujo de referencia.

## Estado del producto

La web contiene cuentas, movimientos, buckets multi-moneda, reservas de tarjeta,
reconciliación, recuperos, contactos y recordatorios. Android usa Capacitor con un
bundle local, almacenamiento de sesión seguro, outbox y captura de notificaciones;
la experiencia móvil completa sigue en desarrollo. El código Flutter de `mobile/`
se conserva como referencia y no es el cliente activo.

- [Estado actual: implementado, experimental y pendiente](docs/product/02-current-product-status.md)
- [Backlog y prioridades de producto (#117)](https://github.com/NachoL24/bucketsv2/issues/117)
- [Arquitectura de referencia](docs/tech/01-architecture-spec-v1.md)

`staging` contiene entregas posteriores al último sync con `main`. Consultá la rama
y los PRs antes de asumir que una funcionalidad ya está integrada o desplegada.
Una implementación en el repositorio no equivale a validación en un dispositivo.

## Arquitectura

| Capa | Ubicación / tecnología |
| --- | --- |
| Web | Next.js 15, React 19, TypeScript, Tailwind |
| API y dominio | tRPC y servicios compartidos en `src/server/services/` |
| Persistencia | Prisma 6, PostgreSQL, migraciones en `prisma/migrations/` |
| Contabilidad | Ledger canónico y cálculos con Decimal; montos serializados como strings |
| Autenticación | Auth.js; contraseña, vinculación Google opcional y sesiones móviles rotativas |
| Clientes externos | MCP con API keys y OAuth con permisos explícitos |
| Android | Capacitor 7, bundle Vite en `src/mobile-shell/`, plugins Java en `android/` |
| Offline | Snapshots por usuario, outbox idempotente y almacenamiento IndexedDB |

ARS y USD permanecen nominalmente separados. La tasa de referencia es explícita y
manual; las equivalencias convertidas no crean saldos ni conversiones reales.
Los buckets representan asignaciones de dinero ya contabilizado: no se suman de
nuevo al patrimonio. Offline replica lecturas y comandos, sin crear otro ledger.

## Desarrollo web

Requisitos: Node 20 (ver `mise.toml`), npm, Docker Compose y acceso a los registros
de paquetes. El lockfile es `package-lock.json`; usar `npm ci`.

```bash
npm ci
cp .env.example .env.local
```

Completá `AUTH_SECRET` con un valor aleatorio local. La plantilla ya apunta al
PostgreSQL de desarrollo; nunca usar una base de staging/producción para tests.
`.env.local` está ignorado por Git. Telegram y Sentry no son requisitos para
arrancar el flujo web básico.

```bash
docker compose -f docker-compose.local.yml up -d db
docker compose -f docker-compose.local.yml exec db pg_isready -U buckets
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Abrí `http://localhost:3000`. El compose local usa PostgreSQL 16; CI y staging usan
17. Prisma lee `.env.local`; no hace falta duplicar variables en `.env`.

El registro está cerrado por defecto. Para crear la primera cuenta de una instalación
nueva en un entorno controlado, configurá `BUCKETS_ALLOW_PUBLIC_SIGNUP=true` en
el servidor, reiniciá la app, creá la cuenta en `/signup` y volvé a desactivar
la variable con otro reinicio. Las cuentas existentes pueden iniciar sesión igual.

## Verificaciones

Las pruebas de integración usan una base **separada**, `buckets_test`, en el mismo
servidor local. Crear una vez y aplicar las migraciones antes de ejecutar la suite:

```bash
docker compose -f docker-compose.local.yml exec db createdb -U buckets buckets_test
DATABASE_URL='postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public' DATABASE_DIRECT_URL='postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public' npx prisma migrate deploy
npm run typecheck
npm run lint
npm run test:run
npm run build
```

Si `buckets_test` ya existe, omitir `createdb`. Vitest fija ambas URLs a esa base y
corre archivos de integración en serie porque comparten fixtures. Los datos de
prueba se eliminan entre casos.

```bash
npx playwright install chromium
OAUTH_BROWSER_TESTS=1 npm run test:run -- src/app/oauth/oauth-browser.test.tsx
npm run test:e2e -- e2e/login.spec.ts
npm run test:deploy-metrics
node scripts/verify-staging-workflow.mjs
```

Las seis pruebas OAuth de navegador son opt-in; un resultado omitido en la suite
normal no significa que se hayan ejecutado. Playwright levanta el servidor dev.
El build requiere acceso a Google Fonts y Prisma descarga motores con checksums;
resolver bloqueos de red sin desactivar las verificaciones.

## Android

Requiere Java 21 y Android SDK. `appId`: `app.buckets.mobile`.

```bash
VITE_MOBILE_API_BASE_URL=https://buckets-staging.zaosx.com npm run build:mobile-shell
npx cap sync android
(cd android && ./gradlew assembleDebug --no-daemon --max-workers=2)
```

El bundle local debe construirse **antes** del sync; no se usa `server.url` para
cargar toda la UI desde staging. La base de API debe ser una URL HTTPS explícita.
El workflow [Build Capacitor Android](.github/workflows/build-capacitor-android.yml)
publica el APK como artifact. Un APK compilado no valida por sí solo navegación,
permisos de notificaciones o comportamiento offline en Android.

## Integraciones y despliegue

- [MCP OAuth](docs/tech/mcp-oauth.md): configuración, consentimiento, permisos y límites.
- [Recuperos y reservas de tarjeta](docs/tech/recoveries.md).
- [PostgreSQL compartido de staging](docs/tech/shared-postgres-staging.md).
- [Operación de staging self-hosted](docs/tech/03-deploy-staging-selfhosted.md).

El workflow de staging valida con PostgreSQL aislado, tipos, lint, tests, build y
smokes antes del job self-hosted que migra y reinicia la aplicación. Los PRs validan
sin desplegar; un push a `staging` puede desplegar automáticamente. El despliegue a
producción está diferido. Los documentos históricos de arquitectura y producto
pueden describir planes no entregados; contrastarlos con el estado actual y los
issues enlazados.
