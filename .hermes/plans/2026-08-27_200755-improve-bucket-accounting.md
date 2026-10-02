# Mejorar claridad y consistencia del modelo de Buckets

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.

**Goal:** Hacer que Buckets distinga de forma explícita entre dinero real, dinero asignado, dinero libre, reservas de tarjeta y sobregasto, sin perder el ledger derivado de movimientos.

**Architecture:** Mantener los saldos derivados desde `movements` y las asignaciones desde `bucket_periods`, pero crear un resultado único de reconciliación que explique cada componente. Separar en la API el valor nominal de cada moneda de su valor convertido para presentación. Convertir el overspending en un estado explícito que requiere cobertura o queda claramente advertido.

**Tech Stack:** Next.js/TypeScript, tRPC, Prisma, PostgreSQL, `decimal.js`, Vitest.

---

## Contexto verificado

El entorno desplegado es `bucketsv2-app-1`, con el código checkout en:

`/home/nacho/actions-runner/_work/bucketsv2/bucketsv2`

El código actual ya deriva:

- saldos de cuentas desde las patas de `movements`;
- disponibilidad de buckets desde `bucket_periods` y efectos de movimientos;
- `toAssign` por moneda, descontando asignaciones y efectos por moneda de origen;
- reservas multi-moneda mediante `reserveDelta`, `reserveCurrency` y `fxRate`;
- deuda de tarjeta y bucket de pago vinculado.

Estado observado en el overview:

- Visa Galicia ARS: deuda `969919.70`, bucket de pago `969919.7252`.
- Ese bucket está formado por `273385.60 ARS` firmes más `447.0694 USD` de reserva.
- Cleo está en `-100000 ARS` disponible.
- `toAssign`: `161110 ARS` y `1239.0615 USD`.
- Wallbit tiene `1759.90 USD`, pero parte del USD está comprometido como reserva cruzada del bucket de tarjeta.

No se deben modificar saldos ni hacer reset durante esta fase.

---

## Diseño recomendado

### 1. Contrato conceptual único

Documentar y aplicar estas definiciones:

```text
Dinero real por moneda
= suma de saldos de cuentas no credit-card

Dinero asignado
= asignaciones de bucket_periods por moneda de origen

Efectos de buckets
= gastos, pagos, transferencias y reservas que modifican asignaciones

Para asignar
= dinero real - asignaciones - efectos de bucket por moneda real

Deuda de tarjeta
= saldo derivado de la cuenta credit_card

Cobertura de tarjeta
= reserva firme + reservas extranjeras valuadas a la cotización elegida
```

La API debe devolver los componentes, no solamente el resultado final.

### 2. Separar nominal y valuado

Para buckets multi-moneda, no devolver únicamente `available` convertido a la moneda del bucket. Devolver también:

```typescript
{
  available: string,
  firm: { currency: string, amount: string },
  reserves: [{ currency: string, amount: string }],
  valued: { currency: string, amount: string, fxRate: string | null }
}
```

El campo existente `available` puede conservarse por compatibilidad, pero la UI debe mostrar el desglose.

### 3. Auditoría de reconciliación

Agregar un endpoint/query de overview o una vista específica con:

```typescript
{
  currency: "ARS" | "USD",
  realBalance: string,
  assigned: string,
  bucketEffects: string,
  toAssign: string,
  unexplainedDifference: string
}
```

La aceptación principal es:

```text
unexplainedDifference == 0
```

con tolerancia de redondeo monetario definida en un solo lugar.

### 4. Overspending explícito

Conservar la posibilidad de registrar un gasto mayor al disponible, pero convertirlo en un estado de primera clase:

- `overspent: true`;
- `overspentAmount`;
- `overspentCurrency`;
- acción de “Cubrir faltante” desde otro bucket o desde Para asignar;
- alerta visible en overview y detalle;
- no permitir ocultarlo como un simple saldo negativo.

No bloquear inicialmente los gastos, porque bloquearlos puede impedir registrar movimientos reales de una cuenta. La primera versión debe advertir y facilitar la cobertura.

### 5. Tarjetas como entidad explicable

Para un bucket de pago devolver:

```typescript
{
  debt,
  coveredFirm,
  coveredByCurrency,
  coverageValueInBucketCurrency,
  shortfall,
  excess,
  isCovered
}
```

La pantalla debe distinguir:

- deuda total;
- cobertura firme en la moneda de la tarjeta;
- cobertura mediante otra moneda;
- faltante;
- excedente.

Nunca presentar una reserva USD convertida a ARS como si fuera saldo ARS nativo.

---

## Plan de implementación TDD

### Task 1: Congelar invariantes del ledger

**Files:**
- Modify: `src/server/services/balances.test.ts`
- Modify: `src/server/services/movements.test.ts`
- Modify: `src/server/trpc/routers/overview.test.ts`

Agregar casos para:

- gasto normal financiado no modifica `toAssign`;
- gasto no financiado conserva un faltante identificable;
- reserva USD en bucket ARS descuenta USD, no ARS;
- conversión de reserva conserva el valor nominal de ambas patas;
- pago de tarjeta reduce deuda y cobertura al mismo tiempo.

Run:

```bash
npm test -- --run src/server/services/balances.test.ts src/server/services/movements.test.ts src/server/trpc/routers/overview.test.ts
```

### Task 2: Crear reconciliador puro

**Files:**
- Create: `src/server/services/reconciliation.ts`
- Create: `src/server/services/reconciliation.test.ts`

Implementar una función pura que reciba saldos reales, asignaciones y efectos por moneda y devuelva:

- `realBalance`;
- `assigned`;
- `effects`;
- `toAssign`;
- `unexplainedDifference`.

Usar `Decimal` exclusivamente. No usar `number` para cálculos.

### Task 3: Integrar reconciliación en overview

**Files:**
- Modify: `src/server/services/overview.ts`
- Modify: router/schema/type correspondiente del overview
- Modify: `src/server/trpc/routers/overview.test.ts`

Agregar el bloque `reconciliation` a la respuesta sin romper consumidores existentes. Verificar con el estado de prueba que la diferencia inexplicada sea cero.

### Task 4: Exponer desglose multi-moneda de buckets

**Files:**
- Modify: `src/server/services/bucket-queries.ts`
- Modify: `src/server/services/balances.ts`
- Modify: schemas/types de bucket
- Create or modify: tests de detalle de bucket

Separar:

- `firm` nominal;
- `reserves` por moneda;
- valor convertido para display;
- tipo de cambio utilizado.

Prohibido reemplazar el nominal por el valor convertido en la respuesta interna.

### Task 5: Convertir overspending en estado explícito

**Files:**
- Modify: `src/server/services/bucket-history.ts`
- Modify: servicio/query de detalle de bucket
- Modify: `src/server/trpc/routers/bucket*.test.ts`
- Modify: `src/components/bucket-detail.tsx`

Agregar `overspent` y `overspentAmount`. Mantener el flujo de cobertura existente, pero mostrar una acción directa y una confirmación clara del bucket de origen.

Caso de aceptación: Cleo con `-100000` muestra un faltante de `$100000` y no parece un saldo disponible normal.

### Task 6: Mejorar detalle de tarjeta

**Files:**
- Modify: `src/server/services/payment-bucket.ts`
- Modify: router/schema de payment bucket
- Modify: componentes de overview y bucket detail
- Modify: tests de `paymentWithdrawExcess`, `paymentCover` y conversiones

La respuesta debe distinguir deuda, firme, reservas extranjeras, cobertura total valuada, faltante y excedente. Mantener los límites actuales: no retirar más que el excedente ni cubrir más que el faltante.

### Task 7: Pantalla de reconciliación

**Files:**
- Create: `src/components/reconciliation-panel.tsx`
- Modify: componente de overview/dashboard
- Modify: tipos frontend

Mostrar por moneda:

```text
Dinero real
Asignado a buckets
Efectos/reservas
Para asignar
Diferencia inexplicada
```

Si la diferencia es distinta de cero, mostrar alerta y link al detalle, sin intentar corregir automáticamente.

### Task 8: Verificación integral

Run:

```bash
npm test
npm run lint
npm run build
```

Luego verificar contra el overview real, en modo lectura:

- Visa ARS informa deuda y cobertura por moneda.
- USD reserva de tarjeta aparece separada de USD libre.
- Cleo muestra overspending de `$100000`.
- ARS y USD tienen reconciliación sin diferencia inexplicada.
- Ningún gasto financiado cambia artificialmente `toAssign`.

---

## Riesgos y decisiones

- **No hacer un reset de DB:** el problema observado es principalmente de explicación y modelo visible; borrar datos no arregla la semántica.
- **No convertir todo a una moneda común:** eso ocultaría reservas reales y puede hacer parecer que hay ARS disponible cuando en realidad hay USD.
- **No bloquear gastos negativos en la primera versión:** registrar el gasto real es importante; se debe mejorar la cobertura y la alerta primero.
- **Compatibilidad:** conservar campos existentes y agregar desglose para permitir migración gradual del frontend.
- **Redondeo:** centralizar tolerancia monetaria en `src/lib/money` y usarla también para reconciliación.
- **Performance:** los reducers actuales consultan movimientos y reducen en TypeScript; mantener la primera versión pura y correcta. Optimizar con vistas/materialización solo después de medir.

## Criterio de éxito

Nacho debe poder abrir el overview y responder sin hacer cuentas externas:

1. Cuánto dinero real tiene por moneda.
2. Cuánto está asignado.
3. Cuánto está reservado para tarjetas.
4. Cuánto de una reserva está en otra moneda.
5. Cuánto puede gastar libremente.
6. Qué bucket está sobregirado y cuánto hay que cubrir.
7. Si el sistema cierra o existe una diferencia inexplicada.

