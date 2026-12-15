import { describe, expect, it } from "vitest";
import {
  formatCents, linesFromCatalog, mulDivRound, priceDocument, priceLine, PricingError, toMilli,
} from "../src/index.ts";
import { COST_ITEMS } from "../src/seed/data.ts";

const policy = { taxBps: 800, returnMarkupOnCredits: false };
const line = { quantityMilli: 1000, unitCostCents: 10_000, markupBps: 2000, taxable: true };

describe("exact arithmetic", () => {
  it("rounds halves away from zero, symmetrically", () => {
    expect(mulDivRound(1, 5, 10)).toBe(1);
    expect(mulDivRound(-1, 5, 10)).toBe(-1);
    expect(mulDivRound(1, 4, 10)).toBe(0);
  });

  it("stays exact when the intermediate product exceeds 2^53", () => {
    expect(mulDivRound(9_007_199_254_740_991, 1000, 1000)).toBe(9_007_199_254_740_991);
  });

  it("gets 1.005 x $1.00 right, where floats give 100 cents", () => {
    expect(Math.round(1.005 * 100)).toBe(100);
    expect(mulDivRound(toMilli(1.005), 100, 1000)).toBe(101);
  });

  it("rejects quantities it cannot represent", () => {
    expect(toMilli(2.125)).toBe(2125);
    for (const bad of [1.2345, NaN, Infinity]) expect(() => toMilli(bad)).toThrow(PricingError);
  });

  it("formats credits and thousands", () => {
    expect(formatCents(-123_456)).toBe("-$1,234.56");
    expect(formatCents(5)).toBe("$0.05");
  });
});

describe("pricing", () => {
  it("matches the Maple Street change order worked out by hand", () => {
    const requests = [
      { code: "SUBFLR-LAB", quantity: 32, unit: "SF" }, // 312.00 + 62.40
      { code: "SUBFLR-PLY", quantity: 32, unit: "SF" }, // 102.40 + 20.48, taxable
      { code: "HEAT-MAT", quantity: 45, unit: "SF" }, //   810.00 + 162.00, taxable
      { code: "HEAT-LAB", quantity: 45, unit: "SF" }, //   495.00 + 99.00
      { code: "HEAT-STAT", quantity: 1, unit: "EA" }, //   210.00 + 42.00, taxable
      { code: "ELEC-CIRC", quantity: 1, unit: "EA" }, //   640.00 + 128.00
    ];
    expect(priceDocument(linesFromCatalog(requests, COST_ITEMS, 2000), policy)).toMatchObject({
      costCents: 256_940,
      markupCents: 51_388,
      subtotalCents: 308_328,
      taxCents: 10_775, // 8% of 1,346.88
      totalCents: 319_103,
      marginBps: 1667,
    });
  });

  it("keeps or returns markup on credits according to the contract", () => {
    const credit = { ...line, quantityMilli: -1000 };
    expect(priceLine(credit, policy).priceCents).toBe(-10_000);
    expect(priceLine(credit, { ...policy, returnMarkupOnCredits: true }).priceCents).toBe(-12_000);
  });

  it("printed lines always add up to the printed subtotal", () => {
    const thirds = Array.from({ length: 7 }, () => ({ ...line, quantityMilli: 333, unitCostCents: 101 }));
    const result = priceDocument(thirds, policy);
    expect(result.lines.reduce((sum, l) => sum + l.priceCents, 0)).toBe(result.subtotalCents);
  });

  it("reports no margin for empty or net-credit documents", () => {
    expect(priceDocument([], policy)).toMatchObject({ totalCents: 0, marginBps: null });
    expect(priceDocument([{ ...line, quantityMilli: -1000 }], policy).marginBps).toBeNull();
  });

  it("rejects invalid lines", () => {
    expect(() => priceLine({ ...line, quantityMilli: 0 }, policy)).toThrow(/zero/);
    expect(() => priceLine({ ...line, unitCostCents: -1 }, policy)).toThrow(/negative quantity/);
    expect(() => priceLine({ ...line, unitCostCents: 10.5 }, policy)).toThrow(/integer/);
  });

  it("refuses unknown codes and mismatched units rather than guessing", () => {
    const request = (code: string, unit: string) => () =>
      linesFromCatalog([{ code, quantity: 1, unit }], COST_ITEMS, 2000);
    expect(request("GOLD-TILE", "SF")).toThrow(/unknown cost code/);
    expect(request("HEAT-MAT", "EA")).toThrow(/priced per SF/);
  });
});
