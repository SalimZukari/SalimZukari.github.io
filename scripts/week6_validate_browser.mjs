// Validates the in-browser Week 6 computations (src/js/week6_core.js) against
// the Python pipeline's output (data/processed/week6.json, week6_pairs.json):
//   - the survive/collapse fate of every close pair under each name definition
//   - the per-definition counts (name-driven, survive, collapse) of the far pairs
//   - the hand-label x automatic-label cross-tab
//   - the stacked-bar segments: listed contributions never exceed the cosine
//     (they are exact parts of it), for every pair and every widget neighbour
// Usage: node scripts/week6_validate_browser.mjs   (or: npm run validate:week6)
// Prints a JSON report and exits non-zero on any mismatch.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fate, summarise, crossTab, segments } from "../src/js/week6_core.js";

const load = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../data/processed/${name}`, import.meta.url)), "utf8"));
const d = load("week6.json");
const w = load(d.widget.file);
const { nameShareCut: cut, surviveTopK: k } = d.meta.params;
const pairs = d.pairs.list, S = d.pairs.summary, H = d.handLabels;

const failures = [];
const report = { fates: 0, summaries: [], cross: [], segments: 0 };

for (const p of pairs) {
  for (const def of ["a", "b", "c"]) {
    report.fates += 1;
    if (fate(p.rank[def], k) !== p.fate[def]) failures.push(`fate ${p.a}-${p.b} (${def})`);
  }
}
for (const def of ["a", "b", "c"]) {
  const got = summarise(pairs, def, cut, k);
  const want = { nFar: S.nFar, nameDriven: S.nameDrivenFar[def], survive: S.survive[def], collapse: S.nFar - S.survive[def] };
  const ok = Object.keys(want).every((key) => got[key] === want[key]);
  report.summaries.push({ def, python: want, browser: got, ok });
  if (!ok) failures.push(`summary (${def})`);
  const ct = crossTab(pairs, def, cut, H.order);
  const okc = H.order.every((l) => ct[l].name === H.cross[def][l].name && ct[l].notName === H.cross[def][l].notName);
  report.cross.push({ def, ok: okc });
  if (!okc) failures.push(`cross-tab (${def})`);
}
const segOk = (terms, cos, tag) => {
  report.segments += 1;
  const { rest, total } = segments(terms, cos, "a");
  const listed = terms.reduce((s, t) => s + t[1], 0);
  if (listed > cos + 2e-3 || Math.abs(total - Math.max(cos, listed)) > 2e-3 || rest < 0) failures.push(`segments ${tag}`);
};
for (const p of pairs) {
  segOk(p.terms.in, p.cos.in, `${p.a}-${p.b} in`);
  for (const def of ["a", "b", "c"]) segOk(p.terms[def], p.cos[def], `${p.a}-${p.b} ${def}`);
}
w.nb.forEach((row, i) => row.forEach((nb) => { segOk(nb.t, nb.cos, `widget ${i}-${nb.j}`); segOk(nb.tA, nb.cosA, `widget ${i}-${nb.j} a`); }));

console.log(JSON.stringify({ checked: { fates: report.fates, segments: report.segments }, failures, report }, null, 1));
if (failures.length) process.exit(1);
