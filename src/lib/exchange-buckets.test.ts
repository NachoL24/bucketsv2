import { describe, expect, it } from "vitest";

import { suggestBucketExchanges } from "./exchange-buckets";

const bucket = (
  id: string,
  name: string,
  currency: "ARS" | "USD",
  firm: string,
  isPaymentBucket = false,
 ) => ({ id, name, currency, firm, isPaymentBucket });

describe("suggestBucketExchanges", () => {
  it("empareja por nombre sin distinguir mayúsculas y limita el origen al monto cambiado", () => {
    const suggestions = suggestBucketExchanges(
      [
        bucket("usd-food", "Comida", "USD", "100"),
        bucket("ars-food", " comida ", "ARS", "0"),
        bucket("usd-cat", "Cleo", "USD", "20"),
        bucket("ars-cat", "Cleo", "ARS", "0"),
      ],
      "USD",
      "50",
      "70000",
    );
    expect(suggestions).toEqual([
      { bucketFromId: "usd-food", bucketToId: "ars-food", bucketName: "Comida", amountFrom: "50", amountTo: "70000" },
    ]);
  });

  it("omite sobres sin contraparte, negativos y reservas de tarjeta", () => {
    const suggestions = suggestBucketExchanges(
      [
        bucket("usd-orphan", "Sin pareja", "USD", "10"),
        bucket("usd-card", "Visa", "USD", "20", true),
        bucket("usd-neg", "Negativo", "USD", "-3"),
        bucket("usd-ok", "Ahorro", "USD", "4"),
        bucket("ars-ok", "Ahorro", "ARS", "0"),
      ],
      "USD",
      "50",
      "60000",
    );
    expect(suggestions).toEqual([
      { bucketFromId: "usd-ok", bucketToId: "ars-ok", bucketName: "Ahorro", amountFrom: "4", amountTo: "4800" },
    ]);
  });
});
