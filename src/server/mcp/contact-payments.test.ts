import Decimal from "decimal.js";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { handleToolCall, toolDefinitions } from "./tools";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const userId = id(1);
const input = { contactId: id(2), accountId: id(3), currency: "ARS", amount: "33.25",
  occurredAt: "2025-08-11", clientMutationId: id(4), reason: "Pago compartido", netMutual: true };

function fixture() {
  const createdAt = new Date("2025-08-10T22:00:00Z");
  const rows = [
    { id: id(5), currency: "ARS", kind: "expense_credit", createdAt, amount: new Decimal("52.75") },
    { id: id(6), currency: "ARS", kind: "expense_debt", createdAt, amount: new Decimal("-86") },
    { id: id(7), currency: "USD", kind: "expense_credit", createdAt, amount: new Decimal("20") },
  ];
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ timezone: "America/Argentina/Buenos_Aires" }) },
    contact: { findFirst: vi.fn().mockResolvedValue({ id: input.contactId, name: "Contacto", ledgerEntries: rows }) },
    account: { findFirst: vi.fn().mockResolvedValue({ id: input.accountId, name: "Banco" }) },
    recovery: { findMany: vi.fn().mockResolvedValue([]) },
    contactSettlement: {
      findUnique: vi.fn().mockResolvedValue(null), create: vi.fn(),
      findFirstOrThrow: vi.fn().mockResolvedValue({ id: id(8), amount: new Decimal(input.amount),
        currency: input.currency, accountId: input.accountId, detail: { occurredAt: "2025-08-11T15:00:00.000Z" }, reversedAt: null }),
    },
  };
  const db = { ...tx, $transaction: vi.fn((run: (client: typeof tx) => unknown) => run(tx)) } as unknown as PrismaClient;
  return { db, tx, rows };
}
describe("MCP outgoing contact payments", () => {
  it("keeps contact lookup available through the dispatcher", async () => {
    const contacts = [{ id: input.contactId, name: "Example contact" }];
    const findMany = vi.fn().mockResolvedValue(contacts);
    const db = { contact: { findMany } } as unknown as PrismaClient;

    await expect(handleToolCall(db, userId, "find_receipt_contact", {
      name: "Example",
    }, ["buckets:read"])).resolves.toEqual({ contacts, truncated: false });
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId, archivedAt: null, name: { contains: "Example", mode: "insensitive" } },
    }));
  });
  it("registers both tools and keeps preview read-only", async () => {
    const { db, tx } = fixture();
    expect(toolDefinitions.map((tool) => tool.name)).toEqual(expect.arrayContaining(["preview_contact_payment", "confirm_contact_payment"]));
    const result = await handleToolCall(db, userId, "preview_contact_payment", input, ["buckets:read"]);
    expect(result).toMatchObject({ payment: input, occurredAt: "2025-08-11T15:00:00.000Z", payableBefore: "86",
      receivableBefore: "52.75", reciprocalOffset: "52.75", payableAfter: "0", receivableAfter: "0" });
    expect(tx.contactSettlement.create).not.toHaveBeenCalled();
    await expect(handleToolCall(db, userId, "confirm_contact_payment", {
      payment: input, previewToken: result.previewToken,
    }, ["buckets:read"])).rejects.toThrow("buckets:write");
  });
  it("orders offsets by the linked payment date, not when they were entered", async () => {
    const { db, tx, rows } = fixture();
    const offset = {
      id: id(9), currency: "ARS", kind: "offset_debt", amount: new Decimal("20"),
      createdAt: new Date("2025-08-20T15:00:00Z"),
      settlement: { direction: "pay", detail: { occurredAt: "2025-08-11T15:00:00Z" } },
    };
    const result = { id: input.contactId, name: "Contacto", ledgerEntries: [...rows, offset] };
    tx.contact.findFirst.mockResolvedValueOnce(result);
    const second = { ...input, netMutual: false, amount: "66", occurredAt: "2025-08-12" };
    await expect(handleToolCall(db, userId, "preview_contact_payment", second))
      .resolves.toMatchObject({ payableBefore: "66", payableAfter: "0" });

    tx.contact.findFirst.mockResolvedValueOnce(result);
    await expect(handleToolCall(db, userId, "preview_contact_payment", { ...second, occurredAt: "2025-08-10" }))
      .rejects.toMatchObject({ code: "CONFLICT" });

    tx.contact.findFirst.mockResolvedValueOnce({
      ...result, ledgerEntries: [...rows, { ...offset, settlement: { direction: "pay", detail: {} } }],
    });
    await expect(handleToolCall(db, userId, "preview_contact_payment", second))
      .rejects.toMatchObject({ code: "CONFLICT" });
  });
  it("can keep the receivable untouched and accepts a zoned time", async () => {
    const { db, tx } = fixture();
    const result = await handleToolCall(db, userId, "preview_contact_payment", {
      ...input, amount: "86", netMutual: false, occurredAt: "2025-08-11T10:12:00-03:00",
    });
    expect(result).toMatchObject({ occurredAt: "2025-08-11T13:12:00.000Z", reciprocalOffset: "0",
      payableAfter: "0", receivableAfter: "52.75" });
    expect(tx.recovery.findMany).not.toHaveBeenCalled();
  });
  it.each(["2025-02-30", "2025-08-11T10:12:00", "2999-12-31"])("rejects invalid or future date %s", async (occurredAt) => {
    const { db, tx } = fixture();
    await expect(handleToolCall(db, userId, "preview_contact_payment", { ...input, occurredAt })).rejects.toThrow();
    expect(tx.contactSettlement.create).not.toHaveBeenCalled();
  });
  it("rejects overpayments, inaccessible accounts and stale confirmations", async () => {
    const { db, tx, rows } = fixture();
    await expect(handleToolCall(db, userId, "preview_contact_payment", { ...input, amount: "33.26" })).rejects.toThrow();
    tx.account.findFirst.mockResolvedValueOnce(null);
    await expect(handleToolCall(db, userId, "preview_contact_payment", input)).rejects.toThrow();
    const result = await handleToolCall(db, userId, "preview_contact_payment", input);
    rows[1].id = id(9); // Same balance, different item.
    await expect(handleToolCall(db, userId, "confirm_contact_payment", {
      payment: input, previewToken: result.previewToken,
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.contactSettlement.create).not.toHaveBeenCalled();
  });
  it("returns an identical retry and refuses changed payloads with the same key", async () => {
    const { db, tx } = fixture();
    tx.contactSettlement.findUnique.mockResolvedValue({ id: id(8), request: { ...input, direction: "pay" } });
    const confirmation = { payment: input, previewToken: "a".repeat(64) };
    expect(await handleToolCall(db, userId, "confirm_contact_payment", confirmation)).toMatchObject({ id: id(8),
      occurredAt: "2025-08-11T15:00:00.000Z" });
    await expect(handleToolCall(db, userId, "confirm_contact_payment", {
      ...confirmation, payment: { ...input, occurredAt: "2025-08-12" },
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(tx.contactSettlement.create).not.toHaveBeenCalled();
  });
});
