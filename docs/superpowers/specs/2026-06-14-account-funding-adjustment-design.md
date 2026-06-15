# Buckets — Fondeo de cuentas (saldo inicial + puesta a punto) — Design

> Estado: **diseño aprobado por el CEO (modelo + UX + alcance)** — pendiente plan de implementación.
> Fecha: 2026-06-14
> Autor: CTO (sesión de brainstorming con Nacho)
> Origen: issue de dogfooding **"Fondeo de cuentas"** (Prioridad Alta · Bloquea uso diario).

---

## 1. Problema

El balance de una cuenta es **100% derivado de los movimientos** (`accountBalance`, `balances.ts`): no existe un campo "saldo" editable. Eso choca con dos necesidades reales del primer uso y del uso diario:

1. **Saldo inicial.** Al crear una cuenta no se puede declarar la plata que ya tiene. El usuario arranca en $0 y tiene que inventar un "ingreso" para reflejar lo que de verdad tiene. Fricción enorme en el primer uso.
2. **Puesta a punto (reconciliación).** Si hace tiempo que no se usa la app, o se olvidaron cargas, la plata real de la cuenta difiere de la que muestra Buckets. No hay forma de corregirlo sin falsear ingresos/gastos.

## 2. Decisiones tomadas (forks cerrados con el CEO)

1. **Alcance: solo cuentas reales** (`bank`/`wallet`/`cash`). Las tarjetas de crédito quedan afuera: no "tienen plata", tienen deuda, y esa deuda está espejada por el bucket reserve (invariante R6-C: reserve ≈ deuda). Setear deuda inicial obligaría a fondear el reserve en la misma tx → otro flujo, otro issue.
2. **Un solo mecanismo: tipo de movimiento `adjustment`.** Tanto el saldo inicial como la puesta a punto son el mismo concepto — *corregir el saldo a la realidad* — y se modelan con un movimiento de ajuste. Se descartó reusar `income`/`expense` (contaminaría las estadísticas de ingresos/gastos con eventos que no son plata real) y una columna `openingBalance` (rompería el invariante "balance 100% derivado" y dejaría el ajuste sin historial).
3. **El usuario siempre ingresa el MONTO ABSOLUTO** ("tengo $95.000"), nunca el delta. La app calcula `delta = target − saldoDerivadoActual` internamente. Es lo que el CEO pidió explícitamente: no ponerse a calcular el ajuste a mano.
4. **`adjustment` NO es un tipo cargable en el form de movimientos.** Se crea **solo desde flujos de cuenta** (alta con saldo inicial y acción "Ajustar saldo"). En el **historial sí se muestra** (label "Ajuste de saldo") para trazabilidad.

## 3. Modelo de datos

### MovementType (cambio)
- Nuevo valor de enum: **`adjustment`**. Migración Prisma (`ALTER TYPE "MovementType" ADD VALUE 'adjustment'`).
- **Sin columnas nuevas.** El ajuste reusa las patas de cuenta existentes.

### Representación del movimiento de ajuste
La dirección se codifica con la pata, el monto siempre positivo:
- **delta > 0** (subir saldo) → `accountToId` + `amountTo = |delta|` + `currencyTo`.
- **delta < 0** (bajar saldo) → `accountFromId` + `amountFrom = |delta|` + `currencyFrom`.

Helper puro **`adjustmentMovementData(account, deltaSigned, occurredAt, description?)`** → arma el objeto `data` del `movement.create`. **Única fuente de verdad** del mapeo signo→pata; lo usan los dos caminos (fondeo inicial y reconciliación).

## 4. Flujo de la plata e invariantes

Recordatorio del invariante central (por moneda): **`Σ(cuentas reales) = Σ(disponible de buckets) + "Para asignar"`**.

Un `adjustment` mueve el saldo real de UNA cuenta y **no toca ningún bucket** → cae entero en **"Para asignar"** (queda plata lista para presupuestar, o "Para asignar" baja si reconciliás hacia abajo).

| Acción | Cuenta real | Disponible bucket | Para asignar |
|---|---|---|---|
| `adjustment` +Δ (subir saldo) | +Δ | — | +Δ |
| `adjustment` −Δ (bajar saldo) | −Δ | — | −Δ |

Esto sale **gratis**: los reducers `accountBalance` y `toAssign` ya son genéricos sobre `accountFrom`/`accountTo`; el `adjustment` los atraviesa sin código nuevo en `balances.ts` ni en `overview.ts`.

## 5. Backend

### Servicio (`services/movements.ts`)
- Nueva variante en `CreateMovementInput`: `{ type: "adjustment"; accountId; delta /* signed */ }`.
- Validaciones: cuenta existe y es del usuario; cuenta **no** es `credit_card`; `delta ≠ 0`.
- Crea el movimiento vía `adjustmentMovementData`.

### Router (`trpc/routers/account.ts`)
- **`create`**: el input gana `initialBalance` (opcional, `nonNegativeMoneyString`). Si `> 0`, en una **tx interactiva**: crea la cuenta y, con la cuenta recién creada, inserta el `adjustment` (delta = +initialBalance, `occurredAt = now`). Atómico.
- **`setBalance`** (mutation nueva): input `{ id, targetBalance }`. Carga la cuenta (real, del usuario), `current = accountBalanceFor(db, id)`, `delta = target − current`. Si `delta = 0` → `BAD_REQUEST` ("El saldo ya coincide con la realidad."). Si no, crea el `adjustment`. Rechaza `credit_card`.

### `movement.create` (router de movimientos)
- **Sin cambios.** La unión discriminada de tipos cargables **no incluye `adjustment`** → inalcanzable desde la carga manual.

### `movement.list` / historial
- El DTO ya devuelve `type` genérico → el `adjustment` aparece en el historial. Solo se agrega el label en la UI.

### Balances / overview
- **Sin cambios de lógica.** Solo tests que documentan el comportamiento del `adjustment`.

## 6. UX

- **Alta de cuenta** (`bank`/`wallet`/`cash`): campo opcional **"Saldo inicial"** (monto ≥ 0). Default vacío = $0. No aplica a la tarjeta.
- **Lista/detalle de cuenta**: acción **"Ajustar saldo"** → diálogo "¿Cuánta plata tenés realmente en esta cuenta?" con input del **monto absoluto** → confirma → `setBalance`. La app muestra (opcional) el delta que va a aplicar antes de confirmar.
- **Historial de movimientos**: `adjustment` → label **"Ajuste de saldo"** (con la cuenta y el signo del delta).
- El form de carga de movimientos: **no cambia** (sin opción `adjustment`).

## 7. Tests (Strict TDD activo)

- **`movements.test.ts`**: `adjustment` +Δ usa `accountTo`/`amountTo`; −Δ usa `accountFrom`/`amountFrom`; rechazo `delta = 0`; rechazo `credit_card`; `currency` seteada según la cuenta.
- **`account.test.ts`**: `create` con `initialBalance` → crea el `adjustment` y el balance + "Para asignar" reflejan el monto; `create` con `initialBalance` omitido o 0 → no crea movimiento; `setBalance` calcula el delta correcto (subir y bajar); rechazo si el saldo ya coincide; rechazo `credit_card`.
- **`balances.test.ts`**: `adjustment` impacta `accountBalance` y `toAssign` en ambas direcciones.
- **E2E Playwright**: crear cuenta con saldo inicial → aparece en el balance y suma "Para asignar"; ajustar saldo hacia un valor distinto → el balance se corrige y "Para asignar" se mueve por el delta.

## 8. Alcance / fuera de alcance

**En alcance**: saldo inicial al crear cuentas reales + puesta a punto (reconciliación) vía monto absoluto, modelados con el tipo `adjustment`. Resuelve el issue "Fondeo de cuentas".

**Fuera de alcance (otros issues / changes)**:
- Saldo/deuda inicial en **tarjetas de crédito** (arrastra el invariante reserve≈deuda).
- Editar **otros campos** de la cuenta más allá del saldo (el nombre ya se edita; moneda es inmutable por diseño).
- Form de movimientos intent-based (#4) y transferencias desde la sección de cuentas (#3).

## 9. Secuencia

Cambio chico y autocontenido (un valor de enum + un helper + dos endpoints + UI puntual). Se apoya íntegro en el modelo de sobres ya live en staging; no toca tarjeta ni el motor de presupuesto. Buen candidato para staging-first inmediato tras el plan.
