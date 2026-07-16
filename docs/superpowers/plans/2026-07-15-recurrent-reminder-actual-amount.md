# Monto real al confirmar un recordatorio recurrente Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Permitir confirmar un recordatorio recurrente con un importe real distinto al estimado, sin cambiar la regla ni el snapshot.

**Architecture:** El router acepta un importe opcional validado y lo pasa al servicio de confirmación. El servicio conserva su transacción y reclamo atómico, pero usa ese importe para crear el movimiento. La pantalla abre un diálogo con un único campo de monto, precargado con el esperado.

**Tech Stack:** Next.js 15, React, tRPC, Zod, Prisma, Vitest, componentes UI existentes.

## Global Constraints

- No agregar dependencias ni migraciones.
- Mantener `Reminder.amountExpected` y `RecurrentRule.amountExpected` inmutables durante la confirmación.
- Reutilizar `positiveMoneyString` para validar el límite de entrada.
- Preservar la semántica existente de confirmación exactamente una vez.

---

## File Structure

- `src/server/services/recurrent-rules.ts` — recibe el importe real y lo usa al crear el movimiento.
- `src/server/trpc/routers/recurrent-rule.ts` — expone el campo `amount` validado en `confirmReminder`.
- `src/server/trpc/routers/recurrent-rule.test.ts` — prueba importe ajustado, snapshot inmutable y validación.
- `src/app/(dashboard)/recurrentes/page.tsx` — diálogo de confirmación con el campo de monto.

### Task 1: Confirmar con importe real en backend

**Files:**
- Modify: `src/server/services/recurrent-rules.ts:43-61`
- Modify: `src/server/trpc/routers/recurrent-rule.ts:42`
- Modify: `src/server/trpc/routers/recurrent-rule.test.ts:24-46`

**Interfaces:**
- Consumes: `positiveMoneyString` y el `Reminder.amountExpected` existente.
- Produces: `confirmReminder(db, userId, reminderId, amount?: string)`; `recurrentRule.confirmReminder({ id, amount? })`.

- [ ] **Step 1: Escribir el test que falla para un importe ajustado**

En `src/server/trpc/routers/recurrent-rule.test.ts`, cambiar la primera confirmación exitosa del test de concurrencia por:

```ts
const results = await Promise.allSettled([
  api.recurrentRule.confirmReminder({ id, amount: "125.50" }),
  api.recurrentRule.confirmReminder({ id, amount: "125.50" }),
]);
```

Después de leer el movimiento, agregar:

```ts
expect((await accountBalanceFor(db, accountId)).toString()).toBe("-125.5");
expect((await bucketAvailableFor(db, bucketId)).toString()).toBe("-25.5");
expect((await db.reminder.findUniqueOrThrow({ where: { id } })).amountExpected.toString()).toBe("100");
expect((await db.recurrentRule.findUniqueOrThrow({ where: { id: recurrent.id } })).amountExpected.toString()).toBe("100");
```

Agregar un test de validación:

```ts
it("rejects an invalid actual amount", async () => {
  const reminder = await db.reminder.create({ data: { userId, recurrentRuleId: (await db.recurrentRule.create({ data: { ...rule(), userId, nextRunAt: new Date() } })).id, scheduledFor: new Date("2026-07-01"), accountId, bucketId, amountExpected: "100", currency: "ARS", description: "Alquiler" } });
  await expect((await caller(userId)).recurrentRule.confirmReminder({ id: reminder.id, amount: "0" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
});
```

- [ ] **Step 2: Ejecutar el test para comprobar que falla**

Run:

```bash
DATABASE_URL='postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public' DATABASE_DIRECT_URL='postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public' npx vitest run src/server/trpc/routers/recurrent-rule.test.ts
```

Expected: FAIL porque `confirmReminder` no acepta `amount` y/o el movimiento sigue usando `amountExpected`.

- [ ] **Step 3: Implementar el contrato mínimo**

En `src/server/services/recurrent-rules.ts`, cambiar la firma y las dos referencias al monto del movimiento:

```ts
export async function confirmReminder(db: PrismaClient, userId: string, reminderId: string, amount?: string) {
  // ...transacción y reclamo existente...
  const actualAmount = amount ?? reminder.amountExpected.toString();
  // usar actualAmount como amountTo o amountFrom
}
```

En `src/server/trpc/routers/recurrent-rule.ts`, reemplazar la mutación por:

```ts
confirmReminder: protectedProcedure
  .input(z.object({ id: z.string().uuid(), amount: positiveMoneyString.optional() }))
  .mutation(({ ctx, input }) => confirmReminder(ctx.db, ctx.session.user.id, input.id, input.amount)),
```

- [ ] **Step 4: Ejecutar el test para comprobar que pasa**

Run el mismo comando del paso 2.

Expected: PASS; la regla y el reminder siguen en `100`, el movimiento usa `125.50`.

- [ ] **Step 5: Commit**

```bash
git add src/server/services/recurrent-rules.ts src/server/trpc/routers/recurrent-rule.ts src/server/trpc/routers/recurrent-rule.test.ts
git commit -m "feat(recurrence): allow actual reminder amount"
```

### Task 2: Diálogo de importe al confirmar

**Files:**
- Modify: `src/app/(dashboard)/recurrentes/page.tsx:3-112`

**Interfaces:**
- Consumes: `recurrentRule.confirmReminder({ id, amount })` de Task 1 y los componentes `Dialog`, `Input`, `Label`, `Button` existentes.
- Produces: La acción **Confirmar** abre un diálogo y confirma el importe ingresado.

- [ ] **Step 1: Incorporar estado e imports del diálogo**

Agregar:

```ts
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
```

Y junto al estado actual:

```ts
const [confirmingReminder, setConfirmingReminder] = useState<NonNullable<typeof reminders.data>[number] | null>(null);
const [actualAmount, setActualAmount] = useState("");
```

- [ ] **Step 2: Reemplazar el botón directo por apertura del diálogo**

En cada recordatorio pendiente, reemplazar el `onClick` de **Confirmar** por:

```tsx
onClick={() => {
  setConfirmingReminder(reminder);
  setActualAmount(reminder.amountExpected.toString());
}}
```

Agregar al final del `return`, dentro del contenedor principal:

```tsx
<Dialog open={Boolean(confirmingReminder)} onOpenChange={(open) => !open && setConfirmingReminder(null)}>
  <DialogContent>
    <form onSubmit={(event) => {
      event.preventDefault();
      if (confirmingReminder) confirm.mutate({ id: confirmingReminder.id, amount: actualAmount });
    }}>
      <DialogHeader>
        <DialogTitle>Confirmar gasto</DialogTitle>
        <DialogDescription>Podés ajustar el importe de este mes. La regla no se modifica.</DialogDescription>
      </DialogHeader>
      <div className="py-4">
        <Label htmlFor="actual-amount">Monto</Label>
        <Input id="actual-amount" required inputMode="decimal" value={actualAmount} onChange={(event) => setActualAmount(event.target.value)} />
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => setConfirmingReminder(null)}>Cancelar</Button>
        <Button type="submit" disabled={confirm.isPending}>{confirm.isPending ? "Confirmando..." : "Confirmar"}</Button>
      </DialogFooter>
    </form>
  </DialogContent>
</Dialog>
```

- [ ] **Step 3: Cerrar el diálogo únicamente tras éxito**

En el `onSuccess` de la mutación `confirm`, agregar antes del toast:

```ts
setConfirmingReminder(null);
setActualAmount("");
```

El `onError` existente conserva el diálogo abierto y muestra el error de Zod/tRPC.

- [ ] **Step 4: Ejecutar checks**

Run:

```bash
npm run typecheck
npm run lint
DATABASE_URL='postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public' DATABASE_DIRECT_URL='postgresql://buckets:buckets@localhost:5432/buckets_test?schema=public' npx vitest run src/server/trpc/routers/recurrent-rule.test.ts
```

Expected: los tres comandos terminan con exit code 0.

- [ ] **Step 5: Verificación manual**

1. En `/recurrentes`, crear una regla para hoy y materializar un pendiente.
2. Abrir **Confirmar**, cambiar el monto y confirmar.
3. Verificar en Movimientos que usa el monto ajustado.
4. Verificar que la regla sigue mostrando el monto estimado original.

- [ ] **Step 6: Commit**

```bash
git add 'src/app/(dashboard)/recurrentes/page.tsx'
git commit -m "feat(recurrence): adjust amount on confirmation"
```

## Self-review

- Cobertura: el plan cubre el diálogo, la validación positiva, el movimiento con importe real y la inmutabilidad de regla/snapshot.
- Sin placeholders: cada cambio, test y comando tiene ruta y contenido concreto.
- Tipos: el `amount?: string` del router coincide con servicio; la UI siempre envía `actualAmount` como string.
