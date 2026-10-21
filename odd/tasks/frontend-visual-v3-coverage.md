# Cobertura del frontend visual v3

Base63d26c7, rama codex/frontend-visual-v3, worktree exclusivo buckets-visual-v3. Este documento distingue renderizado, interacción simulada y validación externa. Cierre local de implementación y QA; pulido visual adicional diferido por decisión del usuario. No implica despliegue ni aprobación de cada detalle.

## Rutas y superficies

| Ruta/superficie | Evidencia actual | Límite |
|---|---|---|
| `/` Resumen | A comparado visualmente390/1440, cuatro capturas claro/oscuro; preferencias y FX | Contratos de overview y equivalentes conservados |
| Personalizar resumen | Prueba integrada orden/ocultar/persistir; foco Tab/ShiftTab/Escape | Orden aplica a Más detalles; composición diaria fija, explicado en UI |
| `/cuentas` | Cards compactas compartidas, menú de tres puntos; crear, editar, ajustar, archivar y conciliar | Adaptador registra comandos, no persiste saldos |
| `/accounts/[id]` | Detalle y enlace desde cuenta; estados y matriz | Menú compartido en lista web y Android; acciones nativas abren su formulario y conservan guardas de identidad |
| `/buckets` | Lista2columnas móvil, metas, nominal por moneda, creación modal | Valores ficticios |
| `/buckets/[id]` | Fondeo nominal y extranjero, edición, devolución; estados/retry | Cálculo canónico intacto; fixture no valida resultado de escritura |
| Reserva de tarjeta | Déficit/excedente/reserva USD; cubrir, retirar, convertir, liberar | Fixtures adicionales consistentes; no son movimientos reales |
| `/movimientos` | Componente completo añadido a matriz y navegación | Lista/tab/recuperos de ejemplo; no backend real |
| `/movimientos/nuevo` | Siete recorridos de comando: gasto, ingreso, cambio ARS/USD, pago tarjeta, pagó contacto, compartido, gasto tarjeta | Revisión/confirmación/idempotencia según transporte existente |
| `/historial` | Filtro habitual, filtros avanzados plegables, CSV, filas/ID secundario; recaptura | Export de demo; no rendimiento con miles de filas |
| `/contactos` y ficha | Creación, entrada en ficha; tokens/estados y lectura nominal | Datos de ejemplo |
| `/cuenta-corriente` | Liquidación parcial, reversión explícita y comandos verificados | Sin escritura real |
| `/recurrentes` | Vistas web/nativa, confirmación de recordatorio, foco de diálogo | Motor de generación/DB fuera del refactor |
| `/cuotas` | Proyección y acciones agrupadas: registrar cargo, cambiar fecha, adelantar y cancelar | Controles y motivos existentes conservados |
| `/reglas` | Crear plegable, editar/desactivar, preview, revisión modal con teclado | Reclasificación secundaria plegable y abierta al llegar con movementId; comando verificado |
| `/reportes` | Filtros, tabla nominal, gráficos/barra accesible y enlace a historial | Moneda sin actividad muestra estado compacto; conserva gráfico y enlaces de monedas activas |
| `/notificaciones` | Revisar candidato, completar/cancelar e ignorar | Inbox de demo; no lectura del teléfono |
| `/login`, `/signup` | Etiquetas/autocomplete, temas, estado y responsive sin shell; regresiones login | No login/alta real ni proveedor externo |
| `/google-link` | Presentación real sin shell, estados y tests de acciones | Sin vinculación con Google real |
| `/oauth/consent`, expirado, `/oauth/connections` | Presentación real sin shell, forms y seis tests de navegador con Origin/CSRF | Sesión/códigos/grants simulados, no conexión real |
| Android cuentas/sobres | Crear/editar/ajustar/conciliar, reasignar/devolver y ramas de reserva | Componentes del bundle real en navegador; sin dispositivo/APK |
| Android login y scroll | Recuperación selectiva previa y tests de navegación/scroll | No instalación física |
| Vacío/carga/error |112 combinaciones visuales con contenido montado y contraste |14 superficies con estados; no afirmar cada combinación de cada modal |
| Offline/cache/sync |4 recorridos de desconexión→fallo→reintento, IDs estables, otro propietario intacto, snapshot | IndexedDB real del origen local, transporte simulado |
| Shell/temas |4 recorridos de navegación completa, detalles, volver, ruta activa; persistencia | Preferencia local por origen, no sincronización de tema entre dispositivos |

## Resultados verificables de la última pasada

-50 archivos /457 pruebas pasan, con `OAUTH_BROWSER_TESTS=1` (ninguna de esas seis omitida).
-Tipos y lint pasan. `git diff --check` pasa.
-Build web pasa con AUTH_SECRET y URLs DB ficticios a puerto1. Build móvil pasa; chunk709.92 kB y advertencia >500kB, sin APK.
-Matriz39 vistas ×2 temas ×2 anchos =156 renderizados, sin fallos de contenido, JS, contraste ni controles cortados detectados. No sustituye prueba funcional.
-104 comprobaciones de acciones nuevas (26×4),56 secundarias,52 principales/diálogos/persistencia,8 menús de cuentas,4 navegación y4 offline/sync. Comandos e inputs verificados en adaptadores de demo.
-112 estados ready/empty/loading/error. Audit espera contenido; RuleReview se inspecciona en portal.
-Evidencia JSON y PNG en ui-review/evidence. Comparador A en `/evidence/fidelity/compare.html`, referencias aprobadas intactas.

Se corrigió contraste del hover del Button primario claro: la opacidad80% daba4.45:1;90% cumple en la auditoría estable. No se bajó el umbral4.5:1. El test espera finalizar animaciones finitas para no medir interpolaciones de HMR/tema. La conciliación nativa fallaba por falta de fixture `accountGetReconciliation`; se completó su contrato sin modificar lógica de la app. Se agregó respeto por reduced-motion.

## Cierre local y límites

Los tres hallazgos visuales quedaron resueltos y verificados: estado compacto de moneda sin actividad, reclasificación plegable abierta desde Historial y acciones de cuotas agrupadas conservando confirmación/cambio/adelanto/cancelación. Se añadió el pedido explícito posterior del usuario: cuatro acciones de Cuentas detrás de tres puntos. Las cards miden136 px en390 y160 px en1440 en las fixtures; menú en portal con teclado, Escape/retorno de foco, clic exterior, límites de tarjeta y opciones de crédito verificados en ocho combinaciones.

La hoja de estilos sufrió una escritura errónea de TypeScript durante la edición. Se restauró la sección de layouts desde el build local previamente verificado y se reaplicaron los cambios acotados. Tipos/lint/builds y toda la pasada de QA se repitieron sobre la fuente restaurada; comparación A y cuatro auditorías de Resumen pasan. No se usaron sesiones privadas ni cambios ajenos para recuperarla.

No hay pendientes funcionales conocidos dentro del alcance local autorizado. Pulido estético adicional queda para feedback posterior; el usuario aprobó la base y pidió dejar detalles para después. Siguen fuera de esta entrega DB/ledger reales, rendimiento productivo, OAuth con cuentas reales y Android físico. El chunk móvil709.92 kB conserva advertencia >500kB; no se perfiló en dispositivo. Los adaptadores son stateless: prueban UI/comandos, no la persistencia contable posterior.

Los informes generados JSON y PNG permanecen locales; se publican scripts, fixtures y resúmenes de QA, evitando miles de líneas de resultados generados.

Los commits locales se organizan por fundamentos, cuentas, shell, resumen, superficies operativas, auth y evidencia de QA. Rollback por esas unidades; no revertir el cambio de espacios ajeno de src/server/features/options-handlers.ts en el checkout fuente. Sin push/merge/deploy/APK ni cambios de backend/datos reales.
