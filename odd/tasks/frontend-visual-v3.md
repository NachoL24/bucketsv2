> Estado vigente: cierre local de implementación/QA. Ver frontend-visual-v3-coverage.md; los checkpoints siguientes son historial.

# Frontend visual v3 — checkpoint de implementación

Base: `63d26c78c0c2b30d7d07d5921c0e7036e52820b2`.
Rama: `codex/frontend-visual-v3`.
Worktree exclusivo: `/Users/nacho/Documents/Codex/2026-10-21/task-3/buckets-visual-v3`.

El usuario eligió A, con temas claro/oscuro y Registrar movimiento para todos los tipos existentes. El alcance es todo el frontend. Este documento NO declara completo el refactor.

## Decisiones y límites

- Sin cambios de backend, modelos, contratos, ledger, migraciones o datos reales. Auditoría: `features/movements/command.ts`, `transport.ts`, router movement y servicio movements. Los contratos existentes cubren ingreso, gasto (cuenta/tarjeta y compartido), transferencia/cambio, pago de tarjeta y pagó un contacto.
- El nombre/referencia de la contraparte sigue siendo opcional según el contrato existente. La UI ahora aclara que se necesita para el seguimiento del recupero. El sobre pasa a requerido al activar gasto compartido en el formulario, para no omitir la parte propia al registrar.
- `next-themes`, ya instalado, controla ambos entrypoints; preferencia local `buckets-theme`, sin API y sin sincronización entre dispositivos. El selector está disponible también en autenticación. Los orígenes web y Android guardan su preferencia local independiente con el mismo mecanismo.
- Se recuperaron selectivamente presentación accesible de login y scroll de `5c0a38c`/`e936289`. No se copió la rama antigua.
- AGENTS leído. La ruta `node_modules/next/dist/docs` no existe en esta versión instalada. Se consultó la documentación oficial Next 15 de root layouts como alternativa: https://nextjs.org/docs/15/app/api-reference/file-conventions/layout.
- No push, PR, merge, deploy, APK, Motorola ni acceso a secretos/sesiones privadas. Los seis worktrees con cambios ajenos no se tocaron. El checkout fuente conserva únicamente su modificación previa de espacios.

## Implementado, aún pendiente de cierre visual completo

1. Tokens semánticos claros/oscuros compartidos; fallback de fuente móvil; foco y controles táctiles; quitar máscaras de date/select para conservar controles nativos; feedback reusable QueryState.
2. Proveedor de apariencia en root web y mobile, selector persistido y toasts coordinados. Toolbar móvil visible, logout integrado en shell compartido y scroll reiniciado al navegar.
3. Resumen: sobres como primer módulo del preset presupuesto, CTA Registrar movimiento, patrimonio secundario compacto, módulos de detalle plegables, recordatorios existentes en próximos compromisos.
4. Registro: conserva comando/transporte/validaciones e idempotencia; copy sin internals del servidor y sobre explícito para compartidos.
5. Estados y colores de cuentas, buckets, contactos, recurrentes, notificaciones y reportes migrados a tokens. Diálogo de confirmar recurrente móvil usa el diálogo accesible compartido.
6. Login/registro con etiquetas persistentes y autocomplete. OAuth/Google separan presentación pura en `features/connections/` y mantienen lectura autenticada, CSRF, actions y rutas en servidor.
7. Preview `ui-review/` importa los componentes reales con adaptadores y fixtures de demo; nunca forma parte de las rutas de producción. No realiza operaciones reales. El prototipo comparativo original sigue separado en `prototype-summary/`.

## Cobertura del inventario

| Superficie | Implementación | QA al cierre pendiente |
|---|---|---|
| Resumen, ocho módulos, presets y personalización | Compartidos adaptados | Repetir capturas finales y foco del modal Personalizar |
| Cuentas `/cuentas`, `/accounts/[id]` | Tokens, layout, feedback, formularios existentes | Completar modales de reconciliación/edición |
| Buckets `/buckets`, `/buckets/[id]`, reserva de tarjeta | Tokens, formularios y detalles existentes | Cubrir todas las acciones secundarias y tablas |
| Movimientos `/movimientos`, `/movimientos/nuevo` | Flujo compartido de todos los tipos | Completar script de seis recorridos en ambos temas/tamaños |
| Recuperos | Workspace nativo y panel web conservados | Poblar fixture y revisar cobro parcial |
| Historial | Filtros/export conservados, estilos compartidos | Completar export/interacción y estados |
| Contactos, ficha, cuenta corriente | Tokens, espaciado, feedback y retry | Poblar liquidaciones/contramovimientos |
| Recurrentes | Web/nativo conservados; modal accesible nativo | Confirmación y cierre/foco |
| Cuotas | Formulario/proyecciones conservados | Poblar proyección y confirmar interacciones |
| Reglas y revisión | Tokens, feedback y retry | Poblar regla y review; revisar semántica del diálogo inline |
| Reportes | Tokens y colores semánticos de gráficos | Revisar tabla, foco de barras y contraste real |
| Notificaciones | Tokens y flujo existente | Poblar candidatos/revisión y estados offline |
| Login/registro/Google/OAuth/conexiones | Presentación adaptada sin cambiar seguridad | Revisar todos los estados y regresiones |
| Shell web/mobile y navegación Más | Compartido adaptado | Teclado, foco y tema restaurado |
| Vacío/carga/error/offline/outbox | Feedback compartido + pruebas existentes | Matriz visual de estados pendiente |
| Modales/inputs/selects/tablas/gráficos/toasts | Tokens compartidos | Contraste computado y controles en todos los casos |

## Verificación realizada

- `npm run typecheck`: pasó antes de los últimos ajustes menores; repetir al cierre.
- `npm run lint`: pasó antes de los últimos ajustes menores; repetir al cierre.
- Build Next con AUTH_SECRET y URLs DB ficticias a puerto 1: pasó. Sin conexión DB ni datos reales. El primer intento sin red falló al descargar Geist; con red autorizada pasó. Repetir por los cambios de presentación posteriores.
- `VITE_MOBILE_API_BASE_URL=https://api.buckets.test npm run build:mobile-shell`: pasó; chunk 618.51 kB, warning >500 kB. No sync ni APK.
- Suite UI/transportes/sesión/auth ampliada con `src/lib/offline`: 48 archivos y 443 tests pasaron antes del último ajuste de compartidos. Repetición final de checkpoint: 48 archivos / 443 tests pasan (15.95 s). Se actualizó la fixture del recorrido compartido para elegir el sobre requerido. Tipos y lint también volvieron a pasar después de todos los cambios actuales.
- `node ui-review/matrix.mjs`: 28 vistas × 2 temas × 2 anchos (390/1440), 112 renderizados sin error JS ni desbordamiento horizontal. Capturas en `ui-review/evidence/`; algunos cambios posteriores requieren recaptura final. Esta matriz NO prueba todos los controles internos.
- `node ui-review/interactions.mjs`: aún no termina en verde. Primera pasada avanzó por los seis flujos simulados a 390/claro, luego falló al comprobar foco tras abrir Personalizar resumen. Diagnosticar timing de carga/autofoco antes de afirmar defecto o éxito. No hay ninguna operación real.
- `git diff --check`: pasó.

## Continuación

1. Esperar el test de checkpoint si sigue corriendo y registrar resultado.
2. Resolver la comprobación de foco de Personalizar resumen y terminar interactions.mjs. El diálogo ya usa Base UI; no reemplazarlo sin diagnosticar la condición real.
3. Completar fixtures y matriz de vacío/carga/error/offline y estados de operaciones secundarias; no marcar el inventario como cerrado por el solo renderizado vacío.
4. Revisar contraste real en ambas paletas y capturas finales. Revisar límites de seguridad intactos en OAuth y gasto compartido.
5. Repetir tipos/lint/build web y mobile pertinentes por cambios nuevos, documentar límites Android físico y backend sin DB.
6. Organizar commits locales por unidades verificables. Actualmente los cambios siguen sin commit. No crear PR, push, merge ni deploy.

Rollback: los archivos modificados/new de `src/` son el refactor; `ui-review/` y `prototype-summary/` son herramientas aisladas. No revertir ni stagear el cambio ajeno del checkout fuente.

### Último checkpoint: fidelidad A recompuesta

Ver `frontend-visual-v3-fidelity.md` para el estado vigente: nueva composición real Summary + shell ya comparada visualmente a390/1440; 56 pruebas focalizadas, 52 interacciones y 4 auditorías de temas/tamaños pasaron. El listado anterior de continuación está parcialmente superado; siguen pendientes builds/suite amplia/matriz extendida y verificación completa tras esta recomposición. No commits finales por instrucción vigente.

### Checkpoint tras reconexión: verificaciones ampliadas

Estado vigente detallado en frontend-visual-v3-fidelity.md:451pruebas/49archivos pasan con OAuth navegador habilitado, builds web/mobile pasan, matriz124combinaciones pasa tras separar cachés Vite y corregir espera de portal. Personalización documenta y prueba efecto de orden/ocultar. Cuentas/sobres/historial tienen composición secundaria revisada hacia A. Persisten pendientes funcionales/visuales explícitos; no se declara cerrado ni se crearon commits.

### Checkpoint de cierre funcional ampliado

Estado vigente en frontend-visual-v3-coverage.md y frontend-visual-v3-fidelity.md. Pendientes anteriores de navegación/Movimientos/sync/acciones de reserva quedaron resueltos y comprobados.451tests,152renders,112estados y200escenarios funcionales pasan. Persisten tres hallazgos visuales manuales concretos; no declarar completo. Sin commits aún.

### Cierre local

Implementación y QA local cerrados con los límites de frontend-visual-v3-coverage.md. Menú de Cuentas compartido y tres ajustes ya iniciados completos; sin ampliación de pulido tras aceptación de la base. Fuentes guardadas en cinco commits locales (1f10cd6, 518e5e8, 08f43ea, 3871830, 13d4032). Sin publicación, backend ni dispositivo.
