# Páginas de detalle: cuenta y bucket

**Fecha:** 2026-07-08  
**Estado:** aprobado

## Objetivo

Permitir al usuario ver, dentro de cada cuenta y de cada bucket, los movimientos que impactaron en esa entidad para analizar en detalle. Hoy el dashboard muestra filas estáticas sin navegación posible.

## Arquitectura

Patrón idéntico al existente `DashboardHome` / `DashboardOverview`: RSC shell (maneja auth) + componente `"use client"` con tRPC.

**Rutas nuevas** bajo `src/app/(dashboard)/`:
- `/accounts/[id]` → detalle de cuenta
- `/buckets/[id]` → detalle de bucket

## Navegación

- Los `div` de cuentas y buckets en `DashboardOverview` se reemplazan por `<Link href="/accounts/[id]">` / `<Link href="/buckets/[id]">`, misma apariencia visual.
- Cada página de detalle incluye un link "← Resumen" que vuelve a `/`.

## Backend

### `account.detail(id)` — nuevo procedimiento en `account.ts`

Carga en paralelo:
1. `account.findFirst({ where: { id, userId } })` — info de la cuenta
2. `accountBalanceFor(db, id)` — saldo actual (función existente)
3. `movement.findMany` con `OR: [{ accountFromId: id }, { accountToId: id }]`, `orderBy: { occurredAt: 'desc' }`, e `include` de contrapartes (`accountFrom.name`, `accountTo.name`, `bucket.name`)

Retorno:
```ts
{
  id, name, type, currency,
  balance: string,          // saldo actual
  movements: Array<{
    id, occurredAt, type, description,
    amount: string,         // positivo si entró, negativo si salió (desde la perspectiva de la cuenta)
    currency: Currency,
    counterpartAccount: string | null,  // nombre de la otra cuenta (transfer/exchange/credit_payment)
    counterpartBucket: string | null,   // nombre del bucket (expense/credit_expense)
  }>
}
```

### `bucket.detail(id)` — extensión del procedimiento existente

No hay query extra: los `movements` ya se cargan en memoria para los cálculos de slices/historial. Se amplía el `select` existente con `id`, `description`, `accountFrom: { select: { name } }`, `accountTo: { select: { name } }`, `bucketFrom: { select: { name } }`, `bucketTo: { select: { name } }`.

Se agrega al objeto retornado:
```ts
movements: Array<{
  id, occurredAt, type, description,
  firmDelta: string | null,       // impacto firme con signo desde la perspectiva del bucket consultado
  reserveDelta: string | null,    // reserveDelta (ya negativo si consumido)
  reserveCurrency: Currency | null,
  counterpartAccount: string | null,
  counterpartBucket: string | null,
}>
```

**Lógica de signo para `firmDelta`:**
- `expense` / `credit_expense`: `bucketDelta` ya es negativo (firm consumido por `planToSliceFields`). Usar tal cual.
- `bucket_transfer`: `bucketDelta` se almacena como positivo; la dirección está en `bucketFromId`/`bucketToId`. El backend aplica: si `bucketToId === bucket.id` → `+bucketDelta`; si `bucketFromId === bucket.id` → `-bucketDelta`.
- Resto de tipos sin `bucketDelta`: `firmDelta = null`.

## Frontend

### Cambios en `DashboardOverview`

Los contenedores de cada cuenta y bucket pasan de `div` a `<Link>`:
```tsx
// antes
<div className="flex items-center justify-between rounded-lg border px-4 py-3">

// después
<Link href={`/accounts/${a.id}`} className="flex items-center justify-between rounded-lg border px-4 py-3 hover:bg-muted/50 transition-colors">
```

### Página `/accounts/[id]`

**RSC shell** (`page.tsx`): verifica auth, renderiza el componente client con el `id` de params.

**Componente client** (`account-detail.tsx`):
- Llama a `api.account.detail.useQuery({ id })`
- **Header:** nombre + badge de tipo + moneda
- **Card de resumen:** saldo actual
- **Lista de movimientos** (desc por fecha):
  - Columnas: fecha · tipo (etiqueta español) · contraparte · monto con signo
  - Monto: verde `+` si positivo, rojo `−` si negativo
  - Estado vacío: "No hay movimientos todavía."
- Link "← Resumen" a `/`

### Página `/buckets/[id]`

**RSC shell** (`page.tsx`): verifica auth, renderiza el componente client.

**Componente client** (`bucket-detail.tsx`):
- Llama a `api.bucket.detail.useQuery({ id })`
- **Header:** nombre + moneda
- **Cards de resumen:** disponible · firme · reservas por moneda (si las hay) · deuda (si es bucket de pago)
- **Lista de movimientos** (desc por fecha):
  - Columnas: fecha · tipo · contraparte (cuenta o bucket) · impacto firmado
  - Estado vacío: "No hay movimientos todavía."
- Link "← Resumen" a `/`

## Tipos en español

| Tipo DB | Etiqueta |
|---|---|
| `income` | Ingreso |
| `expense` | Gasto |
| `transfer` | Transferencia |
| `exchange` | Cambio |
| `bucket_transfer` | Transferencia de sobre |
| `credit_expense` | Gasto con tarjeta |
| `credit_payment` | Pago de tarjeta |
| `adjustment` | Ajuste |

## Archivos a crear / modificar

| Acción | Archivo |
|---|---|
| Modificar | `src/server/trpc/routers/account.ts` |
| Modificar | `src/server/trpc/routers/bucket.ts` |
| Modificar | `src/components/dashboard-overview.tsx` |
| Crear | `src/app/(dashboard)/accounts/[id]/page.tsx` |
| Crear | `src/components/account-detail.tsx` |
| Crear | `src/app/(dashboard)/buckets/[id]/page.tsx` |
| Crear | `src/components/bucket-detail.tsx` |

## Fuera de scope

- Paginación o filtros de movimientos (V1: se muestran todos)
- Edición de movimientos desde el detalle
- Detalle de cuentas archivadas
