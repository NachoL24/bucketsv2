import { describe, it, expect } from "vitest";

import { money, add, sub, sum, roundMoney, formatMoney, fxConvert } from "./money";

describe("money()", () => {
  it("construye un Decimal desde string sin perder precisión", () => {
    expect(money("1234.5678").toString()).toBe("1234.5678");
  });

  it("rechaza valores no finitos o no numéricos", () => {
    expect(() => money(NaN)).toThrow();
    expect(() => money(Infinity)).toThrow();
    expect(() => money("no-es-plata")).toThrow();
  });
});

describe("aritmética", () => {
  it("no arrastra error de float (0.1 + 0.2 = 0.3)", () => {
    expect(add("0.1", "0.2").toString()).toBe("0.3");
    expect(sub("0.3", "0.1").toString()).toBe("0.2");
  });

  it("sum suma una lista; lista vacía = 0", () => {
    expect(sum(["100.50", "200.25", "0.25"]).toString()).toBe("301");
    expect(sum([]).toString()).toBe("0");
  });
});

describe("roundMoney (4 decimales, banker's rounding)", () => {
  it("redondea a 4 decimales con HALF_EVEN", () => {
    expect(roundMoney("1.23455").toString()).toBe("1.2346"); // 4º dígito impar → sube
    expect(roundMoney("1.23445").toString()).toBe("1.2344"); // 4º dígito par → queda
  });
});

describe("formatMoney (display, 2 decimales)", () => {
  it("siempre 2 decimales con HALF_EVEN", () => {
    expect(formatMoney("1234.5")).toBe("1234.50");
    expect(formatMoney("1.015")).toBe("1.02"); // 2º decimal impar → sube
    expect(formatMoney("1.005")).toBe("1.00"); // 2º decimal par → queda
  });
});

describe("fxConvert", () => {
  it("misma moneda: identidad", () => {
    expect(fxConvert(money("100"), "ARS", "ARS", money("1300")).toString()).toBe("100");
  });
  it("USD→ARS multiplica por arsPerUsd", () => {
    expect(fxConvert(money("70"), "USD", "ARS", money("1300")).toString()).toBe("91000");
  });
  it("ARS→USD divide por arsPerUsd", () => {
    expect(fxConvert(money("91000"), "ARS", "USD", money("1300")).toString()).toBe("70");
  });
  it("par no soportado lanza error", () => {
    expect(() => fxConvert(money("1"), "USD", "EUR", money("1300"))).toThrow();
  });
  it("rate 0 lanza error", () => {
    expect(() => fxConvert(money("1"), "USD", "ARS", money("0"))).toThrow();
  });
});
