// Week 7 page: "Can the prose rebuild the graph?"
// Loads data/processed/week7.json (scripts/week7_analyze.py) and renders every
// section from it — no number on the page is typed into the HTML. The bin shares,
// precision per setting, hyperlink directions and the hand-label cross-tabs are
// recomputed in the browser by week7_core.js, which scripts/week7_validate_browser.mjs
// checks against the Python output. The evidence sentences and per-construction
// fates (week7_evidence.json) load on first use.
import { bindTip, setReadout } from "./tooltip.js";
import { settingKey, weightOf, binOf, binShares, summary, crossTab, directionOf, FATE, jitter } from "./week7_core.js";

const WEEK7_URL = new URL("../../data/processed/week7.json", import.meta.url);
const d3 = window.d3;

const statusEl = document.getElementById("load-status");
const appEl = document.getElementById("app");
const $ = (id) => document.getElementById(id);

let D; // the JSON
let P; // D.pages
let PAIRS; // D.pairs
let LINKS; // Set of "s>t" directed links

const C_LINK = "#37e6ff", C_NO = "#ff3d68", C_LINE = "#eef1fb", C_NULL = "#8c6bff";

init().catch((err) => {
  console.error(err);
  statusEl.innerHTML = `
    <div class="error-banner">
      <h2 style="margin-top:0">Could not load the Week 7 dataset</h2>
      <p>${esc(err.message)}</p>
      <p>From the project root, run:</p>
      <code>npm run analyze:week7</code>
    </div>`;
});

async function init() {
  statusEl.innerHTML = `<div class="loading-banner">Loading Week 7 data…</div>`;
  const res = await fetch(WEEK7_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`Could not load ${WEEK7_URL} (HTTP ${res.status}). Run "npm run analyze:week7" to generate it.`);
  D = await res.json();
  P = D.pages;
  PAIRS = D.pairs;
  LINKS = new Set(D.links.map(([s, t]) => `${s}>${t}`));
  statusEl.innerHTML = "";
  appEl.hidden = false;

  const steps = [renderSummary, renderHook, renderBuild, renderHero, renderVerdict, renderRobust, renderHonesty,
    renderConclusions, renderLlm, renderToy];
  for (const step of steps) {
    try {
      step();
    } catch (e) {
      console.error(`Week 7: ${step.name} failed`, e);
    }
  }
}

/* ---------------- helpers ---------------- */
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const int = (x) => d3.format(",")(Math.round(x));
const f2 = (x) => (+x).toFixed(2);
const pct = (x, dd = 0) => `${(100 * x).toFixed(dd)}%`;
const nm = (i) => P.name[i];
const wiki = (i, text) => `<a href="${esc(P.url[i])}" target="_blank" rel="noopener">${esc(text ?? nm(i))}</a>`;
const pairName = (p) => `${nm(p.a)} – ${nm(p.b)}`;
const pairWiki = (p) => `${wiki(p.a)} – ${wiki(p.b)}`;
const stat = (v, l) => `<div class="w4-stat"><span class="v">${v}</span><span class="l">${l}</span></div>`;
const list = (a) => (a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const swatch = (color, style = "") => `<span class="legend-swatch" style="background:${color};${style}"></span>`;
const PR = () => D.comparison.pr;
const pageIdx = (id) => P.id.indexOf(id);
const LIST_CUT = () => D.meta.params.listCut;
const TL = () => D.handLabels.textLabels;
const LL = () => D.handLabels.linkLabels;
const SHORT = { relationship: "relationship", list: "list", comic: "comic title", creator: "real person", alias: "alias", mention: "mention only", error: "NER error",
  pronoun: "pronoun", nonperson: "non-person", separate: "separate", absent: "absent" };
const reEsc = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// a sentence where one of the two names is directly followed by an issue number
const comicSentence = (sents) => sents.find((s) => [...s.ha, ...s.hb].some((n) => new RegExp(`${reEsc(n)}\\s?#\\s?\\d`).test(s.t)));
const weddingSentence = (sents) => sents.filter((s) => /wedding/i.test(s.t)).sort((x, y) => x.n - y.n)[0] ||
  sents.filter((s) => /marri/i.test(s.t) && !/not married/i.test(s.t)).sort((x, y) => x.n - y.n)[0] || sents[0];
function dirText(dir, a, b) {
  if (dir === "both") return "linked both ways";
  if (dir === "ab") return `${esc(nm(a))} → ${esc(nm(b))} only`;
  if (dir === "ba") return `${esc(nm(b))} → ${esc(nm(a))} only`;
  return "not linked either way";
}
const distText = (dd) => (dd < 0 ? "unreachable" : dd === 1 ? "distance 1" : `distance ${dd}`);
function onWidthChange(el, fn) {
  let last = el.clientWidth, t;
  new ResizeObserver(() => {
    const w = el.clientWidth;
    if (w === last) return;
    last = w;
    clearTimeout(t);
    t = setTimeout(fn, 80);
  }).observe(el);
}
function buttons(wrap, options, current, onPick) {
  wrap.insertAdjacentHTML("beforeend", options.map((o) =>
    `<button class="btn" type="button" data-k="${o.key}" aria-pressed="${o.key === current}">${esc(o.label)}</button>`).join(""));
  wrap.querySelectorAll("button").forEach((b) =>
    b.addEventListener("click", () => {
      wrap.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      onPick(b.dataset.k);
    })
  );
}
function prefersReduced() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
// Wrap every occurrence of the a-names and b-names in a sentence in <mark>.
function markNames(text, ha = [], hb = []) {
  const spans = [];
  const add = (names, cls) => {
    for (const n of names) {
      if (!n) continue;
      const re = new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
      let m;
      while ((m = re.exec(text))) {
        const s = m.index, e = s + m[0].length;
        if (!spans.some((x) => s < x.e && x.s < e)) spans.push({ s, e, cls });
      }
    }
  };
  add(ha, "w7-a");
  add(hb, "w7-b");
  spans.sort((x, y) => x.s - y.s);
  let out = "", at = 0;
  for (const x of spans) {
    out += esc(text.slice(at, x.s)) + `<mark class="${x.cls}">${esc(text.slice(x.s, x.e))}</mark>`;
    at = x.e;
  }
  return out + esc(text.slice(at));
}
const provTag = (prov) => (prov === "third" ? `<span class="w7-tag is-third">third-party page</span>` : `<span class="w7-tag">own page</span>`);
const nTag = (n) => `<span class="w7-tag${n >= LIST_CUT() ? " is-list" : ""}">${n} names${n >= LIST_CUT() ? " · list" : ""}</span>`;
function sentence(s) {
  return `<blockquote class="w6-quote"><cite>${wiki(s.p, `on ${nm(s.p)}`)}${provTag(s.prov)}${nTag(s.n)}</cite>${markNames(s.t, s.ha, s.hb)}</blockquote>`;
}

// lazily loaded evidence sentences + per-construction fates
let evidence = null, evLoading = null;
function loadEvidence() {
  if (!evLoading) {
    evLoading = fetch(new URL(`../../data/processed/${D.meta.evidenceFile}`, import.meta.url)).then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }).then((j) => (evidence = j));
    evLoading.catch(() => (evLoading = null));
  }
  return evLoading;
}

/* ---------------- summary ---------------- */
function renderSummary() {
  const pr = PR(), C = D.comparison, H = D.handLabels.text, B = D.build, I = D.instrument;
  const al = D.null.settings["all|kept"].bins, th = D.null.settings["third|kept"].bins;
  const third = H.byProv.third || {}, nThird = Object.values(third).reduce((s, x) => s + x, 0);
  const cas = D.robustness.casualties;
  $("wk7-asked").textContent =
    "If you build a Marvel network from the prose alone, two characters linked whenever they are named in the same sentence, how much " +
    "of the editors' hyperlink network do you get back? And are the edges that exist in only one of the two real relationships, or " +
    "artefacts of how the text is written and tagged?";
  $("wk7-did").textContent =
    `Re-ran our 7.8 spaCy pipeline (${I.model}) on all ${P.id.length} pages, mapped ${B.mapped} of them to a resolved entity, and compared ` +
    `sentence co-mention with the undirected Week 1 links on those ${B.mapped} pages: precision, recall, and the share linked at each ` +
    `co-mention weight against ${int(D.null.n)} degree-preserving rewirings. Every pair was split by where its sentences come from, and we read ` +
    `${H.n} unlinked pairs and ${D.handLabels.link.n} unlinked-in-text pairs by hand.`;
  $("wk7-found").textContent =
    `Mostly the same network, seen through a keyhole. ${pct(pr["all|kept"].precision)} of co-mentioned pairs are linked, against ` +
    `about ${pct(al[0].nullMean)} for a single shared sentence in the null; it climbs to ${pct(al[4].share)} at ${al[4].bin} sentences. Most ` +
    `of that agreement is a page naming a character it also links to. But sentences on a third page, where no link between the two could ` +
    `have been placed, still give ${pct(pr["third|kept"].precision)}. The prose finds only ${pct(pr["all|kept"].recall)} of the links, though.`;
  $("wk7-surprised").textContent =
    `How little the unlinked pairs from third-party pages hold: ${third.relationship || 0} of the ${nThird} we read describe the two characters ` +
    `actually interacting; ${third.list || 0} are rosters and team line-ups. And without our resolution rules, spaCy's PERSON spans alone ` +
    `erase every co-mention edge of ${cas.length} page subjects, including ${list(cas.slice(0, 4).map((c) => nm(c.i)))}, ` +
    `so the hook's own marriage would not be in the network at all.`;
  $("wk7-checklist").innerHTML =
    `7.13's checklist, where to find it: <strong>question</strong> §1 · <strong>representation</strong> sentence co-mention on the page subjects, §2 · ` +
    `<strong>one figure</strong> §3 · <strong>what surprised us</strong> §3 and §5 · <strong>what we checked in the text</strong> §5 · ` +
    `<strong>limitation</strong> §4 and §6.`;
  const ev = I.eval.resolved;
  $("wk7-instrument").innerHTML =
    `Unless a result says otherwise: spaCy ${esc(I.spacy)} with ${esc(I.model)}, one paragraph (a non-empty line) per document, <strong>sentence</strong> ` +
    `window, entities <strong>after the 7.8 resolution rules</strong>, nodes = entities with ≥ ${D.meta.params.minMentions} mentions, list sentences ` +
    `(≥ ${LIST_CUT()} names) kept, and the ${B.mapped} page subjects that map to an entity. Hyperlinks: the Week 1 network made undirected (a link either way ` +
    `counts), ${P.id.length} pages and ${int(D.meta.network.undirectedEdges)} edges. The instrument: P = ${f2(ev.precision)}, R = ${f2(ev.recall)} on ` +
    `${ev.gold} hand-labelled PERSON spans in ${I.goldSentences} sentences; optimistic, because the same sample was used to write the rules, and labelled by one annotator.`;
}

/* ---------------- 1. hook ---------------- */
function renderHook() {
  const bp = D.hook.bp, mk = D.hook.mk;
  const marriage = weddingSentence(bp.sents);
  const fused = mk.sents.find((s) => /Arachknight/.test(s.t)) || mk.sents[0];
  const comic = comicSentence(bp.sents);
  const real = mk.sents.filter((s) => /team/i.test(s.t));
  $("hook-lede").innerHTML =
    `Two sentences from the corpus. On the left, ${wiki(bp.a)} and ${wiki(bp.b)}, a marriage told across ${bp.pages.length} pages ` +
    `(${list(bp.pages.map((i) => nm(i)))}). On the right, ${wiki(mk.b)} and ${wiki(mk.a)}, named together in a list of characters ` +
    `fused by the Infinity Gems.`;
  $("hook-quotes").innerHTML = sentence(marriage) + sentence(fused);
  $("hook-question").innerHTML =
    `To a co-mention network both are the same thing: one more sentence on an edge. ${pairName(bp)} has ${bp.w} such sentences, most naming ` +
    `only ${bp.medN} characters, although even here ${comic ? `<em>“${esc(comic.t.slice(0, 60))}…”</em> uses Black Panther as the title of a comic` : "one sentence is about a comic, not the character"}. ` +
    `${pairName(mk)} has ${mk.w}, of which ${real.length} ${real.length === 1 ? "describes" : "describe"} the two teaming up. Both pairs are ` +
    `hyperlinked (${dirText(bp.dir, bp.a, bp.b)}; ${dirText(mk.dir, mk.a, mk.b)}). So the question for the whole corpus: <strong>when the prose ` +
    `puts two characters in one sentence, did the editors link them? And when they didn't, who is right?</strong>`;
}

/* ---------------- 2. build ---------------- */
function renderBuild() {
  const I = D.instrument, N = D.nets78, B = D.build, C = D.comparison;
  const sc = B.statusCounts, lost = P.id.length - B.mapped;
  $("build-lede").innerHTML =
    `The two networks only compare if they have the same nodes. The hyperlink network's nodes are the ${P.id.length} pages; the text network's ` +
    `are whatever names spaCy finds. Most of the work is the walk from one to the other, and each step drops something.`;
  const fam = Object.fromEntries(I.famous.map((f) => [f.name, f]));
  const steps = [
    { k: "Prose", v: int(I.sentences), l: `sentences in ${int(I.paragraphs)} paragraphs`, loss: "Wikipedia's link markup is gone: we can't see where on a page a link sits." },
    { k: "Spans", v: int(I.spans), l: `entity spans, ${int(I.labels.PERSON)} of them PERSON`, loss: `Codenames come out as ORG or GPE: <strong>Captain America is PERSON ${pct(fam["Captain America"].person)} of ${fam["Captain America"].n} times</strong>, Venom ${pct(fam.Venom.person)}.` },
    { k: "Person mentions", v: int(I.personMentions), l: "after the gazetteer, majority vote and drop list", loss: `Still R = ${f2(I.eval.resolved.recall)} on the gold spans; ${I.outcomes.missed} gold names get no span at all.` },
    { k: "Entities", v: int(I.entities), l: `resolved names (from ${int(I.names)}); ${int(N.sentence.nodes)} share a sentence and have ≥ ${D.meta.params.minMentions} mentions`, loss: "Bare first names stay ambiguous; one person under two names stays two nodes." },
    { k: "Page subjects", v: B.mapped, l: `of the ${P.id.length} pages map to one of those entities`, loss: `<strong>${lost} pages never become a node</strong>: ${sc["never a person"] || 0} names are never a person mention, ${sc["below threshold"] || 0} have fewer than ${D.meta.params.minMentions}, ${sc["version page"] || 0} are versions of another page.` },
    { k: "Edges", v: B.pagePairs, l: `pairs of page subjects share ≥ 1 sentence; ${int(B.hyperPairs)} pairs are hyperlinked`, loss: `${B.isolated} mapped pages share no sentence with any other page subject.` },
  ];
  $("build-strip").innerHTML = steps.map((s) => `<li><span class="k">${s.k}</span><span class="v">${s.v}</span><span class="l w4-lede-note">${s.l}</span><span class="loss">${s.loss}</span></li>`).join("");

  const rule = (r) => P.id.map((_, i) => i).filter((i) => P.rule[i] === r);
  const mant = rule("mantle page"), hold = rule("holder page"), vers = rule("version page");
  $("build-mantle").innerHTML =
    `<strong>The mantle rule, fixed before the figure.</strong> Several codenames belong to more than one character with a page. We map a shared ` +
    `codename to the page whose title is the codename with no holder in brackets, the mantle page (${list(mant.map((i) => `${esc(nm(i))} → <em>${esc(P.entity[i])}</em>`))}). ` +
    `A holder's page maps through the holder's name (${list(hold.map((i) => `${esc(P.id[i].replace(/_/g, " "))} → <em>${esc(P.entity[i])}</em>`))}), ` +
    `and on those ${hold.length} pages a bare first name now means the holder, not the codename (this one change moves the 7.8 sentence network ` +
    `from ${int(N.sentence.edges)} to ${int(B.sentence1.edges)} edges). Version pages never take the main character's name: ${list(vers.map((i) => esc(P.id[i].replace(/_/g, " "))))}. ` +
    `Three costs we accept: a holder page's own sentences that say the codename create an edge to the mantle page; <em>Gwen Stacy</em> as a holder name ` +
    `also catches Spider-Man's Gwen Stacy, who has no page of her own; and every "Human Torch" lands on Johnny Storm's page, including the android's ` +
    `(which is how Human Torch – Toro, the android's partner, becomes one of the heaviest unlinked pairs).`;

  const un = P.id.map((_, i) => i).filter((i) => P.status[i] !== "mapped")
    .sort((a, b) => P.status[a].localeCompare(P.status[b]) || P.hdeg[b] - P.hdeg[a]);
  const why = (i) => {
    if (P.status[i] === "version page") return "a version of another page's character";
    if (P.status[i] === "below threshold") return `${P.mentions[i]} person mention${P.mentions[i] === 1 ? "" : "s"}`;
    const L = P.labels[i] || {};
    const top = Object.entries(L).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(", ");
    return P.why[i] === "no span" ? "spaCy never returns the name as a span" : `typed ${top}`;
  };
  const wc = B.whyCounts;
  $("build-unmapped-summary").textContent = `The ${lost} pages that never become a node (they are not "pages with no co-mentions")`;
  $("build-unmapped").innerHTML =
    `<table class="data-table w6-table"><thead><tr><th>Page</th><th>Name looked for</th><th>Status</th><th>Why</th><th class="num">hyperlink degree</th></tr></thead><tbody>` +
    un.map((i) => `<tr><td>${wiki(i)}</td><td>${esc(P.entity[i] ?? "—")}</td><td>${esc(P.status[i])}</td><td>${esc(why(i))}</td><td class="num">${P.hdeg[i]}</td></tr>`).join("") +
    `</tbody></table><p class="chart-caption">Of the ${sc["never a person"] || 0} names that are never a person mention, ${wc["no span"] || 0} never come out as a span at all and the rest are ` +
    `typed as something else (${Object.entries(wc).filter(([k]) => k !== "no span").map(([k, v]) => `${k.replace("typed ", "")} ${v}`).join(", ")}). Single-word ` +
    `titles are not in the 7.8 gazetteer, so <em>Hercules</em> (mostly GPE) and <em>Shuri</em> (GPE) lose to the majority vote. Hyperlink degree: undirected, in the full Week 1 graph.</p>`;

  const cl = C.classes, own = (cl["own|linked"] || 0) + (cl["both|linked"] || 0), allLinked = pr("all|kept").both;
  $("build-prov").innerHTML =
    `Wikipedia editors put a link where a name is mentioned. "Page A names B" is therefore close to "A links to B" by construction, and ` +
    `agreement from that source proves little. So every co-mention pair is split by where its sentences sit: on <strong>one of the two pages' own ` +
    `articles</strong>, or on a <strong>third-party page</strong> (page C names both A and B). Only the second is an honest test, because a link ` +
    `between A and B can't have been placed on C. ${own} of the ${allLinked} pairs that are both co-mentioned and linked have at least one ` +
    `own-page sentence. The plainest text network, A–B whenever A's page mentions B at all, is the ceiling for "links sit on mentions": it ` +
    `recovers ${pct(C.mention.recall)} of the links at ${pct(C.mention.precision)} precision.`;
  function pr(k) { return PR()[k]; }
  const row = (lab, k, note = "") => {
    const r = pr(k);
    return `<tr><td>${lab}</td><td class="num">${int(r.pairs)}</td><td class="num">${int(r.both)}</td><td class="num">${pct(r.precision)}</td><td class="num">${pct(r.recall)}</td><td>${note}</td></tr>`;
  };
  const al = summary(PAIRS, "all|kept"), th = summary(PAIRS, "third|kept");
  $("build-pr").innerHTML =
    `<table class="data-table w6-table"><thead><tr><th>Text network (sentence window)</th><th class="num">pairs</th><th class="num">… also hyperlinked</th>` +
    `<th class="num">text precision</th><th class="num">text recall</th><th></th></tr></thead><tbody>` +
    row("all sentences", "all|kept", `recomputed here: ${pct(al.precision)}`) +
    row("own-page sentences only", "own|kept") +
    row("third-party pages only", "third|kept", `recomputed here: ${pct(th.precision)}`) +
    row("all sentences, list sentences dropped", "all|dropped") +
    row("third-party only, list sentences dropped", "third|dropped") +
    `<tr class="w5-group"><td>mention baseline: A's page mentions B anywhere</td><td class="num">${int(C.mention.pairs)}</td><td class="num">${int(C.mention.both)}</td>` +
    `<td class="num">${pct(C.mention.precision)}</td><td class="num">${pct(C.mention.recall)}</td><td>the ceiling, not a co-mention network</td></tr></tbody></table>`;
  $("build-pr-caption").textContent =
    `${D.build.mapped} page subjects; ${int(D.build.hyperPairs)} undirected hyperlink pairs among them (density ${pct(C.density, 1)}). Text precision = share of ` +
    `co-mentioned pairs that are hyperlinked either way; text recall = share of hyperlink pairs co-mentioned in at least one such sentence. ` +
    `${I.model}, sentence window, resolved entities, ≥ ${D.meta.params.minMentions} mentions. A pair can have both own-page and third-party sentences, so the two middle rows overlap.`;
}

/* ---------------- 3. hero ---------------- */
const hero = { prov: "all", lists: "kept", pinned: null };

function renderHero() {
  $("hero-lede").innerHTML =
    `One dot per pair of page subjects named in the same sentence at least once, placed by how many sentences they share (across). Dots ` +
    `in the top strip are hyperlinked, either direction; dots in the bottom strip are not. The line is the share hyperlinked in each bin. ` +
    `The boxes are the null: the same share after rewiring the link network ${int(D.null.n)} times with every page's degree kept (double-edge swaps, ` +
    `${D.null.swapsPerEdge} per edge, seed ${D.null.seed}). Spider-Man is co-mentioned with everyone and linked to everyone; the rewiring keeps that, so ` +
    `only what goes beyond degree shows up as a gap between line and box.`;
  buttons($("hero-prov"), [{ key: "all", label: "All pages" }, { key: "third", label: "Third-party pages only" }], hero.prov, (k) => { hero.prov = k; update(); });
  buttons($("hero-lists"), [{ key: "kept", label: "Kept" }, { key: "dropped", label: `Dropped (≥ ${LIST_CUT()} names)` }], hero.lists, (k) => { hero.lists = k; update(); });
  const ks = PAIRS.map((_, k) => k);
  const un = ks.filter((k) => !PAIRS[k].h), li = ks.filter((k) => PAIRS[k].h);
  const opt = (k) => `<option value="${k}">${esc(pairName(PAIRS[k]))} (${PAIRS[k].w})</option>`;
  $("hero-select").innerHTML = `<option value="">Choose…</option>` +
    `<optgroup label="Not hyperlinked (${un.length}), most sentences first">${un.map(opt).join("")}</optgroup>` +
    `<optgroup label="Hyperlinked (${li.length})">${li.map(opt).join("")}</optgroup>`;
  $("hero-select").addEventListener("change", (e) => e.target.value !== "" && pin(+e.target.value));
  update();
  onWidthChange($("hero-chart"), draw);
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1500));
  idle(() => loadEvidence().catch(() => {}));
}

const KEY = () => settingKey(hero.prov, hero.lists);

function pairReadout(p) {
  const key = KEY(), w = weightOf(p, key);
  const hand = p.hand ? ` · our reading: <strong>${esc(TL()[p.hand])}</strong>` : "";
  const head =
    `<strong>${pairWiki(p)}</strong> · <strong>${w}</strong> sentence${w === 1 ? "" : "s"} under this setting (all ${p.w}; own-page ${p.own}; third-party ${p.w3}; ` +
    `${p.nl} list sentence${p.nl === 1 ? "" : "s"}) · hyperlink: <strong>${dirText(p.dir, p.a, p.b)}</strong> (directed Week 1 links) · ${distText(p.d)} on the undirected graph` +
    `<br>Automatic flag: ${esc(SHORT[p.guess])}${hand}${p.note ? ` (${esc(p.note)})` : ""}`;
  return head;
}

function showEvidence(p, target) {
  const key = `${p.a}-${p.b}`;
  const render = () => {
    const ev = evidence.pairs[key];
    const shown = ev.s.filter((s) => hero.prov === "all" || s.prov === "third")
      .filter((s) => hero.lists === "kept" || s.n < LIST_CUT()).slice(0, Math.max(D.meta.params.maxEvidence, 4));
    const more = ev.n - ev.s.length;
    return `<div class="w7-sents">${shown.map(sentence).join("") || `<p class="w4-lede-note">No sentence of this pair passes the current setting.</p>`}</div>` +
      (more > 0 ? `<p class="w4-lede-note">${more} more sentence${more === 1 ? "" : "s"} not shipped (the page keeps ${ev.s.length} per pair).</p>` : "");
  };
  if (evidence) return render();
  loadEvidence().then(() => {
    if (hero.pinned != null && PAIRS[hero.pinned] === p) setReadout(target, pairReadout(p) + render());
  }).catch((e) => setReadout(target, pairReadout(p) + `<p class="w4-lede-note">Could not load the sentences (${esc(e.message)}).</p>`));
  return `<p class="w4-lede-note">Loading the sentences…</p>`;
}

function pin(k) {
  hero.pinned = k;
  if (!hero.entered && geo) {   // picked from the list before the chart was in view: draw it now
    hero.entered = true;
    paint(false);
  }
  const p = PAIRS[k];
  setReadout($("hero-readout"), pairReadout(p) + showEvidence(p, $("hero-readout")));
  d3.select("#hero-chart").selectAll("circle.w7-dot").attr("stroke", (q) => (q === k ? "#fff" : "none"));
  if ($("hero-select").value !== String(k)) $("hero-select").value = String(k);
}

function binReadout(i) {
  const key = KEY(), S = D.null.settings[key], b = S.bins[i], mine = binShares(PAIRS, key)[i];
  if (!b.n) return `<strong>${b.bin} sentences</strong>: no pairs under this setting.`;
  return `<strong>${b.bin} sentence${b.bin === "1" ? "" : "s"}</strong> (${settingLabel()}): ${mine.n} pairs, ${mine.linked} hyperlinked = <strong>${pct(mine.share)}</strong>. ` +
    `Rewired null: mean ${pct(b.nullMean)}, middle 95% ${pct(b.lo)}–${pct(b.hi)}; empirical p ≈ ${b.p} (the smallest ${int(D.null.n)} rewirings can give is ${(1 / (D.null.n + 1)).toFixed(3)}).`;
}
const settingLabel = () => `${hero.prov === "all" ? "all pages" : "third-party pages only"}, list sentences ${hero.lists}`;

// The hero is built once per width (draw) and then animated between settings
// (paint): dots glide to their new bin or shrink away, the share line, the null
// boxes and the labels tween. The first paint waits until the chart scrolls into
// view and plays an entrance. Under prefers-reduced-motion every duration is 0.
const DUR = () => (prefersReduced() ? 0 : 750);
let geo = null; // scales and layers of the current hero SVG

function draw() {
  const el = $("hero-chart");
  el.innerHTML = "";
  const S = D.null.settings[KEY()];
  const W = Math.max(300, el.clientWidth), narrow = W < 560;
  const strip = narrow ? 46 : 58, gap = 14, Hm = narrow ? 230 : 280, M = { l: 44, r: 10, t: 22, b: 54 };
  const top1 = M.t, top2 = top1 + strip + gap, top3 = top2 + Hm + gap, Htot = top3 + strip + M.b;
  const bins = S.bins.map((b) => b.bin);
  const x = d3.scaleBand().domain(bins).range([M.l, W - M.r]).paddingInner(0.14);
  const bw = x.bandwidth(), cx = (i) => x(bins[i]) + bw / 2;
  const y = d3.scaleLinear().domain([0, 1]).range([top2 + Hm, top2]);
  const svg = d3.select(el).append("svg").attr("width", W).attr("height", Htot).attr("viewBox", `0 0 ${W} ${Htot}`);

  svg.append("rect").attr("x", M.l).attr("y", top1).attr("width", W - M.l - M.r).attr("height", strip).attr("fill", "rgba(55,230,255,0.05)");
  svg.append("rect").attr("x", M.l).attr("y", top3).attr("width", W - M.l - M.r).attr("height", strip).attr("fill", "rgba(255,61,104,0.05)");
  svg.append("text").attr("x", M.l + 4).attr("y", top1 - 6).attr("font-size", 11).text("hyperlinked (either direction)");
  svg.append("text").attr("x", M.l + 4).attr("y", top3 + strip + 14).attr("font-size", 11).text("not hyperlinked");
  svg.append("g").attr("class", "grid").attr("transform", `translate(${M.l},0)`)
    .call(d3.axisLeft(y).ticks(5).tickSize(-(W - M.l - M.r)).tickFormat("")).call((g) => g.select(".domain").remove());
  svg.append("g").attr("class", "axis").attr("transform", `translate(${M.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(d3.format(".0%")));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${top3 + strip + 18})`).call(d3.axisBottom(x).tickSize(0)).call((g) => g.select(".domain").remove());
  svg.append("text").attr("transform", `translate(11,${top2 + Hm / 2}) rotate(-90)`).attr("text-anchor", "middle").text("share hyperlinked");
  svg.append("text").attr("x", W - M.r).attr("y", Htot - 4).attr("text-anchor", "end").attr("font-size", 11)
    .text(narrow ? "sentences shared (weight)" : "co-mention weight: sentences that name both pages' subjects");

  const g = {
    bands: svg.append("g"), means: svg.append("g"), dots: svg.append("g"),
    line: svg.append("path").attr("class", "w7-line").attr("fill", "none").attr("stroke", C_LINE).attr("stroke-width", 2.4),
    bins: svg.append("g"), labs: svg.append("g"),
  };
  geo = { W, narrow, strip, top1, top3, bins, x, bw, cx, y, bandW: bw * 0.46, g, shown: false };
  // the entrance plays once, when the chart first scrolls into view; resizes repaint without it
  if (hero.entered) paint(false);
  else {
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      hero.entered = true;
      paint(false, true);
    }, { threshold: 0.25 });
    io.observe(el);
  }
}

function paint(animate, entrance = false) {
  if (!geo) return;
  const { narrow, strip, top1, top3, bins, bw, cx, y, bandW, g } = geo;
  const key = KEY(), S = D.null.settings[key], dur = animate || entrance ? DUR() : 0;
  const tr = (sel, delay = 0) => sel.transition().duration(dur).delay(delay).ease(d3.easeCubicInOut);

  // null boxes and means, keyed by bin, so they slide to their new range
  const bandData = S.bins.map((b, i) => ({ ...b, i }));
  g.bands.selectAll("rect").data(bandData, (b) => b.i).join((en) => en.append("rect")
    .attr("x", (b) => cx(b.i) - bandW / 2).attr("width", bandW).attr("y", y(0)).attr("height", 0)
    .attr("fill", C_NULL).attr("fill-opacity", 0.22).attr("stroke", C_NULL).attr("stroke-opacity", 0.6))
    .call((s) => tr(s, entrance ? 150 : 0).attr("y", (b) => (b.n ? y(b.hi) : y(0))).attr("height", (b) => (b.n ? Math.max(1, y(b.lo) - y(b.hi)) : 0))
      .attr("opacity", (b) => (b.n ? 1 : 0)));
  g.means.selectAll("line").data(bandData, (b) => b.i).join((en) => en.append("line")
    .attr("x1", (b) => cx(b.i) - bandW / 2).attr("x2", (b) => cx(b.i) + bandW / 2).attr("y1", y(0)).attr("y2", y(0))
    .attr("stroke", C_NULL).attr("stroke-width", 2))
    .call((s) => tr(s, entrance ? 150 : 0).attr("y1", (b) => y(b.nullMean || 0)).attr("y2", (b) => y(b.nullMean || 0)).attr("opacity", (b) => (b.n ? 1 : 0)));

  // dots, keyed by pair: they glide to their new bin, new ones grow in, dropped ones shrink away
  const r = narrow ? 3 : 3.6;
  const vis = PAIRS.map((_, k) => k).filter((k) => weightOf(PAIRS[k], key) > 0);
  const dx = (k) => cx(binOf(weightOf(PAIRS[k], key))) + jitter(PAIRS[k].a, PAIRS[k].b) * bw * 0.86;
  const dy = (k) => (PAIRS[k].h ? top1 : top3) + strip / 2 + jitter(PAIRS[k].b + 7, PAIRS[k].a + 3) * (strip - 10);
  const describe = (k) => {
    const p = PAIRS[k];
    return `<strong>${esc(pairName(p))}</strong><br>${weightOf(p, KEY())} sentence(s) · ${p.h ? "hyperlinked" : "not hyperlinked"}${p.hand ? `<br>our reading: ${esc(TL()[p.hand])}` : ""}`;
  };
  const stagger = (k) => (entrance ? 250 + binOf(weightOf(PAIRS[k], key)) * 90 + (k % 40) * 4 : 0);
  g.dots.selectAll("circle.w7-dot").data(vis, (k) => k).join(
    (en) => en.append("circle").attr("class", "w7-dot").attr("cx", dx).attr("cy", dy).attr("r", 0)
      .attr("fill", (k) => (PAIRS[k].h ? C_LINK : C_NO)).attr("fill-opacity", 0.55).attr("stroke-width", 2)
      .call(bindTip, describe, { onShow: (e, k) => pin(k) })
      .call((s) => s.transition().duration(dur).delay(stagger).attr("r", r)),
    (up) => up.call((s) => tr(s).attr("cx", dx).attr("cy", dy).attr("r", r)),
    (ex) => ex.call((s) => s.transition().duration(dur / 2).attr("r", 0).remove()))
    .attr("stroke", (k) => (k === hero.pinned ? "#fff" : "none"));

  // the observed share: the line morphs, the bin points and labels slide
  const mine = binShares(PAIRS, key);
  const pts = mine.map((m, i) => ({ i, share: m.share })).filter((m) => m.share != null);
  const line = d3.line().x((m) => cx(m.i)).y((m) => y(m.share));
  if (entrance && dur) {
    g.line.datum(pts).attr("d", line);
    const len = g.line.node().getTotalLength();
    g.line.attr("stroke-dasharray", `${len} ${len}`).attr("stroke-dashoffset", len)
      .transition().delay(500).duration(dur * 1.4).ease(d3.easeCubicOut).attr("stroke-dashoffset", 0)
      .on("end", function () { d3.select(this).attr("stroke-dasharray", null); });
  } else if (g.line.attr("d") && pts.length === g.line.datum().length) {
    tr(g.line.datum(pts)).attr("d", line);
  } else {
    g.line.datum(pts).attr("d", line);
  }
  const binDelay = (m) => (entrance ? 500 + m.i * 160 : 0);
  g.bins.selectAll("circle").data(pts, (m) => m.i).join(
    (en) => en.append("circle").attr("class", "w7-bin").attr("cx", (m) => cx(m.i)).attr("cy", (m) => y(m.share)).attr("r", 0)
      .attr("fill", C_LINE).attr("stroke", "#0b1020").attr("stroke-width", 1.5).attr("tabindex", 0).attr("role", "button")
      .call(bindTip, (m) => binReadout(m.i), { onShow: (e, m) => setReadout($("hero-bin-readout"), binReadout(m.i)) })
      .call((s) => s.transition().duration(dur).delay(binDelay).attr("r", 6)),
    (up) => up.call((s) => tr(s).attr("cy", (m) => y(m.share))),
    (ex) => ex.remove())
    .attr("aria-label", (m) => `${bins[m.i]} sentences: ${pct(m.share)} hyperlinked, null ${pct(S.bins[m.i].nullMean)}`);
  const last = bins.length - 1;
  g.labs.selectAll("text").data(pts, (m) => m.i).join(
    (en) => en.append("text").attr("x", (m) => cx(m.i) + (m.i === last ? -9 : 9)).attr("text-anchor", (m) => (m.i === last ? "end" : "start"))
      .attr("y", (m) => y(m.share) - 8).attr("font-size", 11).attr("fill", C_LINE).attr("pointer-events", "none").attr("opacity", 0)
      .call((s) => s.transition().duration(dur).delay(binDelay).attr("opacity", 1)),
    (up) => up.call((s) => tr(s).attr("y", (m) => y(m.share) - 8)),
    (ex) => ex.remove())
    .text((m) => pct(m.share));
}

function update() {
  if (!geo || geo.W !== Math.max(300, $("hero-chart").clientWidth)) draw();
  else paint(true);
  if (hero.pinned != null) pin(hero.pinned);
  const key = KEY(), S = D.null.settings[key], sm = summary(PAIRS, key);
  setReadout($("hero-bin-readout"),
    `<strong>${settingLabel()}</strong>: ${sm.pairs} pairs, ${pct(sm.precision)} hyperlinked overall. ` + S.bins.map((b, i) => `${b.bin}: ${b.n ? `${pct(b.share)} vs null ${pct(b.lo)}–${pct(b.hi)}` : "—"}`).join(" · "));
  $("hero-legend").innerHTML =
    `<span class="legend-chip">${swatch(C_LINK)} pair hyperlinked</span><span class="legend-chip">${swatch(C_NO)} not hyperlinked</span>` +
    `<span class="legend-chip">${swatch(C_LINE, "border-radius:2px")} share hyperlinked</span>` +
    `<span class="legend-chip">${swatch(C_NULL, "border-radius:2px;opacity:0.7")} rewired null: middle 95% and mean</span>`;
  const I = D.instrument;
  $("hero-caption").textContent =
    `Corpus: all ${P.id.length} pages of marvel_pages.zip. NER: spaCy ${I.spacy}, ${I.model}, one paragraph per document; sentence window; entities after the 7.8 ` +
    `resolution rules, ≥ ${D.meta.params.minMentions} mentions. Node set: the ${D.build.mapped} page subjects that map to an entity (mantle rule in §2). ` +
    `Now showing: ${settingLabel()} (a list sentence names ≥ ${LIST_CUT()} entities), ${sm.pairs} pairs. Hyperlinks: Week 1 network, undirected, all ` +
    `${P.id.length} pages. Null: ${int(D.null.n)} double-edge-swap rewirings of that undirected graph (${D.null.swapsPerEdge} swaps per edge, seed ${D.null.seed}, ` +
    `every degree kept), the same share computed on the same pairs; boxes = 2.5th–97.5th percentile, line = mean. Dots are jittered inside their bin.`;
}

function renderVerdict() {
  const S = D.null.settings, a = S["all|kept"].bins, t = S["third|kept"].bins, pr = PR();
  const cells = Object.entries(S).flatMap(([k, s]) => s.bins.filter((b) => b.n).map((b) => ({ k, b })));
  const over = cells.filter((c) => c.b.share > c.b.hi), under = cells.filter((c) => c.b.share <= c.b.hi);
  const smallest = Object.entries(S).flatMap(([k, s]) => s.bins.filter((b) => b.n).map((b) => ({ k, b }))).sort((x, y) => x.b.n - y.b.n)[0];
  $("hero-verdict").innerHTML =
    `<p><strong>Co-mention is a strong signal of a link, and it is not just degree.</strong> A single shared sentence puts a pair's chance of being ` +
    `hyperlinked at ${pct(a[0].share)}, against ${pct(a[0].nullMean)} in the rewired networks (middle 95%: ${pct(a[0].lo)}–${pct(a[0].hi)}). At ` +
    `${a[2].bin} sentences it is ${pct(a[2].share)} against ${pct(a[2].nullMean)}, and at ${a[4].bin} it is ${pct(a[4].share)}. The null rises with weight ` +
    `too, because heavy pairs involve hubs, but the line sits above the top of the null box in ${over.length} of the ${cells.length} bins across the four ` +
    `settings${under.length ? `; the exception${under.length > 1 ? "s are" : " is"} ${list(under.map((c) => `${c.b.bin} sentences, ${c.k.replace("|", ", lists ")} (${c.b.n} pairs, all linked, null box reaching ${pct(c.b.hi)})`))}` : ""}.</p>` +
    `<p><strong>The circularity guard.</strong> Restrict to sentences on third-party pages and the agreement drops, from ${pct(pr["all|kept"].precision)} to ` +
    `${pct(pr["third|kept"].precision)} overall and from ${pct(a[0].share)} to ${pct(t[0].share)} for a single sentence, but the line stays far from the ` +
    `null (${pct(t[0].nullMean)} at one sentence). Own-page sentences alone give ${pct(pr["own|kept"].precision)}: that part is the link network read back. ` +
    `The third-party part is not, and it still says two characters named together by a third page's editors are usually linked by their own.</p>` +
    `<p><strong>Lists don't change the verdict.</strong> Dropping every sentence that names ≥ ${LIST_CUT()} entities lifts precision a little ` +
    `(${pct(pr["all|kept"].precision)} → ${pct(pr["all|dropped"].precision)}; third-party ${pct(pr["third|kept"].precision)} → ${pct(pr["third|dropped"].precision)}) ` +
    `and costs some recall. The thinnest cell is ${smallest.b.bin} sentences under ${smallest.k.replace("|", ", lists ")}, ${smallest.b.n} pairs (p ≈ ${smallest.b.p}).</p>` +
    `<p><strong>Recall is the weak side.</strong> Co-mention recovers ${pct(pr["all|kept"].recall)} of the ${int(pr["all|kept"].hyper)} links between page subjects, and ` +
    `third-party sentences only ${pct(pr["third|kept"].recall)}. Even the mention baseline, which needs no shared sentence, stops at ${pct(D.comparison.mention.recall)}.</p>`;

  const T = D.comparison.textOnly, L = D.comparison.linkOnly, H = D.handLabels;
  const tp = H.text.byProv, sumv = (o) => Object.values(o || {}).reduce((s, x) => s + x, 0);
  const lc = H.link.counts;
  $("hero-only").innerHTML =
    `<p><strong>Text-only pairs</strong> (co-mentioned, never linked): ${T.n}. ${T.survivesNoList} survive dropping list sentences. By provenance, ` +
    `${T.own} come only from one of the two pages' own articles, ${T.third} only from third-party pages and ${T.both} from both. We read ${H.text.n} of them, ` +
    `drawn with seed ${H.seed} (§5): ${H.text.counts.relationship || 0} describe a relationship the editors didn't link. That rate depends on where the sentence ` +
    `sits: ${tp.own?.relationship || 0} of ${sumv(tp.own)} own-page pairs, ${tp.both?.relationship || 0} of ${sumv(tp.both)} with both kinds of sentence, but ` +
    `${tp.third?.relationship || 0} of ${sumv(tp.third)} third-party-only pairs, where ${tp.third?.list || 0} are rosters and line-ups.</p>` +
    `<p><strong>Link-only pairs</strong> (linked, never named in one sentence): ${int(L.n)}. In ${int(L.mentioned)} of them at least one page does mention the other ` +
    `character somewhere, just never in a sentence with the subject's name; in ${int(L.notMentioned)} neither page has a person mention of the other. ` +
    `Reading ${H.link.n} of them: ${lc.pronoun || 0} refer to the subject only as "she", "he" or "the character", ${lc.nonperson || 0} lose a name to an ORG or GPE tag, ` +
    `${lc.separate || 0} name the two in separate places, and ${lc.absent || 0} have no support in the plain text at all (presumably an infobox, navbox or "See also" link, which the zip doesn't keep).</p>`;
}

/* ---------------- 4. robustness ---------------- */
function renderRobust() {
  const R = D.robustness.rows, I = D.instrument;
  $("robust-lede").innerHTML =
    `One table, one row per construction choice, each changed alone from the spine. Each row maps the pages again, so its node set can ` +
    `differ, and the column of mapped pages says by how much. The last column counts pairs that change fate: both, text only, link only, ` +
    `neither, or a page that isn't mapped.`;
  const fateWord = { both: "both", text: "text only", link: "link only", none: "neither", unmapped: "unmapped" };
  const moves = (r) => Object.entries(r.moves).sort((x, y) => y[1] - x[1]).slice(0, 3)
    .map(([k, v]) => `${v} ${k.split(">").map((f) => fateWord[f]).join(" → ")}`).join("; ");
  $("robust-table").innerHTML =
    `<table class="data-table w6-table"><thead><tr><th>Construction</th><th class="num">pages mapped</th><th class="num">pairs</th>` +
    `<th class="num">precision, all / third-party</th><th class="num">recall, all / third-party</th><th class="num">text-only pairs</th>` +
    `<th class="num">mapped pages with no edge</th><th>largest fate changes vs the spine</th></tr></thead><tbody>` +
    R.map((r) => `<tr${r.key === "spine" ? ' class="w5-group"' : ""}><td>${esc(r.label)}</td><td class="num">${r.mapped}</td><td class="num">${int(r.pairs)}</td>` +
      `<td class="num">${pct(r.precision)} / ${pct(r.precision3)}</td><td class="num">${pct(r.recall)} / ${pct(r.recall3)}</td><td class="num">${r.textOnly}</td>` +
      `<td class="num">${r.isolated}</td><td>${r.key === "spine" ? "—" : esc(moves(r))}</td></tr>`).join("") + `</tbody></table>`;
  $("robust-caption").textContent =
    `Spine: ${R[0].label}, ${I.model}. Precision and recall as in §2, each row on its own mapped pages and their hyperlink pairs (undirected Week 1 graph). ` +
    `"Raw spaCy PERSON spans only": no gazetteer, no majority vote, no drop list, no alias table, no page-local rule; a page maps if its exact title name ` +
    `is a PERSON span ≥ ${D.meta.params.minMentions} times. Fate changes are counted over every pair that is co-mentioned or linked under any row.`;
  const row = (k) => R.find((r) => r.key === k);
  const pa = row("paragraph"), raw = row("raw"), t1 = row("thr1"), nl = row("nolist"), sp = row("spine");
  const cas = D.robustness.casualties;
  const named = (r) => r.named.map((q) => `${esc(nm(q.a))} – ${esc(nm(q.b))}`);
  $("robust-text").innerHTML =
    `<p><strong>Window.</strong> The paragraph window finds more of the links (recall ${pct(sp.recall)} → ${pct(pa.recall)}) and pays for it in precision ` +
    `(${pct(sp.precision)} → ${pct(pa.precision)}; third-party ${pct(sp.precision3)} → ${pct(pa.precision3)}). Text-only pairs double (${sp.textOnly} → ${pa.textOnly}). ` +
    `Same trade as in 7.8: a wider window, more edges, a smaller share of them confirmed.</p>` +
    `<p><strong>Instrument.</strong> This is where the codename failure becomes a network fact. With raw PERSON spans only ${raw.mapped} pages map, and ` +
    `<strong>${cas.length} page subjects that have co-mention edges in the spine have none at all</strong>: ` +
    `${list(cas.slice(0, 10).map((c) => `${esc(nm(c.i))} (${c.tdeg} edges; spaCy calls the name ${c.top ?? "nothing"} ${c.n ? pct(1 - c.person / c.n) : ""}${c.n ? " of the time" : ""})`))}. ` +
    `The resolution rules give them back. Raw precision looks better (${pct(raw.precision)}) because the survivors are the characters known by a real name. ` +
    `${named(raw).length} of the pairs this post names change fate here, most of them to "unmapped", among them ${list(named(raw).slice(0, 4))}.</p>` +
    `<p><strong>Node threshold.</strong> Lowering it to one mention maps ${t1.mapped - sp.mapped} more pages, but they bring links, not sentences: recall falls ` +
    `to ${pct(t1.recall)} and precision barely moves (${pct(t1.precision)}). <strong>List sentences.</strong> Dropping them removes ${sp.textOnly - nl.textOnly} text-only pairs ` +
    `${named(nl).length ? `(among the pairs we name: ${list(named(nl))})` : ""} and leaves the hero's shape unchanged.</p>`;
  const ev = I.eval;
  $("robust-instrument").innerHTML =
    `<strong>The instrument's error, next to the numbers it produces.</strong> After the rules, P = ${f2(ev.resolved.precision)} and R = ${f2(ev.resolved.recall)} ` +
    `(±${f2(I.recallHalfWidth)} for recall at 95%) on ${ev.resolved.gold} PERSON spans in ${I.goldSentences} sentences: optimistic, because the drop list and part ` +
    `of the gazetteer were written after seeing errors on the same sample, and labelled by one annotator (Claude, before any model output was seen; not ` +
    `checked blind by the group). The model alone gets P = ${f2(ev.raw.precision)}, R = ${f2(ev.raw.recall)}. A recall of ${f2(ev.resolved.recall)} per mention ` +
    `is not ${f2(ev.resolved.recall)} per edge. An edge needs only one co-mention among many, so heavy edges survive missed mentions, which is part of why ` +
    `the share hyperlinked climbs with weight. The losses are concentrated where it matters: a codename that is never tagged loses every edge, and ` +
    `missed mentions push light pairs from weight 1 to weight 0, from "text-only" to nothing, or from "both" to "link-only".`;
}

/* ---------------- 5. honesty ---------------- */
function renderHonesty() {
  const H = D.handLabels, p = D.meta.params;
  $("honesty-lede").innerHTML =
    `Before trusting any flag we read a sample, drawn with seed ${H.seed}: ${H.text.n} text-only pairs and ${H.link.n} link-only pairs. The text-only pairs ` +
    `were read from a sheet that showed only the two names and their sentences, shuffled, with no link status, provenance, source page, ` +
    `entity count or flag. The labels and a one-line reason for each are in <code>data/raw/week7_edge_labels.tsv</code>. They were written ` +
    `by Claude, the AI assistant on this project, and not checked blind by the group. Then we compared them with what the code would ` +
    `have guessed: a list sentence (≥ ${p.listCut} names, in at least half the pair's sentences), a comic title (<code>#</code> + digit or ` +
    `"(vol." right after a name, same rule), a real person (a member of the 7.8 creators' community) and an alias (in the alias table, a mantle ` +
    `and its holder, or one name inside the other).`;
  const tbl = (order, labels, cross, hand) => {
    const ct = crossTab(hand, order);
    const used = order.filter((g) => order.some((h) => ct[h][g] > 0) || order.some((h) => cross[h][g] > 0));
    const rows = order.filter((h) => used.some((g) => ct[h][g] > 0));
    return `<table class="data-table w6-table w5-honesty"><thead><tr><th>Our reading ↓ / code's guess →</th>${used.map((g) => `<th class="num">${esc(SHORT[g])}</th>`).join("")}</tr></thead><tbody>` +
      rows.map((h) => `<tr><td>${esc(labels[h])}</td>${used.map((g) => `<td class="num"${h === g ? ' style="color:var(--ok)"' : ""}>${ct[h][g] || ""}</td>`).join("")}</tr>`).join("") + `</tbody></table>`;
  };
  const textRows = PAIRS.filter((q) => q.hand).map((q) => ({ hand: q.hand, guess: q.guess }));
  $("honesty-text").innerHTML = tbl(Object.keys(TL()), TL(), H.text.cross, textRows);
  $("honesty-text-caption").textContent =
    `${H.text.n} text-only pairs (seed ${H.seed}). Code and reading agree on ${H.text.agree} (green diagonal). The code has no "mention without interaction" or "error" ` +
    `category, so those pairs can only be wrong.`;
  $("honesty-link").innerHTML = tbl(Object.keys(LL()), LL(), H.link.cross, H.link.rows);
  $("honesty-link-caption").textContent =
    `${H.link.n} link-only pairs (seed ${H.seed}). The code's guess: no name of the other page in either text → "absent"; named but never a person mention → ` +
    `"non-person"; otherwise "pronoun" if a sentence has he/she/his/her/they, else "separate". Agreement ${H.link.agree} of ${H.link.n}.`;

  const pickT = (re) => H.text.disagree.find((x) => re.test(x.note));
  const cases = [];
  const caseHtml = (title, pair, guessLab, readLab, why, sents) =>
    `<div class="w6-case"><h3>${title}: ${pairWiki(pair)}</h3>` +
    `<div class="w7-verdicts"><span class="code">code: ${esc(guessLab)}</span><span class="text">the text: ${esc(readLab)}</span></div>` +
    `<div class="w6-quotes">${sents.map(sentence).join("")}</div><p class="section-lede">${why}</p></div>`;
  const roster = pickT(/roster of four/);
  if (roster) cases.push(caseHtml("A roster too short to be a list", roster, TL()[roster.guess], TL()[roster.hand],
    `The resolver counts only ${roster.sents[0].n} entities in this sentence (the other members never become person entities), under the cutoff of ` +
    `${p.listCut}, so the code calls it a relationship. It is a membership list, and the cutoff we fixed in 7.8 cannot see it. Of the ${H.text.counts.list || 0} pairs we read as lists, the code caught ${H.text.cross.list.list}.`, roster.sents.slice(0, 1)));
  const storm = pickT(/Storm of the Fantastic Four/);
  if (storm) cases.push(caseHtml("The Week 6 namesake again", storm, TL()[storm.guess], TL()[storm.hand],
    `On the Human Torch's page "Storm" is a Storm of the Fantastic Four, not Ororo Munroe. The 7.8 alias table merges <em>Ororo Munroe</em> into ` +
    `<em>Storm</em> and nothing tells this Storm apart, so the sentence becomes an edge between two pages that have nothing to do with each other. Last week's ` +
    `surname trap, now inside the entity resolver.`, storm.sents.slice(0, 1)));
  const cre = H.text.disagree.find((x) => x.guess === "creator");
  if (cre) {
    const cp = D.build.creatorPages.map((i) => nm(i));
    cases.push(caseHtml("A flag that misfires on whole pages", cre, TL()[cre.guess], TL()[cre.hand],
      `The "real person" flag uses membership of the 7.8 creators' community, and ${cp.length} page subjects sit in it because their pages are mostly ` +
      `publication history (${list(cp.slice(0, 6).map(esc))}, …). So a fight is flagged as a creator credit. The community is a fact about the page, not about the sentence.`,
      cre.sents.slice(0, 1)));
  }
  const bp = D.hook.bp, mk = D.hook.mk;
  const comic = comicSentence(bp.sents);
  const marriage = weddingSentence(bp.sents);
  if (comic && marriage) cases.push(caseHtml("A real edge carrying a comic title", { a: bp.a, b: bp.b }, "relationship (1 comic-title sentence out of " + bp.w + ")", "relationship, with one sentence that isn't",
    `The strongest real relationship in the hook is also impure: in the second sentence <em>Black Panther</em> is a comic series, not the character. ` +
    `The comic-title flag fires on it (${bp.sents.filter((s) => comicSentence([s])).length} of the ${bp.sents.length} sentences shipped here), but the majority rule leaves the ` +
    `pair a relationship, which is right; it just means the weight of ${bp.w} counts sentences about a comic too.`,
    [marriage, comic]));
  const team = mk.sents.find((s) => /teaming/i.test(s.t)), fused = mk.sents.find((s) => /Arachknight/.test(s.t));
  if (team && fused) cases.push(caseHtml("One team-up hidden among artefacts", { a: mk.a, b: mk.b }, "relationship (weight " + mk.w + ", linked)", "one relationship sentence out of " + mk.w,
    `The pair is hyperlinked and has ${mk.w} sentences, so every automatic view calls it a solid edge. Read them and one describes the two teaming up; the rest are the ` +
    `fused-character list, an issue list, a story published in <em>Spectacular Spider-Man</em>, and Moon Knight's personalities imitating Spider-Man.`,
    [team, fused]));
  const lo = H.link.rows.find((r) => r.hand !== r.guess && r.hand === "nonperson" && r.ev.some((e) => e.s.length));
  if (lo) {
    const s0 = lo.ev.find((e) => e.s.length);
    const sents = s0.s.slice(0, 1).map((s) => ({ p: s0.p, n: 0, prov: "own", t: s.text, ha: s.hl, hb: [] }));
    cases.push(`<div class="w6-case"><h3>A link the text does support: ${pairWiki(lo)}</h3>` +
      `<div class="w7-verdicts"><span class="code">code: ${esc(LL()[lo.guess])}</span><span class="text">the text: ${esc(LL()[lo.hand])}</span></div>` +
      `<div class="w7-sents">${sents.map((s) => `<blockquote class="w6-quote"><cite>${wiki(s.p, `on ${nm(s.p)}`)}</cite>${markNames(s.t, s.ha)}</blockquote>`).join("")}</div>` +
      `<p class="section-lede">${esc(lo.note)}. Both names are right there; the subject's name was tagged as something other than a person, so the sentence never became a co-mention.</p></div>`);
  }
  $("honesty-cases").innerHTML = cases.join("");
  $("honesty-rule").innerHTML =
    `<strong>The rule this leaves us with.</strong> An edge weight counts sentences, not relationships. Read the sentences behind an edge before you ` +
    `believe it, and count the names in each one. The flags agree with our reading on ${H.text.agree} of ${H.text.n} text-only pairs and ${H.link.agree} of ` +
    `${H.link.n} link-only pairs: good enough to sort a list, not to label an edge. Where they disagreed the text won, and we did not tune the flags until they agreed.`;
}

/* ---------------- 6. conclusions + LLM ---------------- */
function renderConclusions() {
  const pr = PR(), a = D.null.settings["all|kept"].bins, t = D.null.settings["third|kept"].bins, H = D.handLabels, B = D.build;
  const tp = H.text.byProv.third || {}, nT = Object.values(tp).reduce((s, x) => s + x, 0);
  const lostTop = P.id.map((_, i) => i).filter((i) => P.status[i] === "never a person" && P.why[i] !== "no span")
    .sort((x, y) => P.hdeg[y] - P.hdeg[x]).slice(0, 4);
  $("concl-body").innerHTML =
    `<p><strong>What we can conclude.</strong> On the ${B.mapped} Marvel pages whose subject spaCy and our rules can find, two characters named in the same ` +
    `sentence are usually hyperlinked (${pct(pr["all|kept"].precision)}), far more often than a degree-preserving rewiring of the links would give, at every ` +
    `co-mention weight. Most of that agreement comes from a page naming a character it also links to, which proves little. But it survives the circularity ` +
    `guard: sentences on third-party pages give ${pct(pr["third|kept"].precision)} against a null of about ${pct(t[0].nullMean)}. The prose network is mostly ` +
    `the link network, partially redrawn: it recovers ${pct(pr["all|kept"].recall)} of the links, and what it adds from third-party pages is mostly rosters ` +
    `(${tp.list || 0} of ${nT} we read).</p>` +
    `<p><strong>What we can't.</strong> That an unlinked relationship is a mistake by the editors: we read sentences, not the editors' reasons, and a link in this ` +
    `network is a choice inside one 303-page category. That our hand labels are the truth: one reader, not blind-checked, ${H.text.n + H.link.n} pairs. That ` +
    `the instrument is validated: P and R come from ${D.instrument.goldSentences} sentences labelled by the same annotator whose errors shaped the rules. ` +
    `And the main limitation: <strong>the node set is chosen by the instrument</strong>. ${P.id.length - B.mapped} of ${P.id.length} pages never become a node, ` +
    `and they are not a random sample: they are the characters known by a codename spaCy reads as an organisation, a place or a product (${list(lostTop.map((i) => esc(nm(i))))}). Every number here is about the characters the model can see. Who is present in the data, §7 asks; here the model decides.</p>` +
    `<p><strong>Bottom line.</strong> Named together, mostly linked already. The prose rebuilds the link network where it is dense and the names are tagged, and ` +
    `the rest of what it finds is lists. An edge weight counts sentences, not relationships.</p>`;
  $("next-week").innerHTML =
    `<strong>With another week.</strong> We'd hand-label a fresh NER sample the rules were never tuned on, and label it blind with a second group member, so the ` +
    `P and R next to every number would stop being optimistic. Then we'd apply 7.8's sentiment-on-edges idea only to the text-only pairs read as relationships, ` +
    `to see whether the relationships editors leave unlinked are disproportionately enemies.`;

  const show = (x) => (Array.isArray(x) ? x.join(" / ") : typeof x === "number" ? (Number.isInteger(x) ? int(x) : x) : x);
  $("sanity-table").innerHTML =
    `<table class="data-table"><thead><tr><th>Quantity</th><th>This pipeline (week7.json)</th><th>week7_exercises.ipynb, 7.8</th><th>Match</th></tr></thead><tbody>` +
    D.sanity.map((s) => `<tr><td>${esc(s.what)}</td><td>${esc(show(s.ours))}</td><td>${esc(show(s.notebook))}</td><td>${s.ok ? "yes" : "<strong>no</strong>"}</td></tr>`).join("") +
    `</tbody></table>`;
  const rc = D.meta.rawCheck, an = D.null.analytic, lk = D.checks.links, mc = B.mapChecks;
  const dir = (c) => `${esc(c.a.replace(/_/g, " "))} – ${esc(c.b.replace(/_/g, " "))}: ${c.ab ? "A→B in the file" : "no A→B"}, ${c.ba ? "B→A in the file" : "no B→A"}`;
  const okKeys = Object.keys(D.null.settings).every((k) => binShares(PAIRS, k).every((m, i) => m.n === D.null.settings[k].bins[i].n));
  $("validation-text").innerHTML =
    `<p>Every check lives in <a href="week7/week7_gonuts.ipynb">week7_gonuts.ipynb</a>; the starred ones are also asserted on every pipeline run:</p><ul>` +
    `<li>* The spaCy run reproduces 7.8 exactly (${int(D.instrument.paragraphs)} paragraphs, ${int(D.instrument.sentences)} sentences, ${int(D.instrument.spans)} spans)` +
    (rc.available ? `, and the hash of the (page, line, start, end, label) columns equals the hash of <code>ner_mentions_raw.tsv</code> (${esc(rc.hash)}, ${int(rc.rows)} rows).` : ".") + `</li>` +
    `<li>* P / R on the gold sample reproduced: ${f2(D.instrument.eval.raw.precision)} / ${f2(D.instrument.eval.raw.recall)} raw strict, ${f2(D.instrument.eval.resolved.precision)} / ${f2(D.instrument.eval.resolved.recall)} after the rules; the gold file is exactly the seed-42 draw.</li>` +
    `<li>* The 7.8 networks (${int(D.nets78.sentence.nodes)} / ${int(D.nets78.sentence.edges)}) and the ${D.nets78.sentence.pageEdges} page-subject edges at ${pct(D.nets78.sentence.hyper)} hyperlinked are reproduced before the mantle rule and provenance are applied; the sanity table above lists every number.</li>` +
    `<li>The mapping read by hand for ${mc.length} pages: ${list(mc.map((c) => `${esc(c.page.replace(/_/g, " "))} → ${c.entity ? `<em>${esc(c.entity)}</em>` : "nothing"} (${esc(c.status)}, ${esc(c.rule)})`))}.</li>` +
    `<li>* Hyperlink direction checked against the lines of <code>week1_edges.tsv</code>: ${lk.map(dir).join("; ")}.</li>` +
    `<li>* Every rewiring keeps every page's degree (asserted). For the ${an.pairs} co-mention pairs whose degrees are small (k<sub>i</sub>k<sub>j</sub>/2m < 0.1), ` +
    `the mean null frequency is ${an.nullMean} against the Chung–Lu expectation 1 − e<sup>−k<sub>i</sub>k<sub>j</sub>/2m</sup> = ${an.chungLu}; the ${(an.nullMean - an.chungLu).toFixed(3)} gap is the approximation, ` +
    `which ignores that a simple graph can't repeat an edge (rewiring noise alone is ±${an.se}).</li>` +
    `<li>This page recomputes the bin shares, precision per setting, link directions and both cross-tabs in the browser (${okKeys ? "they match" : "<strong>they don't match</strong>"}; <code>npm run validate:week7</code> checks all of them).</li></ul>`;
  const tm = D.meta.timings;
  $("wk7-meta").textContent =
    `Week 7 analysis last generated: ${new Date(D.meta.generatedAt).toLocaleString()} (pipeline ${tm.total}s with the spaCy cache; spaCy ${D.meta.versions.spacy}, ` +
    `${D.meta.versions.model} ${D.meta.versions.modelVersion}, networkx ${D.meta.versions.networkx}). The spaCy run itself takes about ${Math.round((D.meta.spacyRun.seconds || 260) / 60)} minutes uncached.`;
}

function renderLlm() {
  const box = D.llm;
  $("llm-intro").innerHTML =
    `The course's §5 already shows an AI-drafted report that claims "1,847 distinct characters". Our sentence network has ` +
    `${int(D.nets78.sentence.nodes)} nodes, so we gave an LLM (Claude) this prompt and nothing else: <em>“${esc(box.prompt)}”</em> Then we graded the result.`;
  $("llm-paragraph").textContent = box.paragraph;
  $("llm-claims").innerHTML = box.annotations
    .map((a) => `<div class="llm-claim"><p><strong>Claim:</strong> ${esc(a.claim)}</p><p class="verdict">${esc(a.verdict)}</p><p>${a.why}</p></div>`)
    .join("");
}

/* ---------------- 7. toy ---------------- */
function renderToy() {
  $("toy-lede").textContent =
    `Pick any two of the ${P.id.length} pages to see whether they are hyperlinked (in which direction), how far apart they are, the sentences that name ` +
    `both, and the pair's fate under each construction in §4. It shows evidence; it isn't evidence for anything above.`;
  $("toy-caption").textContent =
    `${D.instrument.model}; sentence window; at most ${D.meta.params.maxEvidence} sentences per pair are shipped for most pairs, more for the pairs this post names. ` +
    `Distance is computed here on the undirected Week 1 graph. Pages that never map to an entity have no sentences by construction.`;
  const order = P.id.map((_, i) => i).sort((a, b) => nm(a).localeCompare(nm(b)));
  const opts = `<option value="">Choose…</option>` + order.map((i) => `<option value="${i}">${esc(nm(i))}${P.status[i] === "mapped" ? "" : " (not mapped)"}</option>`).join("");
  $("toy-a").innerHTML = opts;
  $("toy-b").innerHTML = opts;
  const adj = P.id.map(() => new Set());
  D.links.forEach(([s, t]) => { adj[s].add(t); adj[t].add(s); });
  const bfs = (s, t) => {
    const dist = new Map([[s, 0]]), q = [s];
    while (q.length) {
      const u = q.shift();
      if (u === t) return dist.get(u);
      for (const v of adj[u]) if (!dist.has(v)) { dist.set(v, dist.get(u) + 1); q.push(v); }
    }
    return -1;
  };
  const labels = { spine: "spine", paragraph: "paragraph window", raw: "raw PERSON spans", thr1: "≥ 1 mention", nolist: "lists dropped" };
  const show = async () => {
    let a = $("toy-a").value, b = $("toy-b").value;
    if (a === "" || b === "" || a === b) return;
    a = +a; b = +b;
    if (a > b) [a, b] = [b, a];
    try {
      $("toy-status").textContent = evidence ? "" : "Loading the sentences (about 0.3 MB, once)…";
      await loadEvidence();
    } catch (e) {
      $("toy-status").textContent = `Could not load the sentences (${e.message}). Run "npm run analyze:week7" to generate them.`;
      return;
    }
    const dir = directionOf(LINKS, a, b), dd = bfs(a, b), key = `${a}-${b}`;
    const ev = evidence.pairs[key];
    const unmapped = [a, b].filter((i) => P.status[i] !== "mapped");
    const fate = evidence.fates[key] || (unmapped.length ? "U" : "N").repeat(evidence.fateOrder.length);
    const third = $("toy-third").checked;
    const sents = ev ? ev.s.filter((s) => !third || s.prov === "third") : [];
    setReadout($("toy-status"),
      `<strong>${wiki(a)} – ${wiki(b)}</strong> · hyperlink: <strong>${dirText(dir, a, b)}</strong> · ${distText(dd)} on the undirected graph · ` +
      `${ev ? `${ev.n} co-mention sentence${ev.n === 1 ? "" : "s"}` : "never named in one sentence"}` +
      (unmapped.length ? `<br>${list(unmapped.map((i) => `${esc(nm(i))} is not mapped (${esc(P.status[i])})`))}` : ""));
    $("toy-out").innerHTML =
      `<div class="w4-table-wrap"><table class="data-table w7-fates"><thead><tr>${evidence.fateOrder.map((k) => `<th>${esc(labels[k])}</th>`).join("")}</tr></thead>` +
      `<tbody><tr>${[...fate].map((c) => `<td>${esc(FATE[c])}</td>`).join("")}</tr></tbody></table></div>` +
      (ev ? `<div class="w7-sents">${sents.map(sentence).join("") || `<p class="w4-lede-note">No third-party sentence.</p>`}</div>` +
        (ev.n > ev.s.length ? `<p class="w4-lede-note">${ev.n - ev.s.length} more not shipped.</p>` : "") : "");
  };
  $("toy-a").addEventListener("change", show);
  $("toy-b").addEventListener("change", show);
  $("toy-third").addEventListener("change", show);
}
