# Hito 2 — Recurrentes y recordatorios web — Implementation Plan

**Goal:** permitir configurar gastos recurrentes, materializar recordatorios en la web y confirmar un gasto desde el recordatorio sin duplicarlo.

**Scope MVP:** importes fijos, frecuencia mensual/semanal, una cuenta y un bucket de la misma moneda obligatorios, disparo a las 09:00 en la timezone del usuario, y estados `pending`/`confirmed`/`skipped`. No Telegram, BullMQ, rangos, frecuencia custom, aviso anticipado ni postergar: pertenecen a Hito 3 o se agregan cuando el dogfooding los justifique.

**Architecture:** un cron externo llama una route handler interna cada minuto. Esta materializa recordatorios en Postgres; la restricción única `(recurrentRuleId, scheduledFor)` es la autoridad de idempotencia. La confirmación usa la misma creación de `expense` que la carga manual y enlaza el movimiento dentro de una transacción. Se evita introducir BullMQ antes de que haya entrega por Telegram.

**Tech Stack:** Next.js 15, tRPC, Prisma/Postgres, `date-fns-tz`, Vitest y Playwright. Montos siguen siendo strings y pasan por `money()`.

## Review Workload Forecast

| Field | Value |
|---|---|
| Estimated changed lines | 750–1,000 |
| 400-line budget risk | High |
| Chained PRs recommended | Yes |
| Suggested split | DB + calendario → motor/API → UI + cron |

Decision needed before apply: Yes
Chained PRs recommended: Yes
Chain strategy: pending
400-line budget risk: High

## File Map

| File | Action | Description |
|---|---|---|
| `prisma/schema.prisma` | Modify | Enums, `RecurrentRule`, `Reminder` con snapshots y enlace único desde `Movement`. |
| `src/lib/dates.ts` | Replace | Cálculo timezone-aware de la próxima ocurrencia. |
| `src/server/services/recurrent-rules.ts` | Create | Materialización, confirmación y skip transaccionales. |
| `src/server/trpc/routers/recurrent-rule.ts` | Create | CRUD de reglas y listado/acciones de reminders. |
| `src/server/trpc/router.ts` | Modify | Montar router `recurrentRule`. |
| `src/app/api/internal/materialize-reminders/route.ts` | Create | Endpoint protegido por `CRON_SECRET`. |
| `src/app/(dashboard)/recurrentes/page.tsx` | Create | UI de reglas y pendientes. |
| `src/components/dashboard-nav.tsx` | Modify | Link a Recurrentes. |
| `.env.example`, `docs/tech/03-deploy-staging-selfhosted.md` | Modify | Secret y cron de staging. |

## Task 1: Schema y contrato de fechas (PR 1)

- [x] 1.1 Agregar enums `RecurrentFrequency` (`monthly`, `weekly`) y `ReminderStatus` (`pending`, `confirmed`, `skipped`) y los modelos `RecurrentRule`/`Reminder`; `dayOfMonth`/`dayOfWeek`, `accountId`, `bucketId`, `amountExpected`, `nextRunAt` y `scheduledFor` son obligatorios según frecuencia. El reminder snapshottea cuenta, bucket y monto para no cambiar si se edita la regla.
- [x] 1.2 Agregar a `Movement` los enlaces nullable `recurrentRuleId` y `reminderId` (este último único) y su relación Prisma. No crear un segundo `Reminder.movementId`: la relación se deriva desde `Movement.reminderId`. Generar migración aditiva e índices de due rules y pending reminders.
- [x] 1.3 Implementar en `src/lib/dates.ts` `computeNextRun` usando la timezone IANA del usuario y 09:00 local; mensual día 29–31 cae el último día del mes y una regla creada a las 09:00 o después agenda la próxima ocurrencia.
- [x] 1.4 Escribir tests unitarios RED/GREEN para semana, meses cortos, timezone y los límites antes/después de 09:00; correr `npm run test:run`.

## Task 2: Motor persistente y API (PR 2, base PR 1)

- [x] 2.1 Crear `materializeDueReminders(db, now)`: procesa reglas activas vencidas, crea reminder y avanza `nextRunAt`; captura colisión única como éxito para que dos ticks no dupliquen filas.
- [x] 2.2 Crear `confirmReminder`: reclama solo un reminder pending dentro de una transacción, llama a `createMovement` como `expense` o `credit_expense` según la cuenta de la regla y persiste `confirmed`, `movementId` y `respondedAt`; cualquier fallo revierte el reclamo.
- [x] 2.3 Adaptar `createMovement` para aceptar un `Prisma.TransactionClient`, sin duplicar validaciones de gasto ni romper movimientos manuales.
- [x] 2.4 Crear router `recurrentRule`: `list`, `create`, `update`, `archive`, `listReminders`, `confirmReminder` y `skipReminder`; validar ownership, cuenta/bucket activos y moneda coincidente.
- [x] 2.5 Tests de integración: aislamiento por usuario, cron repetido/concurrente, confirmación exactamente una vez, skip no crea movimiento y movimiento afecta cuenta/bucket como un expense normal.

## Task 3: Cron seguro y operación de staging (PR 3, base PR 2)

- [x] 3.1 Crear route handler `POST /api/internal/materialize-reminders` que exige `Authorization: Bearer $CRON_SECRET`, ejecuta el materializador y devuelve contadores sin datos financieros.
- [x] 3.2 Agregar `CRON_SECRET` a `.env.example` y documentar el cron de la notebook de staging (cada minuto, sin loguear el secret); producción usa el mismo contrato con Fly cron.
- [x] 3.3 Tests del handler: 401 sin/incorrecto secret y tick exitoso; verificar health/deploy sin requerir Redis ni BullMQ.

## Task 4: Pantalla web de Hito 2 (PR 3, después de 3.1)

- [x] 4.1 Crear `/recurrentes` como client component siguiendo `/movimientos`: formulario para regla mensual/semanal, importe, cuenta, bucket y próximo aviso; invalidar queries tras mutations.
- [x] 4.2 Mostrar reglas activas con editar/desactivar y sección de recordatorios pendientes; confirmar crea el gasto, skip lo descarta y ambos actualizan overview.
- [x] 4.3 Agregar link de navegación y estados vacíos/errores básicos; no construir un sistema de notificaciones propio.
- [x] 4.4 Agregar un E2E: crear regla vencida, invocar cron autenticado, confirmar desde la UI y verificar movimiento/bucket.

## Task 5: Verificación y cierre

- [x] 5.1 Ejecutar `npm run test:run`, `npm run typecheck`, `npm run lint` y el E2E nuevo; probar manualmente el cron dos veces sobre staging.
- [x] 5.2 Actualizar `docs/tech/01-architecture-spec-v1.md` para reflejar el alcance web-only y dejar BullMQ/Telegram explícitamente para Hito 3.
- [ ] 5.3 Dogfoodear una semana: alquiler, suscripción semanal y una regla mensual día 31 antes de ampliar el scope.
