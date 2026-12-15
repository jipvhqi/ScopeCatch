/**
 * Synthetic data. Companies, people, prices and contract terms are invented,
 * and unit costs are illustrative rather than market rates.
 */
import { BIRCH_CLAUSES } from "./birch-contract.ts";
import type { costItems, projects, users } from "../db/schema.ts";

type CostItem = typeof costItems.$inferInsert;

export const ORG = { id: "org_alder", name: "Alder & Finch Build Co." };
/** A second company, so tests can prove that data doesn't leak between orgs. */
export const OTHER_ORG = { id: "org_other", name: "Northgate Homes" };

export const USERS: (typeof users.$inferInsert)[] = [
  { id: "user_owner", orgId: ORG.id, name: "Robin Alder", role: "owner" },
  { id: "user_pm", orgId: ORG.id, name: "Sam Finch", role: "project_manager" },
  { id: "user_field", orgId: ORG.id, name: "Jo Reyes", role: "field" },
  { id: "user_other", orgId: OTHER_ORG.id, name: "Kit Moran", role: "owner" },
];

const item = (
  code: string,
  name: string,
  category: CostItem["category"],
  unit: CostItem["unit"],
  unitCostCents: number,
): CostItem => ({
  id: `cost_${code.toLowerCase().replaceAll("-", "_")}`,
  orgId: ORG.id,
  code,
  name,
  category,
  unit,
  unitCostCents,
  taxable: category === "material",
});

export const COST_ITEMS: CostItem[] = [
  item("DEMO-BATH", "Bathroom demolition and haul-away", "labor", "EA", 185_000),
  item("DEMO-HR", "Selective demolition labor", "labor", "HR", 6_200),
  item("SUBFLR-LAB", "Remove and replace subfloor, labor", "labor", "SF", 975),
  item("SUBFLR-PLY", "3/4 in. plywood subfloor", "material", "SF", 320),
  item("TILE-PORC", "Porcelain floor tile", "material", "SF", 650),
  item("TILE-WALL", "Ceramic wall tile", "material", "SF", 480),
  item("TILE-LAB", "Tile setting labor", "labor", "SF", 1_400),
  item("HEAT-MAT", "Electric floor heating mat", "material", "SF", 1_800),
  item("HEAT-LAB", "Floor heating installation labor", "labor", "SF", 1_100),
  item("HEAT-STAT", "Floor heating thermostat", "material", "EA", 21_000),
  item("ELEC-CIRC", "New dedicated 20A circuit", "subcontract", "EA", 64_000),
  item("ELEC-RECEP", "Receptacle, installed", "subcontract", "EA", 16_500),
  item("ELEC-CAN", "Recessed light, installed", "subcontract", "EA", 19_500),
  item("PLMB-ROUGH", "Bathroom plumbing rough-in", "subcontract", "EA", 240_000),
  item("PLMB-FIX", "Set plumbing fixture", "subcontract", "EA", 28_500),
  item("VANITY-48", "48 in. vanity with top", "material", "EA", 129_500),
  item("DRYWALL", "Drywall, hung and finished", "subcontract", "SF", 385),
  item("PAINT-INT", "Interior paint, two coats", "labor", "SF", 210),
  item("FND-CONC", "Foundation concrete, placed", "subcontract", "CY", 31_000),
  item("EXC-ROCK", "Rock excavation", "subcontract", "CY", 14_500),
  item("FRAME-LAB", "Wall and floor framing labor", "labor", "SF", 1_150),
  item("FRAME-PKG", "Framing lumber package", "material", "SF", 1_375),
  item("ROOF-ASPH", "Asphalt shingle roofing, installed", "subcontract", "SQ", 52_500),
  item("WIN-STD", "Vinyl double-hung window", "material", "EA", 48_500),
  item("WIN-LAB", "Window installation labor", "labor", "EA", 17_500),
  item("DSGN-HR", "Interior design services", "labor", "HR", 12_500),
  item("SOFA-CUST", "Custom sofa, 90 in.", "material", "EA", 385_000),
  item("RUG-9X12", "Wool area rug, 9 x 12", "material", "EA", 218_000),
  item("DRAPE-LIN", "Linen drapery panel, custom", "material", "EA", 42_500),
  item("DRAPE-BLK", "Blackout lining upgrade, per panel", "material", "EA", 9_500),
  item("WALLPAPER", "Wallpaper hanging labor", "subcontract", "SF", 725),
];

interface SeedProject {
  project: typeof projects.$inferInsert;
  signedOn: string;
  /** [cost code, quantity, area] */
  scope: [code: string, quantity: number, area: string][];
  clauses: [section: string, title: string, body: string][];
  /** [key, name, start, work days, keys this depends on] */
  tasks: [key: string, name: string, startsOn: string, workDays: number, dependsOn: string[]][];
  notes: [key: string, authorId: string, notedOn: string, body: string][];
}

export const PROJECTS: SeedProject[] = [
  {
    project: {
      id: "proj_maple",
      orgId: ORG.id,
      name: "Maple Street Primary Bath",
      kind: "remodel",
      clientName: "Dana Whitlock",
      markupBps: 2_000,
      taxBps: 800,
      returnMarkupOnCredits: false,
    },
    signedOn: "2026-10-05",
    scope: [
      ["DEMO-BATH", 1, "Primary bath"],
      ["PLMB-ROUGH", 1, "Primary bath"],
      ["TILE-PORC", 50, "Primary bath floor"],
      ["TILE-WALL", 96, "Shower walls"],
      ["TILE-LAB", 146, "Primary bath"],
      ["VANITY-48", 1, "Primary bath"],
      ["PLMB-FIX", 3, "Primary bath"],
      ["ELEC-CAN", 4, "Primary bath ceiling"],
      ["PAINT-INT", 310, "Primary bath"],
    ],
    clauses: [
      ["3.1", "Scope of work", "Contractor will perform only the work listed in the signed estimate. Work not listed is excluded."],
      ["3.4", "Concealed conditions", "The estimate assumes sound framing and subfloor. Repair of rot, mold, or structural damage found after demolition is not included and will be priced as a change order."],
      ["3.6", "Floor preparation", "Tile installation includes patching and leveling of the floor up to 1/4 inch at no added cost."],
      ["5.2", "Change orders", "Changes to scope, price, or schedule require a written change order approved by the client before the work begins."],
    ],
    tasks: [
      ["demo", "Demolition", "2026-11-02", 3, []],
      ["rough", "Plumbing and electrical rough-in", "2026-11-05", 4, ["demo"]],
      ["tile", "Tile floor and shower", "2026-11-11", 6, ["rough"]],
      ["fixtures", "Vanity and fixtures", "2026-11-19", 2, ["tile"]],
      ["paint", "Paint and closeout", "2026-11-23", 2, ["fixtures"]],
    ],
    notes: [
      ["subfloor", "user_field", "2026-11-04", "Demo finished. Subfloor is rotted around the old toilet and along the tub wall, about 32 sq ft needs to come out. Dana stopped by and wants heated tile on the open floor area, roughly 45 sq ft, with its own thermostat. Electrician says it needs a new dedicated circuit."],
      ["leveling", "user_field", "2026-11-10", "Floor was out about 1/8 inch near the door. Skim coated it before tile. Tile delivery confirmed for tomorrow."],
    ],
  },
  {
    project: {
      id: "proj_cedar",
      orgId: ORG.id,
      name: "Cedar Ridge Custom Home",
      kind: "new_construction",
      clientName: "Priya and Tom Okafor",
      markupBps: 1_800,
      taxBps: 725,
      returnMarkupOnCredits: true,
    },
    signedOn: "2026-08-14",
    scope: [
      ["FND-CONC", 62, "Foundation"],
      ["FRAME-LAB", 2_400, "Whole house"],
      ["FRAME-PKG", 2_400, "Whole house"],
      ["ROOF-ASPH", 28, "Roof"],
      ["WIN-STD", 18, "Whole house"],
      ["WIN-LAB", 18, "Whole house"],
      ["DRYWALL", 7_800, "Whole house"],
    ],
    clauses: [
      ["2.3", "Site conditions", "Excavation is priced for ordinary soil. Removal of rock or unsuitable soil is excluded and will be charged per cubic yard."],
      ["2.5", "Weather delays", "Delays caused by weather extend the schedule but do not change the contract price."],
      ["4.1", "Plan revisions", "Owner-requested changes to the approved plans, including added or removed openings, require a change order."],
      ["4.3", "Credits", "Work removed by the owner before materials are ordered is credited at cost plus markup."],
    ],
    tasks: [
      ["excavate", "Excavation", "2026-09-08", 5, []],
      ["foundation", "Foundation", "2026-09-15", 12, ["excavate"]],
      ["framing", "Framing", "2026-10-01", 25, ["foundation"]],
      ["roof", "Roofing", "2026-11-05", 6, ["framing"]],
      ["windows", "Windows", "2026-11-05", 5, ["framing"]],
      ["drywall", "Drywall", "2026-11-16", 14, ["roof", "windows"]],
    ],
    notes: [
      ["rock", "user_field", "2026-09-10", "Hit a ledge on the north side of the dig. Operator measured 14 cubic yards of rock to get to footing depth."],
      ["windows", "user_pm", "2026-10-12", "Walked framing with Priya. They want two more windows in the great room, same size as the others, and want to delete one window in the garage. Windows have not been ordered yet."],
      ["rain", "user_field", "2026-10-21", "Rained out Monday and Tuesday, no framing. Crew back Wednesday."],
    ],
  },
  {
    project: {
      id: "proj_harbor",
      orgId: ORG.id,
      name: "Harbor Loft Living Room",
      kind: "interior_design",
      clientName: "Lee Castellano",
      markupBps: 3_000,
      taxBps: 900,
      returnMarkupOnCredits: false,
    },
    signedOn: "2026-10-20",
    scope: [
      ["DSGN-HR", 24, "Living room"],
      ["SOFA-CUST", 1, "Living room"],
      ["RUG-9X12", 1, "Living room"],
      ["DRAPE-LIN", 6, "Living room windows"],
      ["PAINT-INT", 640, "Living room walls"],
    ],
    clauses: [
      ["1.2", "Design services", "The fee covers up to 24 design hours and two rounds of revisions. More hours are billed at the hourly rate."],
      ["2.1", "Furnishings", "Furnishings are purchased as listed. Upgrades or substitutions requested by the client are priced as a change order."],
      ["2.4", "Color selection", "The client may change paint colors at no charge before painting starts."],
    ],
    tasks: [
      ["design", "Final design and orders", "2026-10-26", 5, []],
      ["paint", "Painting", "2026-11-09", 3, ["design"]],
      ["install", "Furnishings installation", "2026-12-14", 2, ["paint"]],
    ],
    notes: [
      ["blackout", "user_pm", "2026-10-29", "Lee asked for blackout lining on all six drapery panels because of the streetlight. Also wants wallpaper on the fireplace wall instead of paint, about 110 sq ft. Lee will supply the paper."],
      ["color", "user_pm", "2026-11-02", "Lee changed the wall color from the warm white to the pale green. Painter has not started."],
    ],
  },
  {
    project: {
      id: "proj_birch",
      orgId: ORG.id,
      name: "Birch Lane Whole-House Remodel",
      kind: "remodel",
      clientName: "Morgan Ellery",
      markupBps: 2_200,
      taxBps: 800,
      returnMarkupOnCredits: false,
    },
    signedOn: "2026-07-20",
    scope: [
      ["DEMO-BATH", 2, "Primary and hall baths"],
      ["DEMO-HR", 40, "Kitchen and pantry"],
      ["PLMB-ROUGH", 2, "Primary and hall baths"],
      ["PLMB-FIX", 8, "Kitchen and baths"],
      ["ELEC-CIRC", 4, "Kitchen"],
      ["ELEC-RECEP", 14, "Kitchen and baths"],
      ["ELEC-CAN", 18, "Kitchen, pantry and hall"],
      ["DRYWALL", 2_600, "Remodeled rooms"],
      ["TILE-PORC", 320, "Kitchen and bath floors"],
      ["TILE-WALL", 210, "Showers"],
      ["TILE-LAB", 530, "Kitchen and baths"],
      ["VANITY-48", 2, "Primary and hall baths"],
      ["PAINT-INT", 4_800, "Remodeled rooms"],
    ],
    clauses: BIRCH_CLAUSES,
    tasks: [
      ["demo", "Demolition", "2026-08-10", 8, []],
      ["rough", "Plumbing and electrical rough-in", "2026-08-20", 15, ["demo"]],
      ["drywall", "Drywall", "2026-09-14", 12, ["rough"]],
      ["tile", "Tile", "2026-09-30", 14, ["drywall"]],
      ["finish", "Paint, fixtures and closeout", "2026-10-20", 20, ["tile"]],
    ],
    notes: [
      ["termites", "user_field", "2026-08-18", "Opened the hall bath wall and the studs are eaten up by termites. Sistered three of them, 5 hours. First small repair we've logged on this job."],
      ["outlet", "user_pm", "2026-09-11", "Rough-in inspection passed yesterday. Morgan now wants one more outlet by the window seat."],
    ],
  },
];
