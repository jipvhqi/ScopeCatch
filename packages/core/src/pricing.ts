import { assertInteger, mulDivRound, PricingError, toMilli } from "./money.ts";

export interface PricingPolicy {
  /** Sales tax, applied to taxable lines only. */
  taxBps: number;
  /** When work is removed, does the client also get the markup back? */
  returnMarkupOnCredits: boolean;
}

export interface LineInput {
  quantityMilli: number;
  unitCostCents: number;
  markupBps: number;
  taxable: boolean;
}

export interface PricedLine {
  costCents: number;
  markupCents: number;
  priceCents: number;
}

export interface PricedDocument<L extends LineInput = LineInput> {
  lines: (L & PricedLine)[];
  costCents: number;
  markupCents: number;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  /** Markup as a share of pre-tax price. Null when that share is meaningless. */
  marginBps: number | null;
}

export function priceLine(line: LineInput, policy: PricingPolicy): PricedLine {
  assertInteger(line.quantityMilli, "quantityMilli");
  assertInteger(line.unitCostCents, "unitCostCents");
  assertInteger(line.markupBps, "markupBps");
  if (line.quantityMilli === 0) throw new PricingError("quantity cannot be zero");
  if (line.unitCostCents < 0) {
    throw new PricingError("unit cost cannot be negative; use a negative quantity for credits");
  }
  if (line.markupBps < 0) throw new PricingError("markup cannot be negative");

  const costCents = mulDivRound(line.quantityMilli, line.unitCostCents, 1000);
  const isCredit = line.quantityMilli < 0;
  const markupCents =
    isCredit && !policy.returnMarkupOnCredits
      ? 0
      : mulDivRound(costCents, line.markupBps, 10_000);
  return { costCents, markupCents, priceCents: costCents + markupCents };
}

/**
 * Prices an estimate or change order. Each line is rounded to the cent, then
 * summed, so printed lines always add up to the printed subtotal. Tax is
 * rounded once, on the document's taxable total.
 */
export function priceDocument<L extends LineInput>(
  inputs: readonly L[],
  policy: PricingPolicy,
): PricedDocument<L> {
  assertInteger(policy.taxBps, "taxBps");
  if (policy.taxBps < 0) throw new PricingError("tax rate cannot be negative");

  const lines = inputs.map((line) => ({ ...line, ...priceLine(line, policy) }));
  let costCents = 0;
  let markupCents = 0;
  let taxableCents = 0;
  for (const line of lines) {
    costCents += line.costCents;
    markupCents += line.markupCents;
    if (line.taxable) taxableCents += line.priceCents;
  }
  const subtotalCents = costCents + markupCents;
  const taxCents = mulDivRound(taxableCents, policy.taxBps, 10_000);
  return {
    lines,
    costCents,
    markupCents,
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
    marginBps: subtotalCents > 0 ? mulDivRound(markupCents, 10_000, subtotalCents) : null,
  };
}

export interface CatalogItem {
  id: string;
  code: string;
  name: string;
  unit: string;
  unitCostCents: number;
  taxable: boolean;
}

/** What a caller (later, the model) may specify. There is deliberately no price. */
export interface CatalogRequest {
  code: string;
  quantity: number;
  unit: string;
}

/**
 * Turns catalog requests into priceable lines. Unknown codes and mismatched
 * units are errors: guessing either produces a plausible but wrong price.
 */
export function linesFromCatalog(
  requests: readonly CatalogRequest[],
  catalog: readonly CatalogItem[],
  markupBps: number,
) {
  const byCode = new Map(catalog.map((item) => [item.code, item]));
  return requests.map((request) => {
    const item = byCode.get(request.code);
    if (!item) throw new PricingError(`unknown cost code "${request.code}"`);
    if (item.unit !== request.unit) {
      throw new PricingError(
        `${item.code} is priced per ${item.unit}, but the quantity was given in ${request.unit}`,
      );
    }
    return {
      costItemId: item.id,
      code: item.code,
      description: item.name,
      unit: item.unit,
      quantityMilli: toMilli(request.quantity),
      unitCostCents: item.unitCostCents,
      markupBps,
      taxable: item.taxable,
    };
  });
}
