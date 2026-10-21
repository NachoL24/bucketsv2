> Estado vigente: cierre local de implementación/QA. Ver frontend-visual-v3-coverage.md; los checkpoints siguientes son historial.

# Corrección prioritaria de fidelidad A

La expansión y el cierre final se detuvieron al recibir el rechazo del usuario. Los cambios anteriores se conservan sin commit. El prototipo aprobado no se modificó.

Comparación capturada desde 4183/?variant=a y 4184/?screen=summary en oscuro a 390 y 1440 px. Fuentes PNG y métricas: `ui-review/evidence/fidelity/`. Comparador servido: http://127.0.0.1:4184/evidence/fidelity/compare.html.

## Diferencias comprobadas

- Sidebar de A: 210 px y cinco destinos. Actual: 256 px, logo/bloque de marca distinto, secciones Principal/Herramientas y lista extensa. Cambia toda la proporción horizontal.
- H1 de A: 30 px móvil y 36 px desktop, peso 650, “Tu día, en orden.”. Actual: 20 px, peso 600, “Resumen”, con eyebrow extra.
- A integra fecha, título y CTA; CTA de 48 px, ancho completo móvil. Actual separa título y acción en filas; CTA móvil de solo 184 px de ancho y 44 px de alto.
- A desktop: contenido principal + columna lateral de 304 px. Actual: módulos en dos columnas iguales, tarjetas de dinero real anidadas, sin el bloque verde Para asignar.
- A: sobres como cuatro tarjetas independientes grandes y fila USD aparte; actual: cinco sobres pequeños dentro de una tarjeta contenedora, textos truncados y sin los mismos ritmos/colores/tamaños.
- Actividad de A son filas sin tarjeta envolvente. Actual es otro módulo enmarcado, junto con cuentas, recuperos, distribución y desglose visibles como una sucesión de paneles.
- A deja compromisos y patrimonio en el lateral desktop; actual los lleva al final a ancho completo. En mobile el orden, espaciado y longitud total son distintos.
- A usa cuerpo de 14 px; actual 16 px con otra pila de fuentes. Diferencias adicionales de radio, pesos y márgenes.
- La toolbar de fixtures también ocupa espacio extra en 4184; no explica las diferencias de composición.

## Corrección mínima propuesta

Rehacer la composición de Resumen y shell desde el markup/CSS de A, conectándolos al modelo canónico, sin conservar la cuadrícula modular anterior como layout principal. Mantener personalización y módulos secundarios accesibles, sin dejarlos competir visualmente en el primer nivel. Reproducir sidebar, nav móvil, cabecera/CTA, tarjetas de sobres, columna Para asignar, actividad, compromisos y patrimonio. Ajustar parámetros verificables de geometría contra A; no modificar A para obtener una coincidencia.

Cambios funcionales pedidos que deben permanecer: Registrar movimiento completo en vez de Registrar gasto; selector claro/oscuro; funciones reales y preferencias existentes. No se justifican desviaciones de diseño por tests verdes.

Diferencias de datos que no se deben inventar para imitar A: overview no proporciona descripción libre ni gasto mensual por sobre; no deducir gasto como meta menos disponible. Usar métricas reales etiquetadas o lecturas existentes. Los recordatorios aportan importe previsto y fecha, no prueba de reserva: no afirmar “Reservado” sin fuente canónica. La conciliación real no debe mostrar una diferencia ficticia solo para igualar el aviso del prototipo. Se igualaron las fixtures de actividad y los dos recordatorios; saldos y equivalencias ya coincidían.

## Evidencia real de skills

En exploración/prototipo se leyeron los SKILL.md locales de frontend-design e impeccable y el inicio/prioridades de ui-ux-pro-max. Antes del prototipo se leyó también impeccable/reference/craft-floor.md. Para implementación se reutilizó esa lectura; no se ejecutaron motores/CLI de las tres ni buscadores de ui-ux-pro-max. Se usaron criterios de tokens, contraste, targets táctiles, foco y jerarquía; la revisión visual se hizo con capturas propias y Playwright, pero no comparando A lado a lado. Esa omisión causó la falta de fidelidad.

Al comenzar esta corrección se releen las guías de autoridad/composición de impeccable/reference/new-work.md y frontend-design y el workflow de ui-ux-pro-max. La autoridad visual ahora es el A aprobado. No se activaron hooks ni integraciones nuevas.

## Estado técnico preservado

444 pruebas pasaron; tipos/lint y builds web/móvil pasaron sobre el estado anterior a esta prioridad. 52 escenarios principales y 36 secundarios pasaron; 104 estados sin fallos de contraste/control tras completar fixtures; 4 escenarios offline/cache pasaron. La matriz extendida de 124 capturas completó geometría/contraste sin problemas, pero su assertion de contenido marcó el modal de reglas porque vive en un portal fuera del contenedor: corregir el alcance del selector, sin relajar el requisito de contenido visible. Nada de esto prueba fidelidad A.

## Checkpoint de recomposición aplicada

Se conectó `daily-summary.tsx` al DashboardContent real y a los callers web/mobile; el shell compartido usa cuatro destinos de A + Más (todos los destinos adicionales conservados). CSS semántico en daily-summary.css, importado por globals.css. No se editó el prototipo aprobado. Preview real: http://127.0.0.1:4184/?screen=summary. Comparador actualizado: http://127.0.0.1:4184/evidence/fidelity/compare.html. Capturas `approved-after-{390,1440}.png`, `actual-after-{390,1440}.png`, y `summary-{dark,light}-{390,1440}.png`; `before.json` conserva la desviación anterior, `after.json` registra la corrección.

Comprobación visual manual de ambas capturas oscuras junto a A: misma composición principal, sidebar 210px, lateral 304px, cuatro sobres/fila USD, orden responsive, bloques de actividad, Para asignar y patrimonio. Geometría comprobada: H1 x20/y166/30px a390 y x254/y149/36px a1440, igual a A. CTA móvil x20/y248/350x48, igual a A; desktop es más ancho y desplazado por texto Registrar movimiento y control Personalizar. Cambios intencionales: selector de tema y Avisos sustituyen los controles del laboratorio; aviso de conciliación refleja el estado canónico en lugar del problema ficticio de A; metas disponibles, no gasto mensual inferido; recordatorios como importes previstos, no falsamente Reservados; fechas/tipos canónicos de actividad; módulos anteriores y preferencias conservados como detalles secundarios. El patrimonio sigue secundario y no se identifica con efectivo.

QA de esta recomposición: tipos y lint pasaron; 56 pruebas focalizadas pasaron; 52 escenarios de interacción volvieron a pasar (7 movimientos, diálogos, foco 35 pasos, Escape, persistencia de tema en ambos tamaños/temas). Auditoría específica de Resumen pasó 4 combinaciones (390/1440 × claro/oscuro), sin errores JS, overflow, controles cortados ni fallos de contraste detectados; 10 destinos adicionales accesibles. La auditoría encontró que Más en desktop tapaba su propio disparador: se corrigió desplazando el menú fuera del sidebar y agregando Escape con devolución de foco. Capturas claras/oscuras y qa.json respaldan el estado actual.

Skills en este turno: relectura de guías frontend-design/ui-ux-pro-max/impeccable, craft-floor. Ahora sí se ejecutó `impeccable context --target src/features/dashboard/daily-summary.tsx` y `impeccable detect --json` sobre Summary/CSS/navigation. Context detectó ausencia de PRODUCT/DESIGN y autorizó refinamiento acotado de sistema existente; el brief aprobado del usuario guía esta corrección sin entrevista repetida. Detector: una advertencia `overused-font: Inter`; se conserva la tipografía de A deliberadamente. Sin hooks ni integraciones. No se ejecutó buscador ui-ux-pro-max ni se atribuye retrospectivamente uso de motores al trabajo anterior.

Pendiente antes de completar refactor: repetir builds web/mobile y suite amplia sobre la recomposición; actualizar matriz extendida para portal de RuleReview; repetir estados secundarios/offline sobre shell nuevo; verificar personalización completa (orden de módulos secundarios se conserva; composición primaria A fija); revisar enlaces reales de navegación y listado completo bajo ambos temas. El sello de captura móvil se movió al pie para no desplazar cabecera. La matriz funcional previa de 444 tests/36 secundarios/104 estados/4 offline y builds era anterior a esta corrección y no se presenta como verificación actual. No commits finales, push, merge, deploy ni APK. No cambios de backend o datos reales. Este checkpoint no declara completo el refactor integral.

## Checkpoint tras reconexión

Conexión recuperada y worktree/rama/base verificados. Las sesiones de servidor anteriores ya no existían; ambas previews se restauraron en4183/4184. `ps` fue denegado por el sandbox; no se reintentó ni se inspeccionaron procesos ajenos. Las sesiones propias y la carga de páginas sirvieron para comprobar las previews.

Hallazgo de QA: los dos Vite compartían node_modules/.vite y respondían504 Outdated Optimize Dep, generando páginas vacías. La primera pasada se invalidó. Se asignaron caches independientes con ui-review/vite.config.mjs y ui-review/prototype.config.mjs, sin cambiar A. Matrix ahora espera contenido o diálogo en portal; states rechaza cero muestras de texto. La matriz repetida pasó124 combinaciones (31vistas ×2temas ×2anchos), sin contenido ausente, JS, overflow, controles cortados o contraste detectado. Queda un ajuste final de historial móvil a una sola columna posterior a esa captura; verificar su captura al retomar.

Personalización: descripción y ayuda explican que las flechas ordenan Más detalles, mientras la vista diaria conserva composición; ocultar money/health/activity también afecta sus bloques principales. Prueba integrada verifica la persistencia, orden real de módulos, desaparición de actividad y permanencia del panorama patrimonial después de cerrar el modal. No se eliminó ninguna preferencia ni se requiere cambio de producto/backend. Mobile conserva ahora aria-current/aria-label al adaptar enlaces.

Composición secundaria: cuentas cambió a nombre/tipo + saldo destacado + fila separada de acciones; sobres tiene grilla de dos tarjetas móvil y tres desktop, cantidad predominante y metas secundarias; historial separa búsqueda habitual de filtros avanzados plegables, usa filas y deja identificadores/clasificación en detalles, conservando filtros/export. Tipografía, radios y jerarquía A se aplican a las superficies operativas. Se corrigió fixture history.count; no era cálculo real. Resumen añadió fallback nominal a data.toAssign cuando summary falta. Error de carga de Resumen ahora ofrece Reintentar real.

Verificaciones desde reconexión: 49archivos /451pruebas pasan, incluyendo OAUTH_BROWSER_TESTS=1 (las seis pruebas antes omitidas ya ejecutadas, sin DB real). Tipos/lint pasan. Builds web y mobile pasan después de recomposición secundaria; mobile625.86kB, advertencia chunk>500kB. Ajuste CSS final de una columna del historial posterior al build: recapturar/rebuild al retomar. La última ejecución válida de estados pasó104casos; secundarios36flujos; offline4casos caché/outbox. Estas tres ejecuciones fueron antes de los últimos ajustes de composición secundaria, por eso repetir sobre el cierre. No confundir los124renderizados con prueba funcional de todas las acciones.

Pendientes concretos: repetir estados/secundarios/interacciones tras CSS final; ampliar navegador offline a reconexión exitosa/fallo/reintento y aislamiento de propietario (ya cubierto unitariamente, falta recorrido visual); verificar preview navigation (el adaptador de demo aún enruta algunos destinos al resumen) y añadir vista normal de Movimientos a matriz (hoy el componente completo se ejercita en offline; register usa SharedMovementForm real). Revisar todas las acciones de edición/archivo/financiación/conversión de sobres y vistas nativas en fixtures, y las superficies de reglas/cuotas/reportes/contactos para composición A, no dar por terminado porque usan tokens. Revisar checklist con evidencias y límites. Repetir builds finales y organizar commits locales coherentes entonces; hasta aquí no hay commits nuevos. No bloqueos activos de conexión, permisos para modificar proyecto o backend. Sin push/merge/deploy/APK/datos reales.

## Checkpoint de cierre funcional ampliado

Ver frontend-visual-v3-coverage.md para tabla de rutas, evidencia y límites actualizados. Se resolvieron navegación demo (todos los destinos, links a detalles, back y activo), Movimientos normal en matriz, autenticación/OAuth sin shell como producción, sync offline→fallo→reintento con IDs estables y aislamiento de otro propietario, y reservas de tarjeta déficit/excedente/USD tanto web como nativas. Faltaba fixture de conciliación nativa; completada sin tocar app/contrato. Hover Button claro tenía contraste4.45:1; corregido con opacidad90% y validado sin relajar assertions. Reduced-motion agregado.

Última pasada:451tests/49archivos, tipos/lint/diff-check y builds web/mobile pasan;152renders/38vistas,112estados,104acciones nuevas,36secundarias,52principales,4navegación y4sync/caché pasan. Fuente actual respeta A y conserva lógica. Quedan hallazgos manuales explícitos de Reportes (gráfico vacío ocupa altura), reclasificación en Reglas y densidad de acciones en Cuotas. Por eso no se declara completo ni se hicieron commits todavía. Capturas/history actualizadas en ui-review/evidence. Referencia A sin cambios; sin datos reales, backend, push/merge/deploy/APK.

## Cierre local después de la aprobación de la base

Se completó lo iniciado sin ampliar pulido: gráfico vacío compacto, reclasificación plegable abierta con movementId y acciones de cuotas agrupadas, conservando registrar/cambiar/adelantar/cancelar. El pedido posterior de tres puntos quedó implementado con AccountCard compartido, Base UI Menu en portal y callbacks nativos a la acción correcta. Cards de ejemplo:136px en390 y160px en1440. Ocho combinaciones de menú pasaron opciones, restricciones de tarjeta, teclado, foco/Escape, clic exterior y no recorte. El resultado de la suite es 457 pruebas en 50 archivos.

Pasada final de fuentes:457pruebas,156renderizados (39vistas),112estados,104acciones,56secundarios,52principales,8menús,4navegación,4offline/sync y4auditorías de Resumen pasan. Tipos/lint/diff-check/builds web y mobile pasan. Chunk móvil709.92kB con advertencia >500kB; sin APK. No hay procesos de QA atascados ni bloqueos activos.

Commits de fuentes:1f10cd6 fundamentos,518e5e8 cuentas,08f43ea resumen/shell,3871830 superficies operativas,13d4032 auth. La unidad de composición es mayor al presupuesto orientativo de revisión; no se creó PR ni se comprimió código para alterar el conteo. La entrega usa estos commits juntos; los adaptadores de demo/evidencia se guardan aparte, sin PNG grandes. El checkout fuente conserva únicamente su modificación ajena de espacios. No backend/datos reales/push/merge/deploy/APK. Detalles estéticos adicionales diferidos por decisión del usuario; DB/ledger/proveedores reales y Android físico fuera de la verificación local.
