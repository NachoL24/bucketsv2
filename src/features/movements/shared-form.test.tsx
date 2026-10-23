// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SharedMovementForm } from "./shared-form";
import type { MovementOptions } from "./command";

const options: MovementOptions = {
  accounts: [
    { id: "bank", name: "Banco", type: "bank", currency: "ARS" },
    { id: "card", name: "Visa", type: "credit_card", currency: "ARS" },
    { id: "usd", name: "Dólares", type: "bank", currency: "USD" },
  ],
  buckets: [
    { id: "food", name: "Comida", currency: "ARS", firm: "500", isPaymentBucket: false },
    { id: "food-usd", name: "Comida", currency: "USD", firm: "15", isPaymentBucket: false },
    { id: "payment", name: "Pago Visa", currency: "ARS", firm: "0", isPaymentBucket: true },
  ],
  contacts: [{ id: "ana", name: "Ana" }],
  fxRateUsdArs: "1300",
};
const transport = {
  create: vi.fn().mockResolvedValue("saved"),
  previewRules: vi.fn().mockResolvedValue({ explanation: "Sin regla coincidente.", chosen: null, summary: null }),
};
const props = {
  options,
  optionsStatus: "ready" as const,
  onRefresh: vi.fn(),
  transport,
  createClientMutationId: () => "00000000-0000-4000-8000-000000000099",
};

function reviewAndConfirm() {
  fireEvent.click(screen.getByRole("button", { name: /revisar movimiento/i }));
  fireEvent.click(screen.getByRole("button", { name: /confirmar y registrar/i }));
}

describe("SharedMovementForm", () => {
  beforeEach(() => {
    transport.create.mockReset().mockResolvedValue("saved");
    transport.previewRules.mockReset().mockResolvedValue({ explanation: "Sin regla coincidente.", chosen: null, summary: null });
    props.onRefresh.mockClear();
  });
  it("shows real loading, retryable error, and missing-account states", () => {
    const view = render(<SharedMovementForm {...props} options={null} optionsStatus="loading" />);
    expect(screen.getByText(/cargando las opciones/i)).toBeTruthy();
    view.rerender(<SharedMovementForm {...props} options={null} optionsStatus="error" />);
    fireEvent.click(screen.getByRole("button", { name: /actualizar opciones/i }));
    expect(props.onRefresh).toHaveBeenCalled();
    view.rerender(<SharedMovementForm {...props} options={{ ...options, accounts: [] }} />);
    expect(screen.getByText(/creá al menos una cuenta/i)).toBeTruthy();
  });

  it("offers five labeled movement type pills after the amount-first field", () => {
    render(<SharedMovementForm {...props} />);
    const amount = screen.getByLabelText(/monto/i);
    const type = screen.getByRole("group", { name: /tipo de movimiento/i });
    expect(type.querySelectorAll("button")).toHaveLength(5);
    expect(screen.getByRole("button", { name: /gasto/i }).getAttribute("aria-pressed")).toBe("true");
    expect(amount.compareDocumentPosition(type) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("reviews a canonical command before transport and returns to the intact draft", async () => {
    render(<SharedMovementForm {...props} />);
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12.50" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), { target: { value: "bank" } });
    fireEvent.change(screen.getByRole("combobox", { name: /categoría/i }), { target: { value: "food" } });
    fireEvent.click(screen.getByRole("button", { name: /revisar movimiento/i }));
    expect(screen.getByRole("region", { name: /revisar movimiento/i })).toBeTruthy();
    expect(screen.getByText(/12,50/)).toBeTruthy();
    expect(transport.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /volver a editar/i }));
    expect((screen.getByLabelText(/monto/i) as HTMLInputElement).value).toBe("12.50");
    expect((screen.getByRole("combobox", { name: "Cuenta" }) as HTMLSelectElement).value).toBe("bank");
    reviewAndConfirm();
    await waitFor(() => expect(transport.create).toHaveBeenCalledWith(expect.objectContaining({ type: "expense", amountFrom: "12.50" })));
  });

  it("keeps the five canonical types selectable with exactly one active pill", () => {
    render(<SharedMovementForm {...props} />);
    const type = screen.getByRole("group", { name: /tipo de movimiento/i });
    fireEvent.click(screen.getByRole("button", { name: /transferencia.*cambio/i }));
    expect(type.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(1);
    expect(type.querySelectorAll("button")).toHaveLength(5);
  });

  it("puts date and description in the secondary details disclosure", () => {
    render(<SharedMovementForm {...props} />);
    const details = screen.getByText(/más detalles/i).closest("details");
    expect(details).toBeTruthy();
    expect(details?.open).toBe(false);
  });

  it("exposes five modes through one chooser and includes currency in real account choices", () => {
    render(<SharedMovementForm {...props} />);
    expect(screen.getByRole("group", { name: /tipo de movimiento/i }).querySelectorAll("button")).toHaveLength(5);
    fireEvent.click(screen.getByRole("button", { name: /gasto/i }));
    expect(screen.getByRole("option", { name: "Banco (ARS)" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Dólares (USD)" })).toBeTruthy();
  });

  it("submits a canonical contact-paid command without a real account and preserves the exact mutation UUID", async () => {
    render(<SharedMovementForm {...props} origin="mobile" />);
    fireEvent.click(screen.getByRole("button", { name: /pagó un contacto/i }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12.34567" } });
    fireEvent.change(screen.getByLabelText(/pagó/i), { target: { value: "ana" } });
    fireEvent.change(screen.getByLabelText(/categoría/i), { target: { value: "food" } });
    fireEvent.change(screen.getByLabelText(/mi parte/i), { target: { value: "10.25" } });
    reviewAndConfirm();
    await waitFor(() => expect(transport.create).toHaveBeenCalledWith(expect.objectContaining({
      type: "contact_expense",
      origin: "mobile",
      contactId: "ana",
      bucketId: "food",
      amount: "12.34567",
      bucketAmount: "10.25",
      clientMutationId: "00000000-0000-4000-8000-000000000099",
    })));
  });

  it.each([
    {
      label: "income",
      typeName: /ingreso/i,
      fields: () => fireEvent.change(screen.getByRole("combobox", { name: /cuenta destino/i }), { target: { value: "bank" } }),
      expected: { type: "income", accountToId: "bank", amountTo: "23.40" },
    },
    {
      label: "cross-currency transfer",
      typeName: /transferencia.*cambio/i,
      fields: () => {
        fireEvent.change(screen.getByRole("combobox", { name: /cuenta origen/i }), { target: { value: "bank" } });
        fireEvent.change(screen.getByRole("combobox", { name: /cuenta destino/i }), { target: { value: "usd" } });
      },
      expected: { type: "exchange", accountFromId: "bank", accountToId: "usd", amountFrom: "23.40" },
    },
    {
      label: "credit payment",
      typeName: /pago de tarjeta/i,
      fields: () => {
        fireEvent.change(screen.getByRole("combobox", { name: /pagás desde/i }), { target: { value: "bank" } });
        fireEvent.change(screen.getByRole("combobox", { name: /tarjeta/i }), { target: { value: "card" } });
      },
      expected: { type: "credit_payment", accountFromId: "bank", accountToId: "card", amount: "23.40" },
    },
  ])("reviews and confirms canonical $label without changing its command", async ({ typeName, fields, expected }) => {
    render(<SharedMovementForm {...props} />);
    fireEvent.click(screen.getByRole("button", { name: typeName }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "23.40" } });
    fields();
    fireEvent.click(screen.getByRole("button", { name: /revisar movimiento/i }));
    expect(transport.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /confirmar y registrar/i }));
    await waitFor(() => expect(transport.create).toHaveBeenCalledWith(expect.objectContaining(expected)));
  });

  it("reuses a command UUID when retrying unchanged form data after an uncertain transport failure", async () => {
    const createId = vi.fn(() => "00000000-0000-4000-8000-000000000099");
    transport.create.mockRejectedValueOnce(new Error("Network unavailable"));
    render(<SharedMovementForm {...props} createClientMutationId={createId} />);
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), { target: { value: "bank" } });
    fireEvent.change(screen.getByRole("combobox", { name: /categoría/i }), { target: { value: "food" } });
    reviewAndConfirm();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Network unavailable"));
    fireEvent.click(screen.getByRole("button", { name: /confirmar y registrar/i }));
    await waitFor(() => expect(transport.create).toHaveBeenCalledTimes(2));
    expect(transport.create.mock.calls[0]?.[0].clientMutationId).toBe(transport.create.mock.calls[1]?.[0].clientMutationId);
    expect(createId).toHaveBeenCalledTimes(1);
  });

  it("shows a queued movement as pending after explicit confirmation", async () => {
    transport.create.mockResolvedValueOnce("queued");
    const createId = vi.fn(() => "00000000-0000-4000-8000-000000000099");
    const view = render(<SharedMovementForm {...props} createClientMutationId={createId} />);
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "8" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), { target: { value: "bank" } });
    reviewAndConfirm();
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/guardado localmente.*sincroniza/i));
    expect(screen.getByRole("button", { name: /guardado pendiente/i }).hasAttribute("disabled")).toBe(true);
    expect(transport.create).toHaveBeenCalledTimes(1);
    const queuedId = transport.create.mock.calls[0]?.[0].clientMutationId;
    fireEvent.click(screen.getByRole("button", { name: /volver a editar/i }));
    expect((screen.getByLabelText(/monto/i) as HTMLInputElement).value).toBe("8");
    reviewAndConfirm();
    await waitFor(() => expect(transport.create).toHaveBeenCalledTimes(2));
    expect(transport.create.mock.calls[1]?.[0].clientMutationId).toBe(queuedId);
    expect(createId).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it("distinguishes a contact-paid liability from a shared-expense receivable in review", () => {
    const view = render(<SharedMovementForm {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /pagó un contacto/i }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12" } });
    fireEvent.change(screen.getByLabelText(/pagó/i), { target: { value: "ana" } });
    fireEvent.change(screen.getByLabelText(/categoría/i), { target: { value: "food" } });
    fireEvent.change(screen.getByLabelText(/mi parte/i), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: /revisar movimiento/i }));
    expect(screen.getByRole("region", { name: /revisar movimiento/i }).textContent).toMatch(/deuda pendiente con el contacto/i);
    expect(screen.getByRole("region", { name: /revisar movimiento/i }).textContent).not.toMatch(/pendiente de recuperar/i);

    view.unmount();
    render(<SharedMovementForm {...props} />);
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), { target: { value: "bank" } });
    fireEvent.click(screen.getByLabelText(/es un gasto compartido/i));
    fireEvent.change(screen.getByLabelText("Categoría"), { target: { value: "food" } });
    fireEvent.change(screen.getByLabelText("A recuperar de (opcional)"), { target: { value: "Ana" } });
    fireEvent.change(screen.getByLabelText(/mi parte/i), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: /revisar movimiento/i }));
    expect(screen.getByRole("region", { name: /revisar movimiento/i }).textContent).toMatch(/importe pendiente de recuperar/i);
  });

  it("keeps the selected account, category, movement type, and date after saving", async () => {
    render(<SharedMovementForm {...props} />);
    fireEvent.click(screen.getByText(/más detalles/i));
    const date = screen.getByLabelText(/fecha/i) as HTMLInputElement;
    fireEvent.change(date, { target: { value: "2026-10-11" } });
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), { target: { value: "bank" } });
    fireEvent.change(screen.getByRole("combobox", { name: /categoría/i }), { target: { value: "food" } });
    reviewAndConfirm();
    await waitFor(() => expect(transport.create).toHaveBeenCalledTimes(1));
    // The transport call begins before the async save/reset finishes rendering.
    expect((await screen.findByLabelText(/monto/i) as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("combobox", { name: "Cuenta" }) as HTMLSelectElement).value).toBe("bank");
    expect((screen.getByRole("combobox", { name: /categoría/i }) as HTMLSelectElement).value).toBe("food");
    expect((screen.getByLabelText(/fecha/i) as HTMLInputElement).value).toBe("2026-10-11");
  });

  it("never selects a matching-name envelope silently and submits only the chosen slice", async () => {
    render(<SharedMovementForm {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /transferencia.*cambio/i }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12" } });
    fireEvent.change(screen.getByRole("combobox", { name: /cuenta origen/i }), { target: { value: "usd" } });
    fireEvent.change(screen.getByRole("combobox", { name: /cuenta destino/i }), { target: { value: "bank" } });
    expect(screen.queryByLabelText(/proponer conversión de sobres/i)).toBeNull();
    expect(screen.queryByLabelText("Slice de origen 1")).toBeNull();
    expect(screen.getByText(/no se convierte ninguno automáticamente/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /elegir otro slice/i }));
    fireEvent.change(screen.getByLabelText("Slice de origen 1"), { target: { value: "food-usd" } });
    fireEvent.change(screen.getByLabelText("Sobre destino 1"), { target: { value: "food" } });
    fireEvent.change(screen.getByLabelText("Importe a convertir 1"), { target: { value: "12" } });
    reviewAndConfirm();
    await waitFor(() => expect(transport.create).toHaveBeenCalledWith(expect.objectContaining({ type: "exchange", allocationSelections: [{ bucketFromId: "food-usd", bucketToId: "food", amountFrom: "12" }], amountTo: "15600" })));
    await waitFor(() => expect(screen.getByLabelText("Monto")).toHaveValue(""));
    fireEvent.change(screen.getByLabelText("Monto"), { target: { value: "12" } });
    expect(screen.queryByLabelText("Slice de origen 1")).toBeNull();
    expect(screen.getByLabelText(/recibido neto/i)).toHaveValue("");
  });

  it("previews the rounded destination using the USD-to-ARS quote", () => {
    render(<SharedMovementForm {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /transferencia.*cambio/i }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("combobox", { name: /cuenta origen/i }), { target: { value: "usd" } });
    fireEvent.change(screen.getByRole("combobox", { name: /cuenta destino/i }), { target: { value: "bank" } });
    fireEvent.change(screen.getByLabelText(/cotización/i), { target: { value: "1200" } });

    const preview = screen.getByRole("status", { name: /vista previa del cambio/i });
    expect(preview.textContent).toContain("Monto origen: 2.0000 USD");
    expect(preview.textContent).toContain("1 USD = 1200.0000 ARS");
    expect(preview.textContent).toContain("Monto destino: 2400.0000 ARS");
  });

  it("previews the rounded destination using the ARS-to-USD quote", () => {
    render(<SharedMovementForm {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /transferencia.*cambio/i }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "2400" } });
    fireEvent.change(screen.getByRole("combobox", { name: /cuenta origen/i }), { target: { value: "bank" } });
    fireEvent.change(screen.getByRole("combobox", { name: /cuenta destino/i }), { target: { value: "usd" } });
    fireEvent.change(screen.getByLabelText(/cotización/i), { target: { value: "1200" } });

    const preview = screen.getByRole("status", { name: /vista previa del cambio/i });
    expect(preview.textContent).toContain("Monto origen: 2400.0000 ARS");
    expect(preview.textContent).toContain("1 USD = 1200.0000 ARS");
    expect(preview.textContent).toContain("Monto destino: 2.0000 USD");
  });

  it("does not show a destination estimate when the quote is invalid", () => {
    render(<SharedMovementForm {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /transferencia.*cambio/i }));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "2" } });
    fireEvent.change(screen.getByRole("combobox", { name: /cuenta origen/i }), { target: { value: "usd" } });
    fireEvent.change(screen.getByRole("combobox", { name: /cuenta destino/i }), { target: { value: "bank" } });
    fireEvent.change(screen.getByLabelText(/cotización/i), { target: { value: "0" } });

    expect(screen.queryByRole("status", { name: /vista previa del cambio/i })).toBeNull();
    expect(screen.getByText(/ingresá una cotización válida para calcular el monto destino/i)).toBeTruthy();
  });

  it("applies or bypasses a rule, and retains rule review when its version conflicts", async () => {
    const preview = {
      explanation: "Hay una propuesta pendiente.",
      chosen: { id: "rule-id", version: "2026-10-19T12:00:00.000Z", mode: "apply" },
      summary: null,
    };
    transport.previewRules.mockResolvedValue(preview);
    transport.create.mockRejectedValueOnce(new Error("Regla pendiente de revisión"));
    transport.create.mockRejectedValueOnce(new Error("La versión de la regla cambió."));
    render(<SharedMovementForm {...props} />);
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), { target: { value: "bank" } });
    reviewAndConfirm();
    await waitFor(() => expect(screen.getByRole("dialog", { name: /revisar regla/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /registrar aplicando propuesta/i }));
    await waitFor(() => expect(transport.create).toHaveBeenCalledTimes(2));
    expect(transport.create.mock.calls[1]?.[0]).toMatchObject({ confirmedRuleId: "rule-id", confirmedRuleVersion: "2026-10-19T12:00:00.000Z" });
    expect(screen.getByRole("dialog", { name: /revisar regla/i })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("versión de la regla cambió");
  });

  it("bypasses an ignored rule without clearing the form until the command succeeds, and cancel returns to editing", async () => {
    transport.previewRules.mockResolvedValue({
      explanation: "La propuesta se ignora.",
      chosen: { id: "ignored-rule", version: "2026-10-19T12:00:00.000Z", mode: "ignore" },
      summary: null,
    });
    transport.create.mockRejectedValueOnce(new Error("Regla pendiente de revisión"));
    render(<SharedMovementForm {...props} />);
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "12" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Cuenta" }), { target: { value: "bank" } });
    reviewAndConfirm();
    await waitFor(() => expect(screen.getByRole("dialog", { name: /revisar regla/i })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: /registrar con mis datos, sin regla/i }));
    await waitFor(() => expect(transport.create).toHaveBeenCalledTimes(2));
    expect(transport.create.mock.calls[1]?.[0]).toMatchObject({ ruleMode: "bypass" });
    expect((screen.getByLabelText(/monto/i) as HTMLInputElement).value).toBe("");

    transport.create.mockReset().mockRejectedValueOnce(new Error("Regla pendiente de revisión"));
    fireEvent.change(screen.getByLabelText(/monto/i), { target: { value: "13" } });
    reviewAndConfirm();
    await waitFor(() => expect(screen.getByRole("dialog", { name: /revisar regla/i })).toBeTruthy());
    fireEvent.click(within(screen.getByRole("dialog", { name: /revisar regla/i })).getByRole("button", { name: /volver a editar/i }));
    expect(screen.queryByRole("dialog", { name: /revisar regla/i })).toBeNull();
    expect((screen.getByLabelText(/monto/i) as HTMLInputElement).value).toBe("13");
  });
});
