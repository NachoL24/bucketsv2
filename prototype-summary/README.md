# Comparación visual de Resumen

Prototipo aislado sobre `63d26c78c0c2b30d7d07d5921c0e7036e52820b2`, rama `codex/frontend-visual-v3`.

- A: grafito/verde, sobres en cuadrícula, acciones cotidianas.
- B: claro/azul, presupuesto en filas, estructura de cuaderno.
- Misma fuente de fixtures en `app.js`. Sin API, autenticación, persistencia, analytics ni fuentes externas.
- El formulario simula una confirmación y no modifica importes. Navegación y acciones secundarias muestran mensajes explicativos del alcance del piloto.

Arranque desde la raíz del worktree con Vite ya instalado en el repositorio fuente:

```sh
/Users/nacho/Documents/bucketsv2/node_modules/.bin/vite prototype-summary --host 127.0.0.1 --port 4183 --strictPort
```

Abrir `http://127.0.0.1:4183/?variant=a` o `?variant=b`. No instalar dependencias.

```sh
node --check prototype-summary/app.js
node prototype-summary/check.mjs
```

Las capturas se generan en `evidence/` a 390 y 1440 px.

## Fixture contable (exclusivamente ficticia)

| Concepto | ARS | USD |
|---|---:|---:|
| Saldo en cuentas | 1.200.000 | 800 |
| Sobres: comida, transporte, servicios, alquiler | 900.000 | 0 |
| Sobre viaje | 0 | 500 |
| Reserva para tarjeta | 200.000 | 0 |
| Para asignar | 100.000 | 300 |
| Recuperos pendientes (no efectivo) | 45.000 | 0 |
| Deuda de tarjeta | 200.000 | 0 |
| Patrimonio nominal | 1.045.000 | 800 |

Las asignaciones y reservas suman el efectivo en cuentas; no son activos adicionales. Patrimonio = cuentas + recuperos − deuda. Tasa ficticia USD 1 = ARS 1.250; patrimonio equivalente ARS 2.045.000 o USD 1.636, dos representaciones del mismo total. El aviso de conciliación no inventa una diferencia cuantificada ni cambia saldos.

## Alcance integral posterior a elegir dirección

Resumen es el piloto. No reduce el refactor autorizado:

- [ ] Resumen: módulos, personalización, presets, tasa, integridad.
- [ ] Cuentas `/cuentas`, detalle `/accounts/[id]`: creación de cuenta/tarjeta, renombrar, ajuste, conciliación e historial.
- [ ] Buckets `/buckets`, `/buckets/[id]`: alta/edición, fondeo/retiro, metas, reservas/conversiones, faltantes y excedentes.
- [ ] Registro `/movimientos`, `/movimientos/nuevo`: gasto, ingreso, pagó un contacto, transferencia/cambio y pago de tarjeta; revisión y gastos compartidos.
- [ ] Recuperos: panel web y workspace móvil; cobros parciales y cuenta receptora.
- [ ] Historial `/historial`: filtros, búsqueda y exportación.
- [ ] Contactos `/contactos`, `/contactos/[id]`: alta, deuda, saldos y timeline.
- [ ] Cuenta corriente `/cuenta-corriente`: liquidaciones, compensación, contramovimientos e históricos.
- [ ] Recurrentes `/recurrentes`: reglas, pendientes, importe real y omitir.
- [ ] Cuotas `/cuotas`: compromisos y pendientes mensuales.
- [ ] Reglas `/reglas`: gestión, preview, revisión, historial y corrección.
- [ ] Reportes `/reportes`: ingresos/gastos, categorías, patrimonio, tendencias y detalle.
- [ ] Notificaciones `/notificaciones`: permisos/captura, inbox, revisión, confirmar/descartar.
- [ ] Autenticación `/login`, `/signup`, `/google-link`; consentimiento `/oauth/consent` y conexiones `/oauth/connections`.
- [ ] Shell móvil: sesión, navegación interna, cuentas/buckets, recurrentes/recuperos y diferencias reales de soporte.
- [ ] Navegación global: sidebar, barra inferior, Más, cabeceras, avisos y retorno.
- [ ] Sistema visual: tokens, tipo, importes, controles, tablas, gráficos, modales, hojas, confirmaciones y toasts.
- [ ] Estados: vacío/carga/error/reintento, validación, pendiente/éxito, offline, caché, outbox y funciones no disponibles.
- [ ] Accesibilidad y responsive: foco/teclado, lectores, contraste, escalado, targets táctiles, safe areas y movimiento reducido.

Antes de integrar: recuperar selectivamente las correcciones móviles de `5c0a38c` y `e936289` del checkout `buckets-login-fix`, ausentes en esta base. No aplicar toda la rama antigua. Preservar el cambio ajeno de espacios en options-handlers y los seis worktrees con modificaciones.

## Límites

No se tocaron pantallas de producción. No hay APK ni pruebas físicas. AGENTS.md exige consultar `node_modules/next/dist/docs/` antes de escribir código Next: esa ruta no existe en la instalación fuente inspeccionada. Este piloto es HTML/CSS/JS autónomo servido por Vite y no cambia código Next. Las skills UI se consultaron directamente; no se ejecutaron instaladores, hooks ni integraciones adicionales.
