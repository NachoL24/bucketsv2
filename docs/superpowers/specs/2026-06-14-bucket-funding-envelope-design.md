# Buckets — Modelo de Fondeo (presupuesto por sobres) — Design

> Estado: **diseño aprobado por el CEO (modelo + UX + alcance)** — pendiente plan de implementación.
> Fecha: 2026-06-14
> Autor: CTO (sesión de brainstorming con Nacho)
> Origen: issues de dogfooding de Hito 1 — **#5 "Fondeo de buckets"** y **#7 "Ingresos"**.

---

## 1. Problema

En Hito 1 un bucket `monthly` tiene `monthly_budget`: un **número de plan**, desacoplado de la plata real. El usuario (Nacho) espera **presupuesto por sobres (zero-based / YNAB)**: tengo plata real, la **asigno** a los buckets (fondeo), la suma de los buckets nunca pasa lo que tengo, y después gasto del bucket. Síntoma relacionado (#7): al cargar un ingreso, la app ofrece asignarlo a un bucket, cuando en el modelo de sobres el ingreso debería ir a un pool "Para asignar".

## 2. Decisiones tomadas (forks cerrados con el CEO)

1. **Sobre flexible con empuje suave.** Asignás lo que quieras; "Para asignar" siempre visible como meta a $0, pero la app **no bloquea ni reta** si dejás plata sin asignar. Base cero disponible, sin fricción obligatoria.
2. **Un solo tipo de bucket + metas opcionales.** Se retira el enum de 3 tipos. Un bucket puede tener, opcionalmente, una **meta mensual** (cuánto fondear por mes → nudge) y/o una **meta total** + fecha (objetivo con barra de progreso).
3. **Asignación por período (Enfoque ②).** Se usa `bucket_periods` con `allocated` por mes → habilita el **histórico** de asignado/gastado/disponible por mes y por bucket.
4. **Fondear es una acción de la pestaña Buckets, NO un movimiento.** Presupuestar ≠ registrar un hecho real. El fondeo se gestiona en el detalle del bucket; la sección Movimientos sigue siendo solo eventos del mundo real.
5. **"Para asignar" es derivado** (sin entidad nueva): `Σ(cuentas reales) − Σ(disponible de buckets)`, por moneda.
6. **Arrastre (carried-in) derivado al leer**, sin cron de cierre de mes.

## 3. Modelo de datos

### Bucket (cambios)
- **Se elimina** el enum `bucket_type` y el enum `rollover_mode` (y el CHECK `bucket_type_fields`).
- `monthly_budget` → **`monthly_target`** (nullable): meta de fondeo mensual (solo nudge, no es plata).
- Se conservan `goal_target` y `goal_deadline` (nullable) como "meta total" + fecha.
- Se conservan `name`, `currency`, `icon`, `color`, `archived_at`, timestamps.
- El **bucket de pago de tarjeta** sigue marcándose por la FK `accounts.payment_bucket_id` (no por tipo). No se toca su lógica.

### bucket_periods (se empieza a usar)
- Una fila por `(bucket_id, period_start)` con **`allocated`** = lo asignado a ese bucket ese mes (settable).
- **Se eliminan** `carried_in` y `closed_at` (eran para un motor de rotación que ya no hace falta; el arrastre se deriva).
- `period_start` = primer día del mes en TZ del usuario (`America/Argentina/Buenos_Aires`).

### Movements
- **`income` deja de aceptar bucket** (`bucketId` ya no aplica a income). Resuelve #7.
- `expense`, `transfer`, `exchange`, `credit_expense`, `credit_payment`: **sin cambios**.
- `bucket_transfer` (reasignar entre buckets) **sale de la UI de Movimientos** y pasa a ser una acción de presupuesto en la pestaña Buckets (ver §6). Mecánica: **ajusta el `allocated` del mes actual de ambos buckets** (origen −, destino +) → `Σ allocated` sin cambio, "Para asignar" sin cambio. El tipo `bucket_transfer` queda en el enum sin uso desde la UI.

## 4. Flujo de la plata e invariantes

Invariante central (por moneda): **`Σ(cuentas reales) = Σ(disponible de buckets) + "Para asignar"`**. Las cuentas `credit_card` (deuda) NO cuentan como "cuentas reales".

| Acción | Cuenta real | Disponible bucket | Para asignar |
|---|---|---|---|
| Ingreso | +monto | — | +monto |
| Fondear (Buckets tab) | — | +monto (bucket destino) | −monto |
| Reasignar entre buckets | — | −A / +B | sin cambio |
| Gasto con bucket | −monto | −monto | sin cambio |
| Gasto sin bucket | −monto | — | −monto |
| `credit_expense` ($X) | — (sube deuda tarjeta) | −X categoría, +X reserve | sin cambio |
| `credit_payment` ($P) | −P | −P reserve | sin cambio |

El modelo de tarjeta queda **consistente y sin cambios**: el bucket reserve ya es "plata asignada real", por eso `credit_expense`/`credit_payment` no alteran "Para asignar".

## 5. Cálculos (todo derivado salvo `allocated`)

- **Disponible(bucket)** = `Σ allocated (todos los meses)` + efectos de movimientos sobre ese bucket (gasto −, transfer ±, y para el reserve de tarjeta: credit_expense +, credit_payment −). El ingreso ya no aporta a buckets.
- **Para asignar(moneda)** = `Σ(balance de cuentas bank/wallet/cash de esa moneda) − Σ(disponible de buckets de esa moneda)`.
- **Histórico por mes (grilla)** para un bucket, mes M:
  - *Asignado(M)* = `bucket_periods.allocated` de M.
  - *Gastado(M)* = `Σ` de gastos (expense/credit_expense como categoría) de ese bucket con `occurred_at` dentro de M (TZ AR).
  - *Disponible fin de M* = `Σ allocated (meses ≤ M) − Σ gastado (≤ fin de M)` (arrastre cumulativo, sin cron).

## 6. UX

### Pestaña Buckets
- **Banner "Para asignar"** arriba, por moneda. Verde si ≥ 0; rojo si te pasaste (empuje suave, no bloquea).
- **Lista de buckets**: cada uno con su *disponible* + progreso (si hay meta mensual: "asignado $X / meta $Y" del mes; si hay meta total: barra hacia el objetivo).
- **Click → detalle del bucket** (`/buckets/[id]`):
  - Disponible grande.
  - **Fondear**: input "asignar este mes" (setea o suma el `allocated` del mes) + atajo "fondear hasta la meta".
  - **Editar** nombre/metas, **archivar** (resuelve #1 para buckets).
  - **Histórico (grilla)**: meses × [Asignado · Gastado · Disponible fin de mes], el más nuevo arriba.
  - **Gastos del bucket**: lista de movimientos que lo tocaron.

### Movimientos
- Sin cambios respecto al fondeo: sigue siendo solo eventos reales. (El form de movimientos intent-based — issue #4 — es un cambio separado.)

### Dashboard (Resumen)
- Agrega "Para asignar" por moneda como número de cabecera del presupuesto.
- La sección de buckets muestra disponible (y progreso de meta).

## 7. Impacto en lo existente y migración

- **Schema/migración**: drop enums `bucket_type`/`rollover_mode` + CHECK; rename `monthly_budget`→`monthly_target`; drop `bucket_periods.carried_in`/`closed_at`. Migrar buckets `monthly` actuales → `monthly_target` con el budget viejo.
- **Backend**: endpoints nuevos — fondear (set `allocated` del mes), detalle de bucket + histórico; `bucket.create`/`update` sin tipo (con metas opcionales); `income` sin bucket; `overview` agrega "Para asignar" y recalcula disponible. Funciones de balance: agregar cálculo de disponible con `allocated` + histórico por mes.
- **Tarjeta**: NO se toca.
- **Migración de datos**: Nacho es el único usuario y staging se resetea fácil → riesgo bajo.
- **Tests**: Strict TDD. Foco en los cálculos puros (disponible, para asignar, grilla histórica) como funciones testeables sin DB, + integración de los endpoints, + E2E del flujo fondear→gastar→ver disponible/grilla.

## 8. Alcance / fuera de alcance

**En alcance**: el modelo de sobres completo (fondeo, "Para asignar", metas, histórico, detalle de bucket) — resuelve #5 y #7, y #1 para buckets.

**Fuera de alcance (otros issues / changes)**:
- #1 editar **cuentas y movimientos** (este change cubre buckets nada más).
- #2 fecha/hora editable en el movimiento (fast-follow aparte; el backend ya soporta `occurredAt`).
- #3/#4 form de movimientos intent-based + transferir desde la sección de cuentas (UX aparte).
- #6 cuentas de inversión con valuación manual (V1.1/V2).
- UX/explicación de la **tarjeta de crédito** (Nacho la quiere clarificar aparte).

## 9. Secuencia

Es un cambio grande que redefine buckets → se trata como el próximo build ("Hito 1.5"), y **simplifica el rollover de Hito 2** (el sobrante simplemente queda en el bucket; no hay motor de rotación).
