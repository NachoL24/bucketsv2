# QA de cancelaciones sin cobro

Prueba Chromium con PostgreSQL 17 aislado en `127.0.0.1:55439/buckets_test`.
El fixture rechaza otra base. Crea usuarios exclusivamente sintéticos, inicia
sesión mediante los endpoints reales y opera el build web y el componente
`NativeRecoveryWorkspace` con el cliente compartido contra `/api/features`.
El harness mobile reemplaza sólo el contenedor Capacitor y su almacenamiento
seguro: no simula respuestas de negocio ni reemplaza los handlers.

## Reproducir

Aplicar las migraciones al PostgreSQL aislado y generar Prisma. Compilar web
con `DATABASE_URL`/`DATABASE_DIRECT_URL` de esa base y `AUTH_SECRET` sintético.
Iniciar ese build con las mismas variables, `NEXTAUTH_URL=http://127.0.0.1:3139`
y `AUTH_TRUST_HOST=true`:

```sh
npm run start -- --hostname 127.0.0.1 --port 3139
npx vite --config ui-review/recovery-cancellation/vite.config.ts
npx playwright test --config ui-review/recovery-cancellation/playwright.config.ts
```

Cada comando corre en su terminal; el último necesita las variables de la base
local. No ejecutar en paralelo con tests que resetean esa misma base.

## Resultado y límites

Dos recorridos E2E aprobados, web de 1280 px y componente mobile de 390 px:

- Motivo vacío o espacios impide confirmar; cerrar el detalle y navegar/volver
  no escribe y descarta el borrador sin confirmar.
- Importe mayor al pendiente muestra el error del servidor sin escrituras.
- Error de red antes de ejecutar conserva la clave; doble clic en el reintento
  produce una sola cancelación.
- Cancelación parcial 1.000 y total restante 3.200 dejan dos registros auditados,
  pendiente cero y un cobro anterior separado como `settled/cash`.
- Gasto original, movimientos con patas de cuenta y cobro anterior intactos;
  cuenta corriente del contacto en cero.
- Sin desborde horizontal en mobile. Texto de falta de deshacer visible antes
  de confirmar; los ajustes auditados no ofrecen Borrar.

La inspección visual encontró el Borrar engañoso en ajustes; se retiró en web
y mobile, manteniendo la protección del backend. Se aclaró que la parte del
contacto mostrada en el gasto es la original. Las capturas finales están en
`screenshots/`. No se probó APK/dispositivo físico ni se utilizaron datos reales.

Esta unidad se puede revertir retirando harness, pruebas y ajustes de presentación;
no revierte ni modifica cancelaciones guardadas.
