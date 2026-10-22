# Transferencia FX y asignaciones: diagnóstico inicial

Base: `origin/staging` actualizado, `23dd5e7547db965b5fea8707209258e21bb18aa5`.
Rama exclusiva: `codex/fx-allocation-diagnosis`. No cambios de producción, contratos,
migraciones, configuración ni datos. No push/PR/deploy. Los ejemplos son ficticios.

## Causa comprobada

- `movements.ts`, rama `exchange`: escribe las dos patas reales de cuentas. Sin
  `bucketConversions` no escribe patas de presupuesto. No pierde efectivo.
- `balances.ts:toAssignByCurrency`: efectivo por moneda menos fondeo en esa
  moneda menos efectos presupuestarios liquidados. Cambiar la referencia FX no
  cambia esta identidad. Conciliación cero puede coexistir con Para asignar negativo.
- `BucketPeriod`/`bucketSlicesFor`: el fondeo pertenece a un sobre y moneda de
  origen, no a una cuenta real. No se puede deducir qué sobre financió el cambio
  a partir de la cuenta que entregó USD.
- La sugerencia actual (`exchange-buckets.ts`, formulario compartido) consume
  saldo firme, por orden de sobres, hasta el importe total del cambio; requiere
  contraparte de igual nombre, excluye reservas y sobres de pago. No descuenta
  primero dinero libre ni permite elegir cada slice. El formulario propone y
  confirma esas filas, pero no puede resolver el caso de una reserva USD en ARS.
- `convertReservation` realiza otro exchange y modifica períodos del mes actual.
  `convertPaymentSlice` realiza otro exchange marcado. Ninguno sirve para reparar
  presupuesto de un cambio ya registrado: duplicaría salida y entrada de cuentas.

## Reproducción aislada

Fixture: efectivo USD 1.000, asignaciones USD 900, libre USD 100. Cambio USD 500
por ARS 800.000 (efectivo 1.600). Resultado actual: efectivo USD 500, asignaciones
USD 900, Para asignar USD -400 y ARS 800.000; conciliación exacta.

Si el usuario confirma usar primero USD 100 libres, resta convertir USD 400 de
asignaciones seleccionadas: ARS 640.000 quedan asignados y ARS 160.000 libres.
No convertir automáticamente USD 500 de reservas: es otra decisión de presupuesto.
Los montos concretos del incidente no se copian a fixtures ni a este documento.

El test demuestra también que una marca exclusivamente presupuestaria puede
cambiar los slices sin tocar cuentas. Es una prueba de capacidad del reducer,
NO una implementación ni prueba de un endpoint, atomicidad o idempotencia.

## Propuesta mínima y decisión necesaria

1. Para nuevos cambios: vista previa separada de efectivo y presupuesto. Mostrar
   libre antes/después por moneda y el déficit que el cambio provocaría. Proponer
   “usar primero dinero libre”, visible y confirmable. Selección explícita de
   sobre, slice y monto para la parte asignada. Si hay varios sobres no escoger
   el primero ni inferir una categoría por nombre/cuenta. Alternativa: distribución
   proporcional solo como regla optativa visible, con importes confirmados.
2. Reserva extranjera dentro del sobre destino: reducir su slice de origen y
   aumentar firme al tipo efectivo. Firme en un sobre de moneda origen: elegir
   explícitamente sobre destino; no convertir la moneda/metadata del sobre entero.
   Reservas de tarjeta: elección explícita y mantener cobertura/deuda intactas.
3. Para cambios históricos: operación nueva enlazada al exchange existente,
   exclusivamente de presupuesto, sin cuentas ni nuevo exchange. Es un cambio
   de contrato real: las operaciones actuales no lo ofrecen. No implementado.
4. Reutilizar los importes reales de ambas patas y su razón efectiva; referencia
   solo para valuación. No inventar comisiones: si ya están separadas, no volver
   a descontarlas; si el destino es neto, explicitar esa política antes de fijar
   prorrateos. Precisión de DB 4 decimales, remanente de redondeo visible y
   determinista; suma de las porciones nunca excede las patas del exchange.
5. Transacción con bloqueo/validación de slices vigentes, propiedad, monedas y
   cupo pendiente del exchange; clave de idempotencia estable. Registrar filas
   ligadas al padre con importes/tasa y selección. Reversión compensatoria de
   presupuesto sin modificar el exchange; proteger eliminación independiente
   de hijos y definir eliminación/reversión del padre. El vínculo padre y cascade
   existen para `bucket_exchange`, pero no prueban por sí solos esta nueva UX.

Antes de código de producción: acordar uso libre primero vs selección libre,
semántica del asiento presupuestario y reversión. Evaluar extensión de
`bucket_exchange` para slices frente a tipo específico; no se afirma aún que no
requiera migración. Mantener compatibilidad de clientes que omiten las selecciones.

## Verificación y pendientes

Comando: `vitest run src/server/services/exchange-allocation-diagnosis.test.ts
src/lib/exchange-buckets.test.ts src/server/services/balances.test.ts`.
Resultado: 47 tests, 3 archivos, todos pasan (6 reproducciones nuevas). Sin DB.
`git diff --check`: correcto. Runtime/API: N/A, investigación con reducers puros;
no se ejecutaron servicios contra ninguna DB.

Pendiente tras decisión: test de servicio/API de corrección histórica que pruebe
saldo de cuentas idéntico, doble envío, concurrencia, agotamiento del cupo,
comisiones/redondeo, reversión, borrado del padre, slices consumidos o de otros
períodos, tarjetas y ambos clientes. No afirmar estas garantías por pruebas puras.

Rollback: quitar este documento y `exchange-allocation-diagnosis.test.ts`; no hay
cambio de comportamiento que revertir. No se alteraron worktrees preexistentes.

## Checkpoint de implementación autorizada

El usuario autorizó selección explícita, preview y reparación presupuestaria;
no autorizó ejecutar una reparación de sus datos ni seleccionar sobres por él.
Staging se volvió a consultar y sigue en `23dd5e7`.

Preparado, todavía NO listo para usar:

- Planificador puro `src/lib/fx-allocation.ts`: selección de firme/reservas,
  importes netos, cupo y residual de redondeo entre lotes; tarjetas solo convierten
  dentro del mismo sobre de pago. No selecciona sobres automáticamente.
- Modelo/migración aditiva `FxAllocation`: recibo idempotente enlazado al cambio,
  IDs de asientos y de compensación. No migra ni reescribe asignaciones anteriores.
- Servicio de preview/aplicación/reversión exclusivamente presupuestaria y
  handlers compartidos web/native. Bloqueo por usuario y validación de saldos;
  guardia de borrado para conservar el historial. Código aún sin checks integrados.
- Reducer `bucket_exchange` ampliado para slices de origen/destino. Pendiente
  revisar historia/reportes, invariantes de todos los consumidores y concurrencia
  con las otras operaciones de fondeo, además de los nuevos lotes.

Checks completados: 54 tests / 4 archivos pasan, incluyendo 7 del planificador;
ESLint de planificador, servicio y handlers nuevos pasa. Esto NO verifica DB,
idempotencia real, integración de nuevos movimientos ni UI.

Bloqueo técnico de generación (sin migrar ninguna DB): `prisma generate` intentó
`unlink /Users/nacho/Documents/bucketsv2/node_modules/.prisma/client/index.js` y
recibió `EPERM`. La copia de dependencias conservó `.prisma` como enlace absoluto.
Se reemplazó únicamente ese enlace del worktree por una copia local y se reintentó
una vez; mismo EPERM. Inspección posterior: también `node_modules/prisma` es un
enlace absoluto al CLI del checkout original. Se detuvo la generación tras el
segundo bloqueo. No se intenta escribir nuevamente en ese checkout.

Siguiente paso: preparar CLI y cliente de Prisma realmente locales, verificar
la resolución de ambos antes de volver a generar; luego DB efímera exclusiva,
tests de servicio/API y migración, selección/preview en formulario compartido y
reparación desde historial en web/native, offline/reintento, temas y responsive.
Todavía no hay commits, push, PR ni operación real de reparación.

### Checkpoint siguiente: instalación y frontend

Se movió la copia de dependencias con enlaces a
`/tmp/buckets-fx-diagnostic-deps-20261022`; no se usa como runtime activo.
Se intentó instalación del lockfile con `npm ci --ignore-scripts` contra
`https://registry.npmjs.org`, cache exclusiva `/tmp/buckets-fx-npm-cache`.
Dos intentos finalizaron con `ETIMEDOUT` (fallo de red, no denegación).
La instalación offline identificó faltantes concretos: Prisma 6.19.3 y Next
15.5.19. Ambos `npm cache add` desde sus tarballs oficiales terminaron en exit 0.
Falta volver a completar/verificar la instalación offline y comprobar realpaths
antes de generar Prisma. No se repitió generación contra el checkout original.

DB efímera creada desde imagen oficial ya instalada `postgres:16-alpine`:
contenedor exclusivo `buckets-fx-fixture-20261022`, localhost:59232,
base `buckets_fx_test`, credenciales ficticias de fixture. Sin migraciones
aplicadas y sin tests DB ejecutados todavía. Config dedicada `vitest.fx.config.ts`
exige localhost y ese nombre de base para evitar usar la DB compartida.

Código preparado pero aún NO compilado ni verificado en runtime:

- Selector compartido `fx-selection.tsx`: selección manual y libre primero como
  propuesta, neto recibido, efecto por moneda antes de confirmar.
- Diálogo `fx-repair.tsx`: preview servidor, UUID estable por selección, confirmación
  solo presupuesto, reversión en dos pasos y bloqueo offline. Se enlazó desde
  historial web y movimientos recientes web/native.
- Formulario/command compartidos usan selecciones explícitas; preview de reservas
  en options/overview. Compatibilidad del comando legado conservada.
- Totales de historial cuentan solo patas reales; historial/detalle de sobres
  contempla origen/destino de slices. Pendiente validar toda esa integración.
- Ocho tests DB preparados para cash intacto, conciliación, duplicados, cupo
  concurrente, reversión, borrado, ownership, tarjetas y nuevos exchanges atómicos.

Verificación de este tramo: `git diff --check` pasa. Los 54 tests reportados antes
no se volvieron a correr sobre estos últimos cambios; no se deben presentar como
prueba de la interfaz ni de los servicios integrados actuales.

Pendiente adicional de integridad: serializar también fondeo/retiro/reasignación
y conversores de reserva existentes con el mismo lock que consumos y lotes FX;
los lotes nuevos se bloquean por usuario, pero falta probar esas carreras cruzadas.
También faltan typecheck/lint/builds, nuevas pruebas UI y responsive/temas/foco,
regresión amplia y revisión de diff. No hay commits ni reparación real.

### Checkpoint tras reconexión: instalación y pruebas resueltas

Instalación offline del lockfile completó 923 paquetes. CLI Prisma, paquete
cliente y cliente generado resuelven dentro de este worktree (realpaths
comprobados). La caché de motores usa `XDG_CACHE_HOME=/tmp/buckets-fx-prisma-cache`.
El intento inicial de generación quiso actualizar la caché global y recibió
EPERM; tras verificar el soporte explícito de XDG en el código de Prisma se
redirigió a la caché de tarea y generó correctamente. No se cambió ningún permiso.
Lightning CSS opcional para macOS faltaba; se incorporó su tarball oficial completo
desde caché después de verificar SHA-512 exacto contra el lockfile. El tarball
parcial de Next descargado con curl nunca se utilizó.

Las 34 migraciones, incluida `20261022220000_fx_allocation_receipts`, se aplicaron
correctamente SOLO a la DB efímera. No se consultó ni migró una base real.
Se unificaron fondeo, retiro y reasignación entre tRPC y handlers y se añadieron
locks por usuario a conversores/pagos de reserva, compartidos con los lotes FX.

Resultados comprobados:

- Suite amplia: 1045 pasan, 6 omitidas de OAuth browser optativo, 124 archivos
  (123 pasan/1 omitido), 54.23 segundos; log `/tmp/buckets-fx-final-regression.log`.
- Tanda focal de 44 pasó con 9 casos DB de FX, incluidos retiro concurrente,
  atomicidad, ownership, reintentos, reversión y cuentas intactas.
- Tanda de UI/planificador: 31 pasó, incluido bloqueo offline, doble clic y UUID
  estable en resultado incierto. Tras guardar se limpian recibido/selecciones,
  con regresión para no heredar asignaciones en el siguiente movimiento.
- Typecheck/lint pasaron. Build web pasó al reintentar con red para Google Fonts;
  el primer fallo ENOTFOUND fue de DNS. Log `/tmp/buckets-fx-web-build.log`.
- Build mobile pasó con API ficticia HTTPS; warning chunk 720.66 kB. Sin APK.

QA visual realizado mediante CUA sobre componentes reales y fixtures en
`http://127.0.0.1:4186/fx.html`: formulario nuevo y reparación a 390/1440, claro y
oscuro; capturas inspeccionadas, sin overflow ni botones cortados detectados.
Contraste muestreado: 44 textos en formulario y 18 en diálogo, sin fallos después
de interpretar correctamente fondos OKLab (el parser RGB inicial dio falsos
positivos). Tabulación alcanza confirmación; Escape cierra y devuelve foco al
botón de apertura. Se recorrieron aplicar/revertir y confirmar movimiento SOLO
en la demo en memoria. Fixture bloquea fetch; no simula una API remota real ni
prueba Android físico. El viewport temporal se restauró.

Guía Impeccable principal leída para esta auditoría. No se ejecutó engine ni
hooks; la desconexión impidió cargar contexto y la referencia craft-floor no
estuvo accesible por el proveedor. Se consultó el documento de fidelidad existente
y se conservó la dirección A. No se atribuye esta medición a un motor de skills.

Hallazgo final en consumidores: DTO de detalle podía informar firme 0 en lugar
de la salida de reserva, o atribuir al destino una reserva perdida solo en origen.
Corregido por efectos del slice del sobre consultado; web/native muestran además
la reserva cuando el mismo asiento cambia firme y reserva. Regresión DB de sobres
distintos añadida: 13 pruebas focales pasan (10 FX + 3 detalles), log
`/tmp/buckets-fx-detail-check.log`. Es posterior a los builds y suite amplia
anteriores: repetir verificaciones afectadas y capturar detalle antes de cierre.

Pendiente del cierre: confirmar typecheck último ajuste, lint/builds afectados,
QA del detalle de sobre y revisión final de diff/migración; luego commits locales
coherentes. No hay push/PR/deploy ni reparación real y no se eligieron sobres del
usuario. DB/preview propios permanecen disponibles; no se interrumpieron otros
procesos ni se tocaron worktrees anteriores.

El rollback de esta fase comprende la migración y modelo nuevos, servicios y
planificador FX, extensiones de handlers/create/delete/reducer/reset y sus tests;
no requiere modificar datos reales porque la migración solo se aplicó a la DB efímera.

### Cierre local verificado

La implementación queda cerrada localmente, sin publicación ni reparación del
caso real. Base: `23dd5e7547db965b5fea8707209258e21bb18aa5`, rama
`codex/fx-allocation-diagnosis`, worktree exclusivo `buckets-fx-allocation`.

Después del último ajuste del DTO y sus etiquetas web/mobile:

- Typecheck y lint de todos los TS/TSX cambiados pasaron; también lint de los
  fixtures nuevos y `git diff --check`.
- Build web y mobile finales pasaron: `/tmp/buckets-fx-final-web-build.log`
  y `/tmp/buckets-fx-final-mobile-build.log`. Mobile conserva el warning de
  chunk de aproximadamente 720.66 kB; no se generó ni instaló APK.
- Las 13 pruebas focales posteriores al DTO pasaron: 10 FX integradas con DB
  efímera y 3 de detalle de cuentas/sobres. Incluyen cuentas intactas, presupuesto,
  duplicados/concurrencia, ownership, tarjeta, atomicidad y reversión.
- La suite amplia de 1045 aprobadas/6 omitidas corresponde al código después
  del reset del formulario y guard de reversión, ANTES del último ajuste DTO.
  No se repitió innecesariamente: ese ajuste está cubierto por las 13 focales,
  typecheck, lint, builds y QA posteriores.

QA final del detalle: componentes reales `BucketDetail` y `NativeBucketDetail`
con DTOs generados por los servicios canónicos en la DB efímera. En ambas
implementaciones, ambos temas y 390/1440 px se verificaron origen y destino:
salida **USD -400** y entrada **ARS +640000**, respectivamente. Histórico mensual
expresa el equivalente en moneda del sobre; la fila individual conserva la
moneda del slice. Muestreo de contraste de 21 a 38 textos por vista sin fallos,
sin overflow del documento ni botones cortados. La tabla web tiene scroll
horizontal propio en mobile. Capturas inspeccionadas; viewport restaurado.

Preview verificada: `http://127.0.0.1:4186/fx.html`, con enlaces de detalle origen/
destino web/mobile. El formulario y reparación utilizan mocks en memoria con
fetch bloqueado; los detalles usan JSON sintético generado localmente.
No representa autenticación/API remota ni Android físico. La DB efímera valida
servicios reales; no equivale a una prueba contra staging ni datos del usuario.

Migración requerida antes de utilizar la nueva función:
`20261022220000_fx_allocation_receipts`. Es aditiva (recibos auditables), sin
backfill ni conversión automática. Tras uso real, revertir código requiere
conservar recibos y movimientos compensatorios; no borrar auditoría para hacer
rollback. El borrado directo del cambio con recibos se rechaza deliberadamente.

La reparación histórica está disponible mediante selección explícita y preview;
NO se ejecutó en datos reales. Queda pendiente que el usuario confirme sobres y
montos. No hay bloqueos técnicos locales; quedan fuera de esta entrega despliegue,
migración real, integración autenticada remota y prueba en dispositivo físico.
