import {
  formatCents, getProject, getSignedEstimate, linesFromCatalog, listCatalog, listProjects,
  openDb, priceDocument, resetAndSeed,
} from "../src/index.ts";

const ORG_ID = "org_alder";
const { db, close } = await openDb(); // in memory, so the demo never touches saved data
await resetAndSeed(db);

console.log("Signed estimates (synthetic data)\n");
for (const project of await listProjects(db, ORG_ID)) {
  const estimate = await getSignedEstimate(db, ORG_ID, project.id);
  if (estimate) console.log(`  ${project.name.padEnd(28)} ${formatCents(estimate.totalCents).padStart(12)}`);
}

// The items are chosen by hand here. Finding them from the note is the agent's job (step 3).
const project = await getProject(db, ORG_ID, "proj_maple");
if (!project) throw new Error("seed data is missing proj_maple");
const changes = linesFromCatalog(
  [
    { code: "SUBFLR-LAB", quantity: 32, unit: "SF" },
    { code: "SUBFLR-PLY", quantity: 32, unit: "SF" },
    { code: "HEAT-MAT", quantity: 45, unit: "SF" },
    { code: "HEAT-LAB", quantity: 45, unit: "SF" },
    { code: "HEAT-STAT", quantity: 1, unit: "EA" },
    { code: "ELEC-CIRC", quantity: 1, unit: "EA" },
  ],
  await listCatalog(db, ORG_ID),
  project.markupBps,
);
const priced = priceDocument(changes, project);

console.log(`\nUnbilled work in the first ${project.name} site note\n`);
for (const line of priced.lines) {
  const quantity = `${line.quantityMilli / 1000} ${line.unit}`;
  console.log(`  ${line.description.padEnd(40)} ${quantity.padStart(6)} ${formatCents(line.priceCents).padStart(11)}`);
}
console.log(`\n  Subtotal ${formatCents(priced.subtotalCents)}, tax ${formatCents(priced.taxCents)}, total ${formatCents(priced.totalCents)}`);
await close();
