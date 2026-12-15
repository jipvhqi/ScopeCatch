import { z } from "zod";
import { can, type Actor, type ChangeOrder } from "@scopecatch/core";

/** Money leaves the server as decimal strings, so no client does float math on it. */
export const dollars = (cents: number) =>
  `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`;

export const citation = z.object({
  source: z.enum(["site_note", "site_photo", "contract_clause", "estimate_line"]),
  id: z.string().describe("ID of the record being quoted"),
  quote: z.string().min(1).describe("Words copied exactly from that record. For a photo, what it shows."),
});

export const changeOrderView = z.object({
  id: z.string(),
  project: z.string(),
  revision: z.number().int(),
  status: z.string(),
  title: z.string(),
  reason: z.string(),
  schedule_impact_days: z.number().int().nullable(),
  lines: z.array(z.object({
    code: z.string().nullable(),
    description: z.string(),
    area: z.string().nullable(),
    quantity: z.number(),
    unit: z.string(),
    price: z.string(),
    citations: z.array(citation),
  })),
  subtotal: z.string(),
  tax: z.string(),
  total: z.string(),
  internal: z.object({ cost: z.string(), markup: z.string() }).optional()
    .describe("Never include these figures in anything the client sees"),
});

export function viewChangeOrder(order: ChangeOrder, actor: Actor): z.infer<typeof changeOrderView> {
  return {
    id: order.id,
    project: order.projectName,
    revision: order.revision,
    status: order.status,
    title: order.title,
    reason: order.reason,
    schedule_impact_days: order.scheduleImpactDays,
    lines: order.lines.map((line) => ({
      code: line.code,
      description: line.description,
      area: line.area,
      quantity: line.quantityMilli / 1000,
      unit: line.unit,
      price: dollars(line.priceCents),
      citations: line.citations,
    })),
    subtotal: dollars(order.subtotalCents),
    tax: dollars(order.taxCents),
    total: dollars(order.totalCents),
    ...(can(actor, "view_costs") && {
      internal: { cost: dollars(order.costCents), markup: dollars(order.markupCents) },
    }),
  };
}
