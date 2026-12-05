import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ContactBudgetOffsetSummary } from "./contact-budget-offset-summary";

it("shows the net receivable first and keeps the reserve and gross balances separate", () => {
  const html = renderToStaticMarkup(<ContactBudgetOffsetSummary preview={{
    currency: "ARS", creditAfter: "262348.91", payableAfter: "220655.55", released: "33720",
  }} />);
  expect(html).toContain("Te debe $ 41.693,36");
  expect(html).toContain("Se libera de la reserva:");
  expect(html).toContain("$ 33.720,00");
  expect(html).toContain("Total bruto a cobrar:");
  expect(html).toContain("$ 262.348,91");
  expect(html).toContain("Total bruto a pagar:");
  expect(html).toContain("$ 220.655,55");
  expect(html.indexOf("Te debe")).toBeLessThan(html.indexOf("<details"));
});

it("shows a positive amount with the payable direction and native currency", () => {
  const html = renderToStaticMarkup(<ContactBudgetOffsetSummary preview={{
    currency: "USD", creditAfter: "20.10", payableAfter: "25.15", released: "1",
  }} />);
  expect(html).toContain("Le debés US$ 5,05");
  expect(html).not.toContain("Te debe");
});

it("reports no net balance even if gross obligations remain", () => {
  const html = renderToStaticMarkup(<ContactBudgetOffsetSummary preview={{
    currency: "ARS", creditAfter: "20", payableAfter: "20.0000", released: "10",
  }} />);
  expect(html).toContain("No queda saldo neto");
  expect(html).not.toContain("Le debés");
  expect(html).not.toContain("Te debe");
});
