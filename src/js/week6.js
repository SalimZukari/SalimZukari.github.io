// Week 6 page: "Names or meaning?"
// Loads data/processed/week6.json (scripts/week6_analyze.py) and renders every
// section from it — no number on the page is typed into the HTML. The fate rule,
// the hand-label cross-tab and the stacked-bar segments are recomputed in the
// browser by week6_core.js, which scripts/week6_validate_browser.mjs checks
// against the Python output. The toy's neighbour lists (week6_pairs.json) load
// on first use.
import { bindTip, setReadout } from "./tooltip.js";
import { DIST_CATS, FAR_CATS, isName, fate, summarise, crossTab, segments, jitter } from "./week6_core.js";

const WEEK6_URL = new URL("../../data/processed/week6.json", import.meta.url);
const d3 = window.d3;

const statusEl = document.getElementById("load-status");
const appEl = document.getElementById("app");
const $ = (id) => document.getElementById(id);

let D; // the JSON
let P; // D.pages
let PAIRS; // D.pairs.list

const C_NAME = "#ff3d68", C_STORY = "#37e6ff", C_IN = "#eef1fb", C_MASK = "#ff3d68", C_NULL = "#6b7590", C_REST = "#26304a";
const shareColor = d3.scaleLinear().domain([0, 0.5, 1]).range([C_STORY, "#b48cff", C_NAME]).interpolate(d3.interpolateLab).clamp(true);

init().catch((err) => {
  console.error(err);
  statusEl.innerHTML = `
    <div class="error-banner">
      <h2 style="margin-top:0">Could not load the Week 6 dataset</h2>
      <p>${esc(err.message)}</p>
      <p>From the project root, run:</p>
      <code>npm run analyze:week6</code>
    </div>`;
});

async function init() {
  statusEl.innerHTML = `<div class="loading-banner">Loading Week 6 data…</div>`;
  const res = await fetch(WEEK6_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`Could not load ${WEEK6_URL} (HTTP ${res.status}). Run "npm run analyze:week6" to generate it.`);
  D = await res.json();
  P = D.pages;
  PAIRS = D.pairs.list;
  statusEl.innerHTML = "";
  appEl.hidden = false;

  const steps = [renderSummary, renderHook, renderSetup, renderHero, renderVerdict, renderRobust, renderHonesty,
    renderConclusions, renderLlm, renderToy];
  for (const step of steps) {
    try {
      step();
    } catch (e) {
      console.error(`Week 6: ${step.name} failed`, e);
    }
  }
}

/* ---------------- helpers ---------------- */
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
const int = (x) => d3.format(",")(Math.round(x));
const f2 = (x) => (+x).toFixed(2);
const f3 = (x) => (+x).toFixed(3);
const pct = (x, d = 0) => `${(100 * x).toFixed(d)}%`;
const times = (x) => `${(+x).toFixed(2)}×`;
const nm = (i) => P.name[i];
const shortName = (i) => nm(i).replace(/ \(.*\)$/, "");
const wiki = (i, text) => `<a href="${esc(P.url[i])}" target="_blank" rel="noopener">${esc(text ?? shortName(i))}</a>`;
const pairName = (p) => `${shortName(p.a)} ↔ ${shortName(p.b)}`;
const pairWiki = (p) => `${wiki(p.a)} ↔ ${wiki(p.b)}`;
const swatch = (color, style = "") => `<span class="legend-swatch" style="background:${color};${style}"></span>`;
const stat = (v, l) => `<div class="w4-stat"><span class="v">${v}</span><span class="l">${l}</span></div>`;
const list = (a) => (a.length <= 1 ? a.join("") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
const DEFS = () => D.names;
const defShort = (k) => `(${k}) ${DEFS()[k].short}`;
const CUT = () => D.meta.params.nameShareCut;
const TOPK = () => D.meta.params.surviveTopK;
const distLabel = (d) => (d === "unr" ? "unreachable" : d === "1" ? "1 (linked)" : d);
const distText = (d) => (d === "unr" ? "unreachable" : d === "1" ? "linked" : `${d} steps apart`);
const HAND_NAMES = { namesake: "namesake", mantle: "same mantle or adaptation", story: "shared story", template: "template / boilerplate", pronoun: "pronoun" };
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
// term chips: name words (under `def`) and pronouns marked
function chips(terms, cos, def) {
  return terms.map(([t, c, flags]) => {
    const cls = def && isName(flags, def) ? " is-name" : isName(flags, "pronoun") ? " is-pron" : "";
    return `<span class="w6-term${cls}">${esc(t)} <small>${pct(c / cos)}</small></span>`;
  }).join("");
}
function markUp(sentence, term) {
  if (!sentence) return "<em>(no sentence)</em>";
  const re = new RegExp(`(?<![A-Za-z'])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z])`, "i");
  const m = sentence.match(re);
  if (!m) return esc(sentence);
  const at = m.index;
  return `${esc(sentence.slice(0, at))}<mark>${esc(sentence.slice(at, at + m[0].length))}</mark>${esc(sentence.slice(at + m[0].length))}`;
}
function quotes(i, j, sa, sb, term) {
  return `<div class="w6-quotes"><blockquote class="w6-quote"><cite>${wiki(i, nm(i))}</cite>${markUp(sa, term)}</blockquote>` +
    `<blockquote class="w6-quote"><cite>${wiki(j, nm(j))}</cite>${markUp(sb, term)}</blockquote></div>`;
}
// a cosine as a stacked horizontal bar, with a tooltip per segment
function stackedBar(el, terms, cos, def, readout, { height = 54 } = {}) {
  el.innerHTML = "";
  const W = Math.max(280, el.clientWidth), M = { l: 8, r: 8, t: 8, b: 24 };
  const { segs, rest, total } = segments(terms, cos, def);
  const x = d3.scaleLinear().domain([0, Math.max(total, 1e-9)]).range([M.l, W - M.r]);
  const svg = d3.select(el).append("svg").attr("width", W).attr("height", height).attr("viewBox", `0 0 ${W} ${height}`);
  const all = [...segs, { term: "all other shared words", value: rest, x0: total - rest, other: true }];
  const describe = (s) => s.other
    ? `<strong>${esc(s.term)}</strong>: ${f3(s.value)} (${pct(s.value / cos)} of ${f3(cos)})`
    : `<strong>${esc(s.term)}</strong>: ${f3(s.value)}, ${pct(s.value / cos)} of the cosine ${f3(cos)}${s.name ? " · counted as a name" : ""}${s.pronoun ? " · pronoun" : ""}`;
  const g = svg.append("g").selectAll("g").data(all).join("g");
  g.append("rect").attr("x", (s) => x(s.x0)).attr("y", M.t).attr("height", height - M.t - M.b)
    .attr("width", (s) => Math.max(0, x(s.x0 + s.value) - x(s.x0) - 1))
    .attr("fill", (s) => (s.other ? C_REST : s.name ? C_NAME : s.pronoun ? "#ffd23f" : C_STORY))
    .attr("tabindex", 0).attr("aria-label", (s) => `${s.term}: ${f3(s.value)}`)
    .call(bindTip, describe, { onShow: (e, s) => setReadout(readout, describe(s)) });
  g.append("text").attr("x", (s) => x(s.x0) + 5).attr("y", M.t + (height - M.t - M.b) / 2 + 4)
    .attr("fill", "#0b1020").attr("font-weight", 700).attr("pointer-events", "none")
    .text((s) => (x(s.x0 + s.value) - x(s.x0) > s.term.length * 7 + 10 && !s.other ? s.term : ""));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${height - M.b})`)
    .call(d3.axisBottom(x).ticks(Math.min(6, Math.floor(W / 80))).tickFormat(d3.format(".2f")));
}

/* ---------------- summary ---------------- */
function renderSummary() {
  const S = D.pairs.summary, H = D.handLabels, NL = D.null.variants, C = D.corpus, net = D.meta.network;
  const hc = H.counts;
  const happy = PAIRS.filter((p) => p.far && p.hand === "story" && p.liftRise.a).sort((x, y) => y.cos.a / y.cos.in - x.cos.a / x.cos.in)[0];
  const fp = H.disagreements.find((x) => x.why.startsWith("code says name"));
  $("wk6-asked").textContent =
    "When two Marvel pages read alike but the link network keeps them apart, is that a shared story the editors never " +
    "linked, or just a shared name? And how much of the usual agreement between text and links is names?";
  $("wk6-did").textContent =
    `Built TF-IDF exactly as the course page defines it for all ${C.nPages} pages, took each page's closest page ` +
    `(${S.nPairs} pairs), measured each pair's distance on the undirected Week 1 graph, and split every cosine into per-word ` +
    `contributions. Masked names under three definitions, compared the cosine–distance relationship with ${D.null.nPerm} ` +
    `node-label shuffles, and read all ${S.nFar} pairs that are close in text and far in the graph.`;
  $("wk6-found").textContent =
    `Mostly a name. Of the ${S.nFar} close-but-far pairs, we read ${hc.namesake} as namesakes (Emma and Jack Frost, Garrison and ` +
    `Solomon Kane), ${hc.story} as shared stories, and ${(hc.mantle || 0) + (hc.template || 0) + (hc.pronoun || 0)} as something else. ` +
    `Names don't explain why linked pages read alike, though: linked pairs are ${times(NL.in.lift[0])} the null with names in and ` +
    `still ${times(NL.a.lift[0])} with title names masked.`;
  const same = fp && fp.sentA === fp.sentB;
  $("wk6-surprised").textContent =
    `Some "names" are the story. ${fp ? `${pairName(fp)} ${same ? `share the sentence “${fp.sentA}” word for word` : "are team-mates"}, but ` +
    `“${fp.term}” is in a page title, so the name rule called them namesakes and masking it pulled them apart. ` : ""}` +
    (happy ? `And the story pair that gains most once names go, ${pairName(happy)} (${f3(happy.cos.in)} → ${f3(happy.cos.a)}): ${happy.note}` : "");
  $("wk6-checklist").innerHTML =
    `6.11's checklist, where to find it: <strong>question</strong> §1 · <strong>representation</strong> TF-IDF + cosine, §2 · ` +
    `<strong>one figure</strong> §3 · <strong>what surprised us</strong> §5 · <strong>what we checked in the text</strong> §5 · ` +
    `<strong>limitation</strong> §6.`;
  $("wk6-corpusnote").textContent =
    `Unless a result says otherwise: all ${C.nPages} pages, ${int(C.tokens)} tokens and ${int(C.types)} types under the ${C.label}. ` +
    `TF-IDF is ${C.tfidfLabel}. These are not Week 5's counts (spaCy, ${int(C.week5Tokens)} tokens), and the two are never mixed. ` +
    `Network distance is on the undirected Week 1 graph (a link in either direction counts): ${net.nodes} pages, ${int(net.undirectedEdges)} edges, ` +
    `giant component ${net.giantNodes} pages and ${int(net.giantEdges)} edges; ${net.outsideGiant} pages sit outside it, ${net.isolates} with no links at all.`;
}

/* ---------------- 1. hook ---------------- */
function renderHook() {
  const H = D.hook, s = H.storm, t = H.torch;
  const masked = H.maskedTop.a;
  $("hook-lede").innerHTML =
    `Of all ${P.id.length - 1} other pages, the one whose TF-IDF vector points most nearly the same way as ${wiki(s)}'s is ` +
    `${wiki(t)}'s: cosine <strong>${f3(H.cos)}</strong>. The two pages are ${H.linked ? "linked" : "<strong>not linked</strong>"} ` +
    `(${distText(H.distance)} on the undirected graph). A cosine between unit vectors is a sum, one term per shared word, so it can be ` +
    `taken apart. One word supplies ${pct(H.termShare)} of it.`;
  const draw = () => stackedBar($("hook-chart"), H.terms, H.cos, "a", $("hook-readout"), { height: 64 });
  draw();
  onWidthChange($("hook-chart"), draw);
  $("hook-caption").textContent =
    `Corpus: all ${P.id.length} pages; ${D.corpus.label}; ${D.corpus.tfidfLabel}. Segments: the ${H.terms.length} largest per-word contributions to ` +
    `cos(Storm, Human Torch), largest first, then everything else. Pink: a token of some page title, name definition (a). Network: undirected Week 1 graph, all ${P.id.length} pages.`;
  $("hook-quotes").innerHTML = quotes(s, t, H.sentStorm, H.sentTorch, "Storm");
  $("hook-question").innerHTML =
    `That is Johnny Storm (and his sister Sue), not Ororo Munroe. Mask the names (definition (a), below) and the Human Torch falls to ` +
    `<strong>rank ${H.maskedRank.a}</strong> among Storm's neighbours; her closest page becomes ${wiki(masked)}, ${distText(H.maskedTopDist.a)}. ` +
    `TF-IDF rewards rare shared words, and a surname is about the rarest, most shared word there is. So the question for the whole ` +
    `corpus: <strong>how much of "textual similarity" between pages the network keeps apart is really namesake similarity?</strong>`;
}

/* ---------------- 2. setup ---------------- */
function renderSetup() {
  const S = D.pairs.summary, net = D.meta.network, p = D.meta.params, sec = S.secondary;
  $("setup-lede").innerHTML =
    `For every unordered pair of the ${P.id.length} pages (${int(net.nPairs)} pairs) we have two numbers. <strong>Text closeness</strong>: ` +
    `the TF-IDF cosine, with each word's contribution kept. <strong>Structural distance</strong>: the shortest path on the undirected ` +
    `Week 1 graph, where ${int(net.pairsByDistance.unr)} pairs have no path at all and stay a category of their own, never a number. ` +
    `Then the share of each cosine that comes from name words, under three definitions of "a name" (§4).`;
  $("setup-stats").innerHTML =
    stat(int(net.nPairs), "pairs of pages, all of them") +
    stat(int(net.pairsByDistance["1"]), "linked (distance 1, either direction)") +
    stat(int(net.pairsByDistance.unr), `unreachable: ${net.outsideGiant} pages outside the giant component`) +
    stat(S.nPairs, "textually close: each page's top-1 neighbour, as unique pairs") +
    stat(S.byDistance["1"], "of those are linked") +
    stat(S.nFar, "close but far: distance ≥ 3 or unreachable");
  $("setup-rules").innerHTML =
    `<strong>Rules, fixed before the figure was drawn.</strong> Close = a page's top-${p.closeTopK} TF-IDF neighbour (names in). ` +
    `Far = distance ≥ ${p.farMin} or unreachable: distance 1 is a link and distance 2 a shared neighbour, one page away from each ` +
    `other's links, so from 3 on neither page's links lead to the other. Name-driven = names supply ≥ ${pct(p.nameShareCut)} of the cosine ` +
    `(the cut used in our exercise notebook). Survives masking = still in the top ${p.surviveTopK} of either page once names are masked. ` +
    `Hand labels: all ${S.nFar} close-but-far pairs, read in an order shuffled with seed ${p.handSeed}. A second "close" rule is reported ` +
    `alongside, the top ${pct(p.topShare)} of all pairs (cosine ≥ ${f3(sec.threshold)}): ${sec.nPairs} pairs, ${sec.nFar} of them far, ` +
    `${sec.overlapWithTop1Far} of those also in our ${S.nFar}, and ${sec.nameDrivenFar} of the ${sec.nFar} name-driven under (a).`;
}

/* ---------------- 3. hero ---------------- */
const hero = { mode: "in", def: "a", pinned: null };

function renderHero() {
  const S = D.pairs.summary;
  $("hero-lede").innerHTML =
    `Each dot is one of the ${S.nPairs} closest-neighbour pairs, at its distance (across) and its cosine (up), coloured by how much of the ` +
    `cosine comes from name words. Switch to <em>masked</em> and every cosine is recomputed with the name words deleted from both pages ` +
    `(their columns zeroed, the vectors renormalised); the dots move to their new heights. Below, the same question for all ` +
    `${int(D.meta.network.nPairs)} pairs at once: mean cosine at each distance, divided by what a random placement of the texts on the ` +
    `nodes would give.`;
  buttons($("hero-mode"), [{ key: "in", label: "In" }, { key: "masked", label: "Masked" }], hero.mode, (k) => { hero.mode = k; update(); });
  buttons($("hero-def"), ["a", "b", "c"].map((k) => ({ key: k, label: defShort(k) })), hero.def, (k) => { hero.def = k; update(); });
  const far = PAIRS.map((p, k) => k).filter((k) => PAIRS[k].far).sort((x, y) => PAIRS[y].cos.in - PAIRS[x].cos.in);
  const near = PAIRS.map((p, k) => k).filter((k) => !PAIRS[k].far).sort((x, y) => pairName(PAIRS[x]).localeCompare(pairName(PAIRS[y])));
  $("hero-select").innerHTML = `<option value="">Choose…</option>` +
    `<optgroup label="Close but far (${far.length})">${far.map((k) => `<option value="${k}">${esc(pairName(PAIRS[k]))}</option>`).join("")}</optgroup>` +
    `<optgroup label="Close and near (${near.length})">${near.map((k) => `<option value="${k}">${esc(pairName(PAIRS[k]))}</option>`).join("")}</optgroup>`;
  $("hero-select").addEventListener("change", (e) => e.target.value !== "" && pin(+e.target.value));
  update();
  onWidthChange($("hero-chart"), draw);
}

const heroVal = (p) => (hero.mode === "in" ? p.cos.in : p.cos[hero.def]);

function pairReadout(p) {
  const def = hero.def, masked = hero.mode === "masked";
  const terms = masked ? p.terms[def] : p.terms.in, cos = masked ? p.cos[def] : p.cos.in;
  const top = terms[0] ? terms[0][0] : "";
  const sent = p.sent[top] || p.sent[p.terms.in[0][0]];
  const term = p.sent[top] ? top : p.terms.in[0][0];
  const fateNow = fate(p.rank[def], TOPK());
  return `<strong>${pairWiki(p)}</strong> · ${distText(p.d)} · cosine ${f3(p.cos.in)} names in → <strong>${f3(p.cos[def])}</strong> names masked ${defShort(def)}` +
    ` · rank ${p.rank.in.join(" / ")} → ${p.rank[def].join(" / ")} · ${fateNow === "survive" ? "<span class=\"kept\">survives</span>" : "<span class=\"dropped\">collapses</span>"}` +
    `<br>Names supply ${pct(p.share.a)} (a) · ${pct(p.share.b)} (b) · ${pct(p.share.c)} (c) of the cosine${p.far ? ` · our reading: <strong>${esc(HAND_NAMES[p.hand])}</strong> (${esc(p.note)})` : ""}` +
    `<br>Top contributing words, ${masked ? `names masked ${defShort(def)}` : "names in"} (share of ${f3(cos)}; pink = a name under ${defShort(def)}): ${chips(terms, cos, def)}` +
    (sent ? quotes(p.a, p.b, sent[0], sent[1], term) : "");
}

function pin(k) {
  hero.pinned = k;
  setReadout($("hero-readout"), pairReadout(PAIRS[k]));
  d3.select("#hero-chart").selectAll("circle.pt").attr("stroke", (q) => (q === k ? "#fff" : "none")).attr("stroke-width", 2);
  if ($("hero-select").value !== String(k)) $("hero-select").value = String(k);
}

function nullReadout() {
  const v = D.null.variants, def = hero.def, ex = D.null.excessRemovedAt1[def];
  setReadout($("hero-null-readout"),
    `<strong>Linked pairs</strong> read ${times(v.in.lift[0])} as alike as the null with names in, and ${times(v[def].lift[0])} with names masked ${defShort(def)} ` +
    `(null middle 95%: ${f2(v[def].lo95[0])}–${f2(v[def].hi95[0])}×). Masking removes ${pct(ex)} of the excess over 1×. ` +
    `<strong>Distance 2</strong>: ${times(v.in.lift[1])} → ${times(v[def].lift[1])}. <strong>Unreachable</strong>: ${times(v.in.lift[5])} → ${times(v[def].lift[5])}.`);
}

function draw() {
  const el = $("hero-chart");
  el.innerHTML = "";
  const W = Math.max(300, el.clientWidth), narrow = W < 560;
  const H1 = narrow ? 300 : 360, H2 = narrow ? 200 : 230, gap = 46, M = { l: 50, r: 10, t: 14, b: 34 };
  const Htot = M.t + H1 + gap + H2 + M.b;
  const x = d3.scaleBand().domain(DIST_CATS).range([M.l, W - M.r]).paddingInner(0.12);
  const bw = x.bandwidth(), cx = (d) => x(d) + bw / 2;
  const ymax = d3.max(PAIRS, (p) => Math.max(p.cos.in, p.cos.a, p.cos.b, p.cos.c)) * 1.04;
  const y1 = d3.scaleLinear().domain([0, ymax]).range([M.t + H1, M.t]);
  const svg = d3.select(el).append("svg").attr("width", W).attr("height", Htot).attr("viewBox", `0 0 ${W} ${Htot}`);

  // far region
  svg.append("rect").attr("x", x("3") - 4).attr("y", M.t).attr("width", x("unr") + bw - x("3") + 8).attr("height", H1)
    .attr("fill", "rgba(255,255,255,0.035)");
  svg.append("text").attr("x", x("3")).attr("y", M.t + 12).attr("font-size", 11).text(narrow ? "far: ≥ 3 or unreachable" : "structurally far: distance ≥ 3 or unreachable");
  svg.append("g").attr("class", "grid").attr("transform", `translate(${M.l},0)`)
    .call(d3.axisLeft(y1).ticks(5).tickSize(-(W - M.l - M.r)).tickFormat("")).call((g) => g.select(".domain").remove());
  svg.append("g").attr("class", "axis").attr("transform", `translate(${M.l},0)`).call(d3.axisLeft(y1).ticks(5).tickFormat(d3.format(".1f")));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${M.t + H1})`).call(d3.axisBottom(x).tickFormat(distLabel));
  svg.append("text").attr("transform", `translate(12,${M.t + H1 / 2}) rotate(-90)`).attr("text-anchor", "middle")
    .text(hero.mode === "in" ? "TF-IDF cosine, names in" : `cosine, names masked ${defShort(hero.def)}`);

  const ks = PAIRS.map((p, k) => k).sort((a, b) => (PAIRS[a].far ? 1 : 0) - (PAIRS[b].far ? 1 : 0));
  const px = (k) => cx(PAIRS[k].d) + jitter(PAIRS[k].a, PAIRS[k].b) * bw * 0.78;
  const describe = (k) => {
    const p = PAIRS[k];
    return `<strong>${esc(pairName(p))}</strong><br>${distText(p.d)} · cosine ${f3(p.cos.in)} → ${f3(p.cos[hero.def])} masked ${hero.def}` +
      `<br>names ${pct(p.share[hero.def])} of the cosine (${hero.def})${p.far ? `<br>our reading: ${esc(HAND_NAMES[p.hand])}` : ""}`;
  };
  const dots = svg.append("g");
  dots.selectAll("circle.pt").data(ks).join("circle").attr("class", "pt")
    .attr("cx", px).attr("cy", (k) => y1(PAIRS[k].cos.in)).attr("r", (k) => (PAIRS[k].far ? 4.6 : 3.2))
    .attr("fill", (k) => shareColor(PAIRS[k].share[hero.def])).attr("fill-opacity", (k) => (PAIRS[k].far ? 0.95 : 0.5))
    .attr("stroke", (k) => (k === hero.pinned ? "#fff" : "none")).attr("stroke-width", 2).attr("pointer-events", "none")
    .transition().duration(prefersReduced() ? 0 : 650).attr("cy", (k) => y1(heroVal(PAIRS[k])));
  // generous hit targets on top; only far pairs are in the tab order (the select reaches the rest)
  dots.selectAll("circle.hit-dot").data(ks).join("circle").attr("class", "hit-dot")
    .attr("cx", px).attr("cy", (k) => y1(heroVal(PAIRS[k]))).attr("r", 9).attr("fill", "transparent")
    .attr("tabindex", (k) => (PAIRS[k].far ? 0 : null)).attr("role", (k) => (PAIRS[k].far ? "button" : null))
    .attr("aria-label", (k) => `${pairName(PAIRS[k])}: ${distText(PAIRS[k].d)}, cosine ${f3(heroVal(PAIRS[k]))}`)
    .call(bindTip, describe, { onShow: (e, k) => pin(k) })
    .on("keydown", (e, k) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pin(k); } });

  // lower panel: lift over the permutation null, names in and masked under the chosen definition
  const top2 = M.t + H1 + gap;
  const V = D.null.variants, vin = V.in, vm = V[hero.def];
  const lo = d3.min([...vin.min, ...vm.min, ...vin.lift, ...vm.lift]) * 0.85, hi = d3.max([...vin.lift, ...vm.lift, ...vin.max]) * 1.15;
  const y2 = d3.scaleLog().domain([lo, hi]).range([top2 + H2, top2]);
  const ticks = [0.25, 0.5, 1, 2, 4, 8].filter((t) => t >= lo && t <= hi);
  svg.append("g").attr("class", "grid").attr("transform", `translate(${M.l},0)`)
    .call(d3.axisLeft(y2).tickValues(ticks).tickSize(-(W - M.l - M.r)).tickFormat("")).call((g) => g.select(".domain").remove());
  svg.append("g").attr("class", "axis").attr("transform", `translate(${M.l},0)`).call(d3.axisLeft(y2).tickValues(ticks).tickFormat((t) => `${t}×`));
  svg.append("g").attr("class", "axis").attr("transform", `translate(0,${top2 + H2})`).call(d3.axisBottom(x).tickFormat(distLabel));
  svg.append("line").attr("x1", M.l).attr("x2", W - M.r).attr("y1", y2(1)).attr("y2", y2(1)).attr("stroke", C_NULL).attr("stroke-dasharray", "4 3");
  svg.append("text").attr("transform", `translate(12,${top2 + H2 / 2}) rotate(-90)`).attr("text-anchor", "middle").text("mean cosine ÷ null mean");
  svg.append("text").attr("x", W - M.r).attr("y", top2 + H2 + 30).attr("text-anchor", "end").attr("font-size", 11)
    .text("shortest-path distance, undirected Week 1 graph");
  const series = [{ key: "in", v: vin, color: C_IN, dx: -bw * 0.14, label: "names in" }, { key: hero.def, v: vm, color: C_MASK, dx: bw * 0.14, label: `names masked ${defShort(hero.def)}` }];
  for (const s of series) {
    svg.append("g").selectAll("rect").data(DIST_CATS).join("rect")
      .attr("x", (d) => cx(d) + s.dx - bw * 0.09).attr("width", bw * 0.18)
      .attr("y", (d, i) => y2(s.v.hi95[i])).attr("height", (d, i) => Math.max(1, y2(s.v.lo95[i]) - y2(s.v.hi95[i])))
      .attr("fill", s.color).attr("fill-opacity", 0.16).attr("stroke", s.color).attr("stroke-opacity", 0.35);
    svg.append("path").datum(DIST_CATS).attr("fill", "none").attr("stroke", s.color).attr("stroke-width", 1.6).attr("stroke-opacity", 0.7)
      .attr("d", d3.line().x((d) => cx(d) + s.dx).y((d, i) => y2(s.v.lift[i])));
    const tipHtml = (i) => `<strong>${s.label}</strong>, distance ${distLabel(DIST_CATS[i])}<br>${int(D.meta.network.pairsByDistance[DIST_CATS[i]])} pairs · mean cosine ${f3(s.v.mean[i])}` +
      `<br>${times(s.v.lift[i])} the null mean (${f3(s.v.overall)}) · null middle 95%: ${f2(s.v.lo95[i])}–${f2(s.v.hi95[i])}× · p ≈ ${s.v.p[i]}`;
    svg.append("g").selectAll("circle").data(DIST_CATS.map((d, i) => i)).join("circle")
      .attr("cx", (i) => cx(DIST_CATS[i]) + s.dx).attr("cy", (i) => y2(s.v.lift[i])).attr("r", 4.5).attr("fill", s.color)
      .attr("tabindex", 0).attr("aria-label", (i) => `${s.label}, distance ${distLabel(DIST_CATS[i])}: ${times(s.v.lift[i])} the null`)
      .call(bindTip, tipHtml, { onShow: (e, i) => setReadout($("hero-null-readout"), tipHtml(i)) });
  }
}

function prefersReduced() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function update() {
  draw();
  nullReadout();
  if (hero.pinned != null) pin(hero.pinned);
  const def = hero.def, N = D.names[def];
  $("hero-legend").innerHTML =
    [0, 0.25, 0.5, 0.75, 1].map((s) => `<span class="legend-chip">${swatch(shareColor(s))} ${pct(s)}</span>`).join("") +
    `<span class="legend-chip">of the cosine from names ${defShort(def)}</span>` +
    `<span class="legend-chip">${swatch(C_IN, "border-radius:2px")} names in</span><span class="legend-chip">${swatch(C_MASK, "border-radius:2px")} names masked (lower panel)</span>`;
  const v = D.null.variants;
  $("hero-caption").textContent =
    `Corpus: all ${P.id.length} pages; ${D.corpus.label}; ${D.corpus.tfidfLabel}. Upper: the ${PAIRS.length} unique top-1 TF-IDF neighbour pairs (names in); ` +
    `far pairs drawn larger. Colour: share of the names-in cosine from words in name definition ${N.label} (${int(N.words)} words, ${pct(N.maskedTokenShare)} of all tokens). ` +
    `"Masked" zeroes those words' columns in every page and renormalises, so masked cosines sit on a different scale (mean over all pairs ${f3(v[def].overall)} ` +
    `against ${f3(v.in.overall)} names in). Graph: undirected Week 1 network, all ${P.id.length} pages; unreachable pairs are their own column. ` +
    `Lower: all ${int(D.meta.network.nPairs)} pairs; mean cosine at each distance ÷ the mean over all pairs (which is what a node-label shuffle gives on average). ` +
    `Boxes: middle 95% of ${D.null.nPerm} shuffles of which page text sits on which node (seed ${D.null.seed}), same ratio; log scale.`;
}

function renderVerdict() {
  const S = D.pairs.summary, def = "a", far = PAIRS.filter((p) => p.far);
  const surv = far.filter((p) => p.fate[def] === "survive"), coll = far.filter((p) => p.fate[def] === "collapse");
  const by = (arr, l) => arr.filter((p) => p.hand === l);
  const all3 = far.filter((p) => ["a", "b", "c"].every((k) => p.fate[k] === "survive"));
  const risers = far.filter((p) => p.liftRise[def]).sort((x, y) => y.cos[def] / y.cos.in - x.cos[def] / x.cos.in);
  const collNames = by(coll, "namesake").sort((x, y) => y.cos.in - x.cos.in).slice(0, 4);
  const survStory = by(surv, "story").sort((x, y) => y.cos[def] - x.cos[def]);
  const survName = by(surv, "namesake");
  $("hero-verdict").innerHTML =
    `<p><strong>Most close-but-far pairs are carried by names.</strong> Under definition (a), title tokens supply at least ${pct(CUT())} of the ` +
    `cosine for ${S.nameDrivenFar.a} of the ${S.nFar} close-but-far pairs (and for ${S.nameDrivenNear.a} of the ${S.nPairs - S.nFar} close-and-near ones: ` +
    `linked pages share names too, which matters for the null below). Mask the title tokens and <strong>${coll.length} pairs collapse</strong>: neither page keeps the other in its ` +
    `top ${TOPK()}. ${by(coll, "namesake").length} of them are pairs we read as namesakes, e.g. ${list(collNames.map((p) => `${pairName(p)} (${f3(p.cos.in)} → ${f3(p.cos[def])})`))}.</p>` +
    `<p><strong>${surv.length} survive.</strong> ${survStory.length} of them are shared stories nobody linked, the candidates the opener was after. ` +
    `Read their reasons and most are team-mates rather than individual relationships:</p>` +
    `<ul class="w6-list">${survStory.map((p) => `<li>${pairWiki(p)} <small>(${f3(p.cos.in)} → ${f3(p.cos[def])})</small>: ${esc(p.note)}</li>`).join("")}</ul>` +
    `<p>But ${survName.length} survivors are namesakes whose shared name isn't a title word (${list(survName.slice(0, 4).map((p) => `${pairName(p)}: <em>${esc(p.terms.in[0][0])}</em>`))}), ` +
    `so "survives the mask" is not "shares a story".</p>` +
    `<p><strong>Do any rise?</strong> Masking lifts every cosine (the mean over all pairs goes from ${f3(S.meanCos.in)} to ${f3(S.meanCos.a)}), so we count a pair as rising only ` +
    `if it gains relative to that mean: ${risers.length} do. ` +
    (risers.length ? `The clearest is ${pairName(risers[0])}, ${f3(risers[0].cos.in)} → ${f3(risers[0].cos[def])} (our reading: ${esc(HAND_NAMES[risers[0].hand])}; ${esc(risers[0].note)}). ` +
      `${risers.filter((p) => p.hand === "namesake").length} of the ${risers.length} risers, though, are namesakes: once the title words are gone, the name that isn't a title ` +
      `(<em>${esc(risers.find((p) => p.hand === "namesake")?.terms.in[0][0] ?? "")}</em>) weighs more, not less. ` : "") +
    `Only ${all3.length} pairs survive under all three name definitions: ${list(all3.map((p) => pairName(p)))}.</p>`;

  const v = D.null.variants, ex = D.null.excessRemovedAt1;
  $("hero-null").innerHTML =
    `<p>Linked pages read alike: their mean cosine is <strong>${times(v.in.lift[0])}</strong> the null mean, far outside the ${D.null.nPerm} shuffles ` +
    `(middle 95%: ${f2(v.in.lo95[0])}–${f2(v.in.hi95[0])}×, empirical p ≈ ${v.in.p[0]}, the smallest ${D.null.nPerm} shuffles can give). Pairs two steps apart are ` +
    `${times(v.in.lift[1])}, and everything further, including the unreachable pairs, is <em>below</em> the null (${times(v.in.lift[2])} at distance 3).</p>` +
    `<p>Is that only because linked characters mention each other by name? Partly. Masking title tokens drops the linked pairs to ` +
    `<strong>${times(v.a.lift[0])}</strong>, removing ${pct(ex.a)} of the excess; the broad capitalisation filter (b) drops them to ${times(v.b.lift[0])} (${pct(ex.b)} removed, ` +
    `but it also deletes <em>man</em>, <em>spider</em> and <em>earth</em>). Under every definition the linked pairs stay well outside their own null band, and ` +
    `distance 2 doesn't move at all (${times(v.in.lift[1])} → ${times(v.a.lift[1])}). So the text agrees with the graph beyond names; names make the agreement ` +
    `look between about ${f2(v.in.lift[0] / v.a.lift[0])} and ${f2(v.in.lift[0] / v.b.lift[0])} times stronger than it is.</p>`;
}

/* ---------------- 4. robustness ---------------- */
function renderRobust() {
  const S = D.pairs.summary, N = D.names, H = D.handLabels, far = PAIRS.filter((p) => p.far);
  $("robust-lede").innerHTML =
    `The verdict above uses one definition of a name. There is no neutral one, so here are three, on the same ${S.nFar} close-but-far pairs. ` +
    `Each masks a different set of words, so their cosines answer different questions and are never compared directly; what we compare is ` +
    `each pair's <em>fate</em>.`;
  const row = (k) => {
    const n = N[k], fc = H.fateCross[k];
    return `<tr><td>${esc(n.label)}</td><td class="num">${int(n.words)}</td><td class="num">${pct(n.maskedTokenShare)}</td>` +
      `<td class="num">${S.nameDrivenFar[k]}</td><td class="num">${S.survive[k]} / ${S.nFar - S.survive[k]}</td>` +
      `<td class="num">${fc.story.survive} of ${fc.story.survive + fc.story.collapse}</td><td class="num">${fc.namesake.collapse} of ${fc.namesake.survive + fc.namesake.collapse}</td>` +
      `<td class="num">${H.agree[k]} of ${S.nFar}</td></tr>`;
  };
  $("robust-defs").innerHTML =
    `<table class="data-table w6-table"><thead><tr><th>A name is…</th><th class="num">words</th><th class="num">tokens masked</th>` +
    `<th class="num">name-driven (≥ ${pct(CUT())})</th><th class="num">survive / collapse</th><th class="num">stories that survive</th>` +
    `<th class="num">namesakes that collapse</th><th class="num">rule = our reading</th></tr></thead><tbody>${["a", "b", "c"].map(row).join("")}</tbody></table>`;
  $("robust-defs-caption").textContent =
    `${S.nFar} close-but-far pairs (top-1 TF-IDF neighbours at distance ≥ ${D.meta.params.farMin} or unreachable). Words: size of the name list. Tokens masked: share of all ` +
    `${int(D.corpus.tokens)} tokens deleted by the mask. Survive: still in either page's top ${TOPK()} with names masked. Stories / namesakes: our hand labels (§5). ` +
    `Rule = our reading: pairs where "name-driven" agrees with "we read it as a namesake".`;
  const changes = far.filter((p) => new Set(["a", "b", "c"].map((k) => p.fate[k])).size > 1);
  const bOnly = changes.filter((p) => p.fate.a === "survive" && p.fate.b === "collapse").slice(0, 4);
  $("robust-defs-text").innerHTML =
    `${changes.length} of the ${S.nFar} pairs change fate between definitions. Titles (a) are precise but miss names that aren't titles (<em>Ivan</em>, ` +
    `<em>Luis</em>, <em>Hiro</em>, <em>Ben</em>) and count team names and ordinary words that happen to be in a title (<em>morituri</em>; <em>white</em>, <em>red</em>, ` +
    `<em>knight</em>; even <em>she</em>, from She-Hulk). The capitalisation filter (b) catches almost every name (${H.cross.b.namesake.name} of ${hc(H, "namesake")} namesakes) but ` +
    `calls every story pair name-driven too (${H.cross.b.story.name} of ${hc(H, "story")}): team names are capitalised, and so are <em>man</em>, <em>spider</em> and <em>earth</em>, ` +
    `while it leaks on split names (<em>Shi'ar</em> → <em>shi</em> masked, <em>ar</em> kept). With (b), ${list(bOnly.map((p) => pairName(p)))} collapse where (a) kept them. ` +
    `Definition (c) adds the ${int(N.c.leadWords)} capitalised words of the lead sentences (real names in parentheses) and lands between the two. ` +
    `No definition separates namesakes from shared stories, because a team name is a name.`;

  const R = D.robustness.reps;
  const ex = (r) => r.examples.slice(0, 2).map((e) => `${esc(shortName(e.a))} ↔ ${esc(shortName(e.b))} ${f3(e.cos)}${e.terms ? ` (<em>${esc(e.terms[0][0])}</em> ${pct(e.terms[0][1])})` : ""}`).join("; ");
  $("robust-reps").innerHTML =
    `<table class="data-table w6-table"><thead><tr><th>Representation (names in)</th><th class="num">top-1 pairs</th><th class="num">close but far</th>` +
    `<th class="num">shared with TF-IDF's ${S.nFar}</th><th class="num">… namesakes / stories</th><th class="num">linked pairs vs null</th><th>its own new far pairs, e.g.</th></tr></thead><tbody>` +
    R.map((r) => `<tr><td>${esc(r.label)}</td><td class="num">${r.nTop1}</td><td class="num">${r.nFar}</td><td class="num">${r.shared}</td>` +
      `<td class="num">${r.sharedNamesake} / ${r.sharedStory}</td><td class="num">${times(r.lift1)}</td><td>${r.key === "tfidf" ? "—" : ex(r)}</td></tr>`).join("") +
    `</tbody></table>`;
  const c = R.find((r) => r.key === "counts"), pp = R.find((r) => r.key === "ppmi"), w = R.find((r) => r.key === "w2v");
  $("robust-reps-caption").textContent =
    `Same tokens, same ${P.id.length} pages, same selection rule (top-1 neighbour; distance ≥ ${D.meta.params.farMin} or unreachable on the undirected graph). Counts: raw ` +
    `term counts, scikit-learn's English stopword list removed. PPMI: rows of a ±2-word PPMI matrix over ${int(D.robustness.nSent)} sentences (${int(D.robustness.ppmiRows)} words with ≥ 20 uses), ` +
    `averaged over each page's content words. Word2Vec: skip-gram, window 5, 100 dimensions, min_count 5, seed 0, fixed hash (${int(D.robustness.w2vWords)} words), averaged the same way. ` +
    `Linked pairs vs null: mean cosine of linked pairs ÷ mean over all pairs, as in the figure.`;
  const pron = D.pairs.summary.pronounMax, pronNear = D.pairs.summary.pronounNearMax;
  $("robust-reps-text").innerHTML =
    `Each fails in its own way. Counts find ${c.nFar} close-but-far pairs, but the word that carries them most often is ` +
    `<em>${esc(c.topCarriers[0][0])}</em> (${c.topCarriers[0][1]} pairs): without IDF, the franchise word in <em>Blue Marvel</em>, <em>Ms. Marvel</em> and ` +
    `<em>Captain Marvel</em> outweighs everything. Averaged PPMI and Word2Vec vectors make every page look like every other page (Word2Vec's top-1 cosines are ` +
    `${f3(w.examples[0].cos)} and up) and barely see the graph: linked pairs are ${times(pp.lift1)} and ${times(w.lift1)} the null. They share ` +
    `${pp.shared} and ${w.shared} of TF-IDF's suspicious pairs. TF-IDF is the representation whose errors we can read, and that is why it carries the post. ` +
    `<strong>Pronouns:</strong> <em>she</em> and <em>her</em> have non-zero IDF (${f2(D.corpus.pronouns.she.idf)} and ${f2(D.corpus.pronouns.her.idf)}), but none of the ${S.nFar} ` +
    `close-but-far pairs gets ${pct(CUT())} of its cosine from them; the most is ${pct(pron[0])}, for ${esc(shortName(pron[1]))} ↔ ${esc(shortName(pron[2]))}, the one pair we read as ` +
    `"pronoun". Among the close-and-near pairs the most is ${pct(pronNear[0])} (${esc(shortName(pronNear[1]))} ↔ ${esc(shortName(pronNear[2]))}), and no survivor of the mask is carried by them.`;
}
const hc = (H, l) => H.counts[l] || 0;

/* ---------------- 5. honesty ---------------- */
function renderHonesty() {
  const H = D.handLabels, S = D.pairs.summary, p = D.meta.params;
  $("honesty-lede").innerHTML =
    `The automatic rule says a pair is name-driven when names supply ≥ ${pct(CUT())} of its cosine. Before trusting it we read all ${H.n} close-but-far ` +
    `pairs, in an order shuffled with seed ${H.seed}, from a sheet that showed only each page's lead sentence and the first sentence on each page containing ` +
    `each of the pair's three top words: no cosines, no shares. Each got one label: <em>namesake</em> (the word names different people or things), ` +
    `<em>same mantle</em>, <em>shared story</em>, <em>template</em> or <em>pronoun</em>. The labels are in <code>data/raw/week6_hand_labels.tsv</code> with a reason for each.`;
  const order = H.order, ct = { a: crossTab(PAIRS, "a", CUT(), order), b: crossTab(PAIRS, "b", CUT(), order), c: crossTab(PAIRS, "c", CUT(), order) };
  const cell = (k, l) => `<td class="num">${ct[k][l].name}</td><td class="num">${ct[k][l].notName}</td>`;
  $("honesty-table").innerHTML =
    `<table class="data-table w6-table"><thead><tr><th rowspan="2">Our reading</th><th rowspan="2" class="num">pairs</th>` +
    ["a", "b", "c"].map((k) => `<th colspan="2" class="num">rule ${defShort(k)}</th>`).join("") + `<th colspan="2" class="num">fate, masked (a)</th></tr>` +
    `<tr>${["a", "b", "c"].map(() => `<th class="num">name</th><th class="num">not</th>`).join("")}<th class="num">survive</th><th class="num">collapse</th></tr></thead><tbody>` +
    order.map((l) => `<tr><td>${esc(HAND_NAMES[l])}</td><td class="num">${hc(H, l)}</td>${cell("a", l)}${cell("b", l)}${cell("c", l)}` +
      `<td class="num">${H.fateCross.a[l].survive}</td><td class="num">${H.fateCross.a[l].collapse}</td></tr>`).join("") +
    `<tr class="w5-group"><td>rule agrees with "namesake or not"</td><td></td>${["a", "b", "c"].map((k) => `<td colspan="2" class="num">${H.agree[k]} of ${H.n}</td>`).join("")}<td colspan="2"></td></tr></tbody></table>`;
  $("honesty-caption").textContent =
    `${H.n} close-but-far pairs (all of them, not a sample). Name / not: the automatic label, names supply ≥ ${pct(CUT())} of the names-in TF-IDF cosine under each definition. ` +
    `Fate: still in either page's top ${p.surviveTopK} with title tokens masked. One caveat, stated plainly: the labeller had already seen a prototype table with name shares ` +
    `for some of these pairs, so the labels are not blind. They were assigned from the text sheet, and every reason is written down so anyone can disagree with one.`;

  const blocks = H.disagreements.map((x) => {
    const masked = x.fateA === "collapse" ? `Masking <em>${esc(x.term)}</em> sent the pair from ${f3(x.cos)} to ${f3(x.cosA)}: it collapsed.` : `With title tokens masked it goes from ${f3(x.cos)} to ${f3(x.cosA)} and survives.`;
    return `<div class="w6-case"><h3>${esc(x.why.charAt(0).toUpperCase() + x.why.slice(1))}: ${pairWiki(x)}</h3>` +
      `<p class="section-lede">${distText(x.d)} · cosine ${f3(x.cos)} · title tokens supply ${pct(x.shareA)} of it · top words ${chips(x.terms, x.cos, "a")}</p>` +
      quotes(x.a, x.b, x.sentA, x.sentB, x.term) +
      `<p class="section-lede"><strong>Our reading: ${esc(HAND_NAMES[x.hand])}.</strong> ${esc(x.note)} ${masked}</p></div>`;
  });
  const J = D.jessica, mor = D.morituri.Scaredycat;
  blocks.push(`<div class="w6-case"><h3>A real relationship carried by a first name: ${wiki(J.a)} ↔ ${wiki(J.b)}</h3>` +
    `<p class="section-lede">${J.linked ? "Linked" : "Not linked"} · cosine ${f3(J.cos)}, #${J.rankOverall} of all ${int(D.meta.network.nPairs)} pairs · <em>jessica</em> alone supplies ${pct(J.share)} · ` +
    `${chips(J.terms, J.cos, "a")}</p>${quotes(J.a, J.b, J.sentA, J.sentB, "Drew")}` +
    `<p class="section-lede">The relationship is real (Jessica Jones was written as a reinvention of Jessica Drew), but the cosine mostly measures the first name they share. ` +
    `With title tokens masked it is ${f3(J.cosA)}. A name rule would have called it a namesake; the text says it is a story with a namesake on top.</p></div>`);
  blocks.push(`<div class="w6-case"><h3>The one we got wrong last week: ${wiki(mor.a)} ↔ ${wiki(mor.b)}</h3>` +
    `<p class="section-lede">In the exercises we suspected the Morituri pages were close because of shared template sentences. Removing the ${mor.removed} sentences they share ` +
    `(names, issue numbers and dates blanked) moved the cosine from ${f3(mor.before)} to <strong>${f3(mor.after)}</strong>: up, not down. What carries it is the rare team ` +
    `name <em>morituri</em>, which is exactly the kind of word a name mask deletes, and exactly the kind of word that means "same story".</p></div>`);
  $("honesty-pairs").innerHTML = blocks.join("");
  $("honesty-rule").innerHTML =
    `<strong>The rule this leaves us with.</strong> A cosine is a sum of per-word contributions, and you have to read the top few words before you believe it. ` +
    `The name-share rule matches our reading on ${H.agree.a} of ${H.n} pairs under (a): good enough to sort a list, not to label one. When it disagreed, the text won, ` +
    `and we did not tune the rule until it agreed.`;
}

/* ---------------- 6. conclusions + LLM ---------------- */
function renderConclusions() {
  const S = D.pairs.summary, H = D.handLabels, v = D.null.variants;
  $("concl-body").innerHTML =
    `<p><strong>What we can conclude.</strong> On these ${P.id.length} pages, under the course page's TF-IDF and our tokenizer, the pages that are each other's closest ` +
    `text but sit ${D.meta.params.farMin}+ steps apart (or in different components) on the undirected link graph are mostly namesakes: ${hc(H, "namesake")} of ${S.nFar} by our ` +
    `reading, ${S.nameDrivenFar.a} of ${S.nFar} by the title-token rule. A handful are real shared stories nobody linked, almost all of them team-mates. And across all ` +
    `${int(D.meta.network.nPairs)} pairs, linked pages read far more alike than a random placement of texts on the graph would give (${times(v.in.lift[0])}), ` +
    `with roughly half of that excess coming from names (${times(v.a.lift[0])} with title tokens masked).</p>` +
    `<p><strong>What we can't.</strong> That any unlinked survivor "should" be linked: a link in this network is an editor's decision to mention a page from another ` +
    `page in the same 303-page category, and we read the pages, not the editors' reasons. That the hand labels are blind (they aren't; see §5) or that one reader's ` +
    `labels are the truth. That the result holds for other "close" rules beyond the two we report, or for other tokenizers. And the main limitation: ` +
    `<strong>"name" has no clean definition</strong>. Team names, codenames and surnames are all names, and the first of those is evidence of a shared story. ` +
    `Every name mask removes some story along with the namesakes, and our three disagree on ${S.fateChanges} of ${S.nFar} pairs.</p>` +
    `<p><strong>Bottom line.</strong> Twins on paper, strangers in the graph: usually because they share a name. Read the top words first.</p>`;

  $("next-week").innerHTML =
    `<strong>With another week.</strong> We'd test the name rule on pages we didn't use to design it: hold out a third of the pages, fix the definition on the rest, ` +
    `and label the held-out close-but-far pairs blind. And for the team-name problem, a dialectogram-style comparison (the Goodies box) of how the X-Men and Cosmic ` +
    `communities use the same capitalised words would show which "names" behave like story words: used across a community, not just on two pages.`;

  const show = (x) => (Array.isArray(x) ? x.map((y) => (Array.isArray(y) ? y.join(" ") : typeof y === "number" ? (Number.isInteger(y) ? int(y) : y) : y)).join(" / ") : typeof x === "number" ? (Number.isInteger(x) ? int(x) : x) : x);
  $("sanity-table").innerHTML =
    `<table class="data-table"><thead><tr><th>Quantity</th><th>This pipeline (week6.json)</th><th>week6_exercises.ipynb</th><th>Match</th></tr></thead><tbody>` +
    D.sanity.map((s) => `<tr><td>${esc(s.what)}</td><td>${esc(show(s.ours))}</td><td>${esc(show(s.notebook))}</td><td>${s.ok ? "yes" : "<strong>no</strong>"}</td></tr>`).join("") +
    `</tbody></table>`;
  const ok = summarise(PAIRS, "a", CUT(), TOPK());
  $("validation-text").innerHTML =
    `<p>Every check lives in <a href="week6/week6_gonuts.ipynb">week6_gonuts.ipynb</a>; the first is also asserted on every pipeline run:</p><ul>` +
    `<li>The hand-built TF-IDF matrix equals scikit-learn's with <code>smooth_idf=False, norm=None</code>, <code>idf_ − 1</code> and a division by |d| (all ${int(D.corpus.types)} columns).</li>` +
    `<li>Per-term contributions add up to the cosine for every one of the ${PAIRS.length} pairs, names in and masked.</li>` +
    `<li>Shortest paths checked by hand against <code>week1_edges.tsv</code>: a pair linked in one direction only, a distance-2 pair through a named middle page, and an unreachable pair.</li>` +
    `<li>The ${S.nameDriven45.n}-of-${S.nameDriven45.of} count of name-driven unlinked top-1 pairs is reproduced with the exercise notebook's rule.</li>` +
    `<li>The permutation null's mean equals the overall mean at every distance (largest deviation ${pct(D.null.nullMeanMaxDev, 1)}), as it must under label shuffling.</li>` +
    `<li>This page recomputes the fates and the cross-tab in the browser: ${ok.survive} survive and ${ok.collapse} collapse under (a), as in the pipeline (npm run validate:week6 checks all three definitions).</li></ul>`;
  const t = D.meta.timings;
  $("wk6-meta").textContent =
    `Week 6 analysis last generated: ${new Date(D.meta.generatedAt).toLocaleString()} (pipeline ${t.total}s; scikit-learn ${D.meta.versions.sklearn}, networkx ${D.meta.versions.networkx}). ${D.meta.datasetNote}`;
}

function renderLlm() {
  const box = D.llmGrading;
  $("llm-intro").innerHTML =
    `We gave an LLM (Claude) this prompt and nothing else: <em>“${esc(box.prompt)}”</em> Then we graded the result against everything above.`;
  $("llm-paragraph").textContent = box.paragraph;
  $("llm-claims").innerHTML = box.annotations
    .map((a) => `<div class="llm-claim"><p><strong>Claim:</strong> ${esc(a.claim)}</p><p class="verdict">${esc(a.verdict)}</p><p>${a.why}</p></div>`)
    .join("");
}

/* ---------------- 7. toy ---------------- */
function renderToy() {
  const PAIRS_URL = new URL(`../../data/processed/${D.widget.file}`, import.meta.url);
  $("toy-lede").textContent =
    `Pick a character and one of its ${D.widget.k} closest pages to see the cosine taken apart into words, with names marked, and what is left when the title-token ` +
    `names are masked. It demonstrates per-word contributions. It isn't evidence for anything above.`;
  $("toy-caption").textContent =
    `${D.corpus.label}; ${D.corpus.tfidfLabel}. Bars: the five largest per-word contributions, then the rest. Pink: a title token (definition (a)); yellow: a pronoun. ` +
    `Distance on the undirected Week 1 graph, all ${P.id.length} pages.`;
  const order = P.id.map((_, i) => i).sort((a, b) => nm(a).localeCompare(nm(b)));
  $("toy-a").innerHTML = `<option value="">Choose…</option>` + order.map((i) => `<option value="${i}">${esc(nm(i))}</option>`).join("");
  let data = null, loading = null;
  const load = () => {
    if (!loading) {
      $("toy-status").textContent = "Loading the neighbour lists (about 0.6 MB, once)…";
      loading = fetch(PAIRS_URL).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      });
    }
    return loading;
  };
  const show = () => {
    const i = $("toy-a").value, k = $("toy-b").value;
    if (i === "" || k === "" || !data) return;
    const nb = data.nb[+i][+k], mask = $("toy-mask").checked;
    const terms = mask ? nb.tA : nb.t, cos = mask ? nb.cosA : nb.cos;
    setReadout($("toy-status"),
      `<strong>${wiki(+i)} ↔ ${wiki(nb.j)}</strong> · ${distText(nb.d)} · cosine ${f3(nb.cos)} names in, ${f3(nb.cosA)} with title tokens masked ` +
      `(${f3(nb.cosB)} with the capitalisation filter, ${f3(nb.cosC)} with titles + lead names)<br>${chips(terms, cos, "a")}`);
    stackedBar($("toy-chart"), terms, cos, "a", $("toy-status"));
  };
  const fillB = () => {
    const i = $("toy-a").value;
    if (i === "" || !data) return;
    $("toy-b").innerHTML = data.nb[+i].map((nb, k) => `<option value="${k}">${k + 1}. ${esc(nm(nb.j))} (${f3(nb.cos)}, ${distText(nb.d)})</option>`).join("");
    show();
  };
  $("toy-a").addEventListener("change", async () => {
    try {
      data = await load();
    } catch (e) {
      loading = null;
      $("toy-status").textContent = `Could not load the neighbour lists (${e.message}). Run "npm run analyze:week6" to generate them.`;
      return;
    }
    fillB();
  });
  $("toy-b").addEventListener("change", show);
  $("toy-mask").addEventListener("change", show);
  onWidthChange($("toy-chart"), show);
}
