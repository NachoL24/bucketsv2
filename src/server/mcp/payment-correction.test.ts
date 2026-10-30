import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetDb } from "@/test/reset-db";
import { createApiKey } from "@/server/auth/api-keys";
import { POST } from "@/app/api/mcp/route";
import { createMovement } from "@/server/services/movements";
import { createCreditCard } from "@/server/services/credit-cards";
import { accountBalanceFor, bucketSlicesFor } from "@/server/services/bucket-queries";
import { PAYMENT_CORRECTION, PAYMENT_RECOVERY_FUNDING } from "@/server/services/payment-method-correction";
import { handleToolCall, toolDefinitions } from "./tools";

beforeEach(resetDb);

async function fixture(paid = "0") {
  const user = await db.user.create({ data: { email: `${randomUUID()}@test.invalid`, passwordHash: "test" } });
  const bank = await db.account.create({ data: { userId: user.id, name: "Test bank", type: "bank", currency: "ARS" } });
  const card = await createCreditCard(db, user.id, { name: "Test card", currency: "ARS" });
  const bucket = await db.bucket.create({ data: { userId: user.id, name: "Test category", currency: "ARS" } });
  await createMovement(db, user.id, { type: "income", accountToId: bank.id, amountTo: "1000" });
  const now = new Date();
  await db.bucketPeriod.create({ data: { bucketId: bucket.id, sourceCurrency: "ARS", allocated: "100",
    periodStart: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) } });
  const movement = await createMovement(db, user.id, { type: "expense", accountFromId: bank.id, amountFrom: "125.5",
    bucketId: bucket.id, bucketAmount: "75.25", sharedWith: "Test contact", description: "Test shared purchase" });
  const call = (name: string, input: Record<string, unknown>, scopes = ["buckets:read", "buckets:write"]) =>
    handleToolCall(db, user.id, name, input, scopes);
  if (paid !== "0") {
    const recovery = await db.recovery.findFirstOrThrow({ where: { movementId: movement.id } });
    await call("settle_recovery", { recoveryId: recovery.id, amount: paid, accountToId: bank.id, clientMutationId: randomUUID() });
  }
  const target = { movementId: movement.id, cardId: card.account.id };
  const preview = await call("preview_payment_correction", target, ["buckets:read"]);
  const input = { ...target, snapshot: preview.snapshot, reason: "Test payment correction", clientMutationId: randomUUID() };
  return { user, bank, card, bucket, movement, target, preview, input, call };
}

async function state(userId: string) {
  return {
    movements: await db.movement.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    recoveries: await db.recovery.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    ledger: await db.contactLedgerEntry.findMany({ where: { userId }, orderBy: { sequence: "asc" } }),
  };
}

describe("MCP audited payment correction", () => {
  it("advertises the complete review/apply contract without accepting a caller's user identity", () => {
    const options = toolDefinitions.find(t => t.name === "get_payment_correction_options")!;
    const preview = toolDefinitions.find(t => t.name === "preview_payment_correction")!;
    const apply = toolDefinitions.find(t => t.name === "correct_payment_method")!;
    expect(options.inputSchema.required).toEqual(["movementId"]);
    expect(preview.inputSchema.required).toEqual(["movementId", "cardId"]);
    expect(apply.inputSchema.required).toEqual(["movementId", "cardId", "snapshot", "reason", "clientMutationId"]);
    for (const tool of [options, preview, apply]) {
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(tool.inputSchema.properties).not.toHaveProperty("userId");
    }
  });

  it("lists only the owner's active matching-currency cards and leaves records unchanged during review", async () => {
    const f = await fixture();
    const other = await fixture();
    await createCreditCard(db, f.user.id, { name: "Test USD", currency: "USD" });
    const archived = await createCreditCard(db, f.user.id, { name: "Test archived", currency: "ARS" });
    await db.account.update({ where: { id: archived.account.id }, data: { archivedAt: new Date() } });
    const before = await state(f.user.id);
    const options = await f.call("get_payment_correction_options", { movementId: f.movement.id, userId: other.user.id }, ["buckets:read"]);
    expect(options.cards).toEqual([{ id: f.card.account.id, name: "Test card", currency: "ARS" }]);
    expect(await f.call("preview_payment_correction", f.target, ["buckets:read"])).toMatchObject({
      snapshot: f.preview.snapshot, total: "125.5", ownAmount: "75.25", cashAlreadyReceived: "0",
      bank: { before: "874.5", after: "1000" }, card: { before: "0", after: "125.5" },
      ownCoverage: "75.25", receiptCoverage: "0", remainingGap: "50.25",
    });
    expect(await state(f.user.id)).toEqual(before);
  });

  it.each(["0", "10", "50.25"])("preserves the shared expense, claim and actual receipts with %s already received", async paid => {
    const f = await fixture(paid);
    const before = await state(f.user.id);
    const category = await bucketSlicesFor(db, f.bucket.id);
    const result = await f.call("correct_payment_method", f.input, ["buckets:write"]);
    expect(result).toMatchObject({ movementId: f.movement.id, id: expect.any(String) });
    const after = await state(f.user.id);
    expect(after.recoveries).toEqual(before.recoveries);
    expect(after.ledger).toEqual(before.ledger);
    expect(after.movements.filter(m => m.type === "income")).toEqual(before.movements.filter(m => m.type === "income"));
    expect(after.movements.filter(m => ["expense", "credit_expense"].includes(m.type))).toHaveLength(1);
    expect(after.movements.find(m => m.id === f.movement.id)).toMatchObject({
      type: "credit_expense", accountFromId: null, accountToId: f.card.account.id,
      occurredAt: f.movement.occurredAt, description: f.movement.description, aRecuperar: f.movement.aRecuperar,
    });
    expect(await bucketSlicesFor(db, f.bucket.id)).toEqual(category);
    expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe(f.preview.bank.after);
    expect((await accountBalanceFor(db, f.card.account.id)).toString()).toBe("125.5");
    expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe(
      paid === "0" ? "75.25" : paid === "10" ? "85.25" : "125.5",
    );
    expect(after.movements.filter(m => m.source === PAYMENT_CORRECTION)).toHaveLength(1);
    expect(after.movements.filter(m => m.source === PAYMENT_RECOVERY_FUNDING)).toHaveLength(paid === "0" ? 0 : 1);
  });

  it("uses the authenticated owner for options, preview and apply and rejects another owner's card", async () => {
    const f = await fixture();
    const other = await fixture();
    const before = await state(f.user.id);
    for (const [name, input] of [
      ["get_payment_correction_options", { movementId: f.movement.id }],
      ["preview_payment_correction", f.target], ["correct_payment_method", f.input],
    ] as const) await expect(other.call(name, input)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(f.call("preview_payment_correction", { ...f.target, cardId: other.card.account.id }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(f.call("correct_payment_method", { ...f.input, cardId: other.card.account.id }))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(f.call("correct_payment_method", { ...f.input, userId: other.user.id })).rejects.toThrow();
    expect(await state(f.user.id)).toEqual(before);
  });

  it("rejects a stale preview without writes and accepts a newly reviewed snapshot", async () => {
    const f = await fixture();
    await createMovement(db, f.user.id, { type: "income", accountToId: f.bank.id, amountTo: "1" });
    const before = await state(f.user.id);
    await expect(f.call("correct_payment_method", f.input)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await state(f.user.id)).toEqual(before);
    const preview = await f.call("preview_payment_correction", f.target);
    expect(preview.snapshot).not.toBe(f.preview.snapshot);
    await f.call("correct_payment_method", { ...f.input, snapshot: preview.snapshot, clientMutationId: randomUUID() });
    expect((await accountBalanceFor(db, f.bank.id)).toString()).toBe("1001");
  });

  it("deduplicates concurrent retries and rejects reuse of a key for different arguments", async () => {
    const f = await fixture("50.25");
    const results = await Promise.all([f.call("correct_payment_method", f.input), f.call("correct_payment_method", f.input)]);
    expect(results[0]).toEqual(results[1]);
    const before = await state(f.user.id);
    expect(await f.call("correct_payment_method", f.input)).toEqual(results[0]);
    await expect(f.call("correct_payment_method", { ...f.input, reason: "Another reason" })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(f.call("correct_payment_method", { ...f.input, clientMutationId: randomUUID() })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await state(f.user.id)).toEqual(before);
    expect(before.movements.filter(m => m.source === PAYMENT_CORRECTION)).toHaveLength(1);
    expect(before.movements.filter(m => m.source === PAYMENT_RECOVERY_FUNDING)).toHaveLength(1);
  });

  it("serializes competing correction keys so only one changes the expense", async () => {
    const f = await fixture();
    const results = await Promise.allSettled([
      f.call("correct_payment_method", f.input),
      f.call("correct_payment_method", { ...f.input, clientMutationId: randomUUID() }),
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.movement.count({ where: { userId: f.user.id, source: PAYMENT_CORRECTION } })).toBe(1);
    expect((await accountBalanceFor(db, f.card.account.id)).toString()).toBe("125.5");
  });

  it("validates UUIDs, snapshot, reason and idempotency fields before writing", async () => {
    const f = await fixture();
    const before = await state(f.user.id);
    for (const override of [
      { movementId: "invalid" }, { cardId: "invalid" }, { snapshot: "" }, { reason: "   " },
      { reason: "x".repeat(501) }, { clientMutationId: undefined }, { clientMutationId: "invalid" },
    ]) await expect(f.call("correct_payment_method", { ...f.input, ...override })).rejects.toThrow();
    await expect(f.call("get_payment_correction_options", { movementId: "invalid" })).rejects.toThrow();
    await expect(f.call("preview_payment_correction", { ...f.target, cardId: "invalid" })).rejects.toThrow();
    expect(await state(f.user.id)).toEqual(before);
  });

  it("rolls back the expense and audit when funding fails, allowing a safe identical retry", async () => {
    const f = await fixture("50.25");
    const before = await state(f.user.id);
    // Failure injection exists only inside the isolated integration test database.
    await db.$executeRawUnsafe(`CREATE FUNCTION test_mcp_correction_failure() RETURNS trigger AS $$
      BEGIN IF NEW.source = 'payment_method_recovery' THEN RAISE EXCEPTION 'synthetic funding failure'; END IF; RETURN NEW; END;
      $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe('CREATE TRIGGER test_mcp_correction_failure BEFORE INSERT ON movements FOR EACH ROW EXECUTE FUNCTION test_mcp_correction_failure()');
    try {
      await expect(f.call("correct_payment_method", f.input)).rejects.toThrow("synthetic funding failure");
      expect(await state(f.user.id)).toEqual(before);
      expect((await bucketSlicesFor(db, f.card.paymentBucket.id)).firm.toString()).toBe("0");
    } finally {
      await db.$executeRawUnsafe('DROP TRIGGER test_mcp_correction_failure ON movements');
      await db.$executeRawUnsafe('DROP FUNCTION test_mcp_correction_failure()');
    }
    const result = await f.call("correct_payment_method", f.input);
    expect(await f.call("correct_payment_method", f.input)).toEqual(result);
    expect(await db.movement.count({ where: { userId: f.user.id, source: PAYMENT_CORRECTION } })).toBe(1);
  });

  it("serializes options, preview, apply and validation errors through the real JSON-RPC handler", async () => {
    const f = await fixture();
    const { rawKey } = await createApiKey(db, f.user.id, "Synthetic local integration key");
    const request = async (method: string, params?: unknown) => {
      const response = await POST(new Request("http://localhost/api/mcp", { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${rawKey}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }));
      expect(response.status).toBe(200);
      return (await response.json()).result;
    };
    const invoke = (name: string, args: Record<string, unknown>) => request("tools/call", { name, arguments: args });
    const listed = await request("tools/list");
    expect(listed.tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining([
      "get_payment_correction_options", "preview_payment_correction", "correct_payment_method",
    ]));
    const options = await invoke("get_payment_correction_options", { movementId: f.movement.id });
    expect(JSON.parse(options.content[0].text).cards[0].id).toBe(f.card.account.id);
    const preview = await invoke("preview_payment_correction", f.target);
    expect(JSON.parse(preview.content[0].text)).toMatchObject({ snapshot: f.preview.snapshot, total: "125.5" });
    const error = await invoke("correct_payment_method", { ...f.input, snapshot: "invalid" });
    expect(error.isError).toBe(true);
    expect(await db.movement.count({ where: { userId: f.user.id, source: PAYMENT_CORRECTION } })).toBe(0);
    const applied = await invoke("correct_payment_method", f.input);
    expect(applied.isError).not.toBe(true);
    expect(JSON.parse(applied.content[0].text)).toMatchObject({ movementId: f.movement.id });
    expect(await invoke("correct_payment_method", f.input)).toEqual(applied);
  });
});
