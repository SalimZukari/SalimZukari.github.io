# 🕸️ Social Graphs & Interactions — Group Site

s264009, s263994, s264007

Our group's weekly posts for the **Social Graphs and Interactions** course (DTU 02805),
built as a week hub: `index.html` is a landing page with a card for each week, and each
week's post lives at `weeks/weekN.html`. Most weeks work the shared Marvel Wikipedia
character network with that week's toolkit.

Course home: https://sunelehmann.com/socialgraphs2026-web/index.html

## Weeks

| Week | Course topic | Our post | Status |
|------|---------------|----------|--------|
| 1 | Networks | [Marvel Network Explorer](weeks/week1.html) — degree, density, components, articulation points | Live |
| 2 | Models & null models | [The Friendship Paradox](weeks/week2.html) — degree-preserving null model on Marvel | Live |
| 3 | Who matters, and why | [Who Holds the Marvel Universe Together?](weeks/week3.html) — brokers, robustness, six degrees of Spider-Man | Live |
| 4 | Communities & backbones | [Solid Cores, Moving Borders](weeks/week4.html) — where are the borders of philosophy? Louvain stability, Infomap, overlap, disparity backbone on the philosophers network | Live |
| 5 | The language half · NLP I | [Fame Buys Length, Not New Words](weeks/week5.html) — does fame buy you words? Heaps' curves with the most-linked Marvel characters read first, against 500 random page orders | Live |
| 6 | NLP II | [Strangers in the Graph Are Mostly Namesakes](weeks/week6.html) — names or meaning? TF-IDF closeness against network distance, three name masks, a node-label permutation null and 41 pairs read by hand | Live |
| 7 | NLP III | [Named Together, Mostly Linked Already](weeks/week7.html) — can the prose rebuild the graph? A spaCy sentence co-mention network on the page subjects against the undirected Week 1 links, split by provenance (own page vs third-party page), against 1,000 degree-preserving rewirings, with 60 pairs read by hand | Live |
| 8 | Networks × language | — | Coming |

The Week 1 page includes a dedicated **🧠 Course Exercise** section mapping the Week 1
questions (degree, degree sums, average degree, density, degree distribution, in/out-degree,
most-connected characters, structural importance) onto the relevant parts of the page.

## Dataset

Weeks 1–3 use the **frozen Week 1 Marvel Wikipedia network dataset** (checked against the
course data page each week — no newer Marvel snapshot has been published as of Week 3):

- 303 Marvel character pages from Wikipedia's
  [Category:Marvel Comics superheroes](https://en.wikipedia.org/wiki/Category:Marvel_Comics_superheroes)
  (`data/raw/week1_nodes.tsv`)
- 1,784 directed edges, `A → B` meaning A's Wikipedia article links to B's
  (`data/raw/week1_edges.tsv`)

17 characters in the roster have no edges at all — every analysis script loads the **node
roster first** so these isolated characters are never accidentally dropped.

Week 4 switches to the course's **philosophers network** (the course dataset's one exception), with Marvel as the contrast:

- `data/raw/week4_philosophers_nodes.tsv`: 1,444 philosophers born before 1900, from Wikipedia's seven
  "List of philosophers born in the …" lists (frozen snapshot 2026-09-15), with `era` and `subfields` columns
- `data/raw/week4_philosophers_edges.tsv`: 11,135 directed edges with a weight (how many times A's article links B's);
  summed over both directions: 9,140 undirected links, giant component 1,374 / 9,139
- `data/raw/week4_edges_weighted.tsv`: the 1,784 Marvel edges with the same kind of weight (snapshot 2026-09-06)
- `data/raw/week4_wikidata_movement_cache.json`: Wikidata P135 "movement" labels for the philosophers, fetched once
  (2026-09-23) and cached so the pipeline runs offline

All three TSVs were downloaded from the course data page on 2026-09-23 and are byte-identical to the class hand-outs.

Week 5 adds the text of the same 303 Marvel pages:

- `data/raw/marvel_pages.zip`: 303 plain-text Wikipedia articles, one per Week 1 node (the course's week 5 release, frozen
  snapshot 2026-08-26; 1.8 MB, 4.4 million characters). File names are URL-encoded node ids. Committed as downloaded, so the
  pipeline runs offline; it joins onto `week1_nodes.tsv` / `week1_edges.tsv` by node id.

Week 6 reuses those files and adds one file of our own:

- `data/raw/week6_hand_labels.tsv`: our reading of the 41 close-but-far page pairs (namesake / mantle / story / template / pronoun),
  one line of evidence each. Written by hand, not downloaded; the header says how it was made and why it is not blind.

Week 7 reuses the same three files and adds two of our own:

- `data/raw/week7_ner_gold_sample.tsv`: the 7.8 reference set, 80 sentences (seed-42 draw) with 174 hand-labelled PERSON spans.
  Labelled by Claude (the AI assistant on the project) before any model output was seen; one annotator, not blind-checked by the group.
- `data/raw/week7_edge_labels.tsv`: our reading of a seed-7 sample of 40 text-only and 20 link-only page pairs, one reason each.
  Written by Claude from a reading sheet without link status or flags; not blind-checked by the group. The header gives the categories.

The untouched 7.8 spaCy output (`ner_mentions_raw.tsv`, 4.2 MB) is not committed: the pipeline re-runs spaCy, caches the result in
`data/cache/` and, when the file sits in the sibling `week7/` working folder, checks its row count and a hash of its columns.

## Analysis pipelines

Each live week with a computed dashboard has its own analysis script, writing a single
JSON file that its page reads at runtime — nothing on those pages is hard-coded.

**Week 1 — `scripts/analyze.py` → `data/processed/analysis.json`.** Builds a directed
graph (in-/out-degree) and its undirected counterpart (degree, density, components,
articulation points) with NetworkX: node/edge counts, degree rankings and distributions,
connected components, articulation points, sanity checks (`Σin-degree = m`,
`Σdegree = 2m`, `density = m / max edges`, etc.), and auto-generated "Aha!" findings.

**Week 2 — `scripts/week2_analyze.py` → `data/processed/week2.json`.** The friendship paradox
on the Marvel giant component: degree CCDFs for BA(5000), Marvel and their G(n, m) controls,
1,000 sampled (person, friend) pairs per network, each character's "out-popularity'd rate",
and a 500-run degree-preserving null model. A straight port of `weeks/week2/week2_gonuts.ipynb`
(seed 2026, same sampling order), so it reproduces the notebook's numbers exactly; histogram
bins come from `np.histogram`, the same binning the notebook's figures used. Takes about
1.5 minutes. The write-up is `weeks/week2/week2_gonuts.md`.

**Week 3 — `scripts/week3_analyze.py` → `data/processed/week3.json`.** Centralities
(degree, closeness, harmonic, betweenness, PageRank) against a 200-run degree-preserving
shuffle null, targeted-removal robustness curves, degree assortativity, team homophily,
and the adjacency used by the in-browser six-degrees-of-Spider-Man widget. Team labels come
from the Wikidata API (property P463, "member of"); the first run fetches and caches them to
`data/raw/week3_wikidata_team_cache.json`, so later runs are offline and reproducible. See
`weeks/week3/week3_gonuts.ipynb` for the exploration and validation cells.

**Week 4 — `scripts/week4_analyze.py` → `data/processed/week4.json` + `weeks/week4/figures/`.** Louvain with ten seeds
(NMI matrix, consensus partition, per-philosopher stability), modularity against configuration-model, double-edge-swap and
G(n, m) nulls for the philosophers and Marvel, Infomap (undirected and directed, with its own shuffle null), k-clique
communities (k = 3–6), our own link clustering (Ahn, Bagrow & Lehmann 2010), weighted Louvain against a
weight-permutation null, our own disparity filter (course table, thresholds, a 0.001-step α sweep, the break point and
its articulation point, the single-link "hinges"), a precomputed backbone layout, static figures and the LLM box. Shared
helpers live in `scripts/netlib.py` (generalised from `weeks/week3/network_utils.py`). Heavy steps are cached in
`data/processed/.week4_cache/` (git-ignored), keyed by a hash of the inputs; `python scripts/week4_analyze.py --no-cache`
recomputes everything (about 2–3 minutes) and prints a runtime summary and a sanity table against the course page.
`scripts/week4_validate_browser.mjs` (`npm run validate:week4`) checks the page's in-browser computations
(`src/js/week4_core.js`) against the JSON. `weeks/week4/week4_gonuts.ipynb` holds the exploration and validation cells.

**Week 5 — `scripts/week5_analyze.py` → `data/processed/week5.json`, `data/processed/week5_search.json` + `weeks/week5/figures/`.**
Page length against in-/out-/total degree (Spearman, outliers by rank gap), type counts at equal token budgets (exact rarefaction and
contiguous windows), and Heaps curves V(n) with the pages concatenated in eight orders (in-degree, out-degree, total degree, page
length; most or least first), with stopwords kept and removed, each against a band of 500 uniformly random page orders (seed 42) with
K and β fitted and empirical p-values for both. A second, length-matched shuffle tests what the zero-in-degree pages add at the end.
Every count states its tokenizer (spaCy's, or a `CountVectorizer` pattern), token counts are checked against raw-text regexes, and the
numbers worked out in the exercise notebook are recomputed and compared on every run. `week5_search.json` is the Bag-of-Words inverted
index behind the page's toy search box, loaded on first use. The loader, tokenization and raw-text checks are lifted from our exercise
notebook; degrees reuse `scripts/analyze.py`'s parsing. Tokenizing and the shuffles are cached in `data/processed/.week5_cache/`
(git-ignored); `python scripts/week5_analyze.py --no-cache` recomputes everything (about 2 minutes) and prints a runtime summary.
`scripts/week5_validate_browser.mjs` (`npm run validate:week5`) checks the page's in-browser fit and search ranking
(`src/js/week5_core.js`) against the JSON. `weeks/week5/week5_gonuts.ipynb` holds the exploration and validation cells.

**Week 6 — `scripts/week6_analyze.py` → `data/processed/week6.json`, `data/processed/week6_pairs.json` + `weeks/week6/figures/`.**
TF-IDF exactly as the course page defines it (tf = count/|d|, idf = ln(N/df), no smoothing; checked against a corrected scikit-learn
reconstruction) under the Week 6 tokenizer, shortest-path distance for all 45,753 page pairs on the undirected Week 1 graph
(unreachable kept as a category), and every cosine split into per-word contributions. Each page's top-1 neighbour is the "close"
set; pairs at distance ≥ 3 or unreachable are "far". Names are masked under three definitions (title tokens; the 6.5 capitalisation
filter; titles plus lead-sentence names), each pair's fate recorded, and the mean cosine at each distance compared with 1,000
node-label shuffles (seed 42), names in and masked. Robustness reruns the selection with counts, PPMI- and Word2Vec-averaged page
vectors; the hand labels are cross-tabulated against the automatic name-share rule. The §0.2 numbers from the exercise notebook are
recomputed and compared on every run. `week6_pairs.json` (each page's 8 closest pages with their top words) feeds the page's toy
widget and loads on first use. The shuffles and Word2Vec are cached in `data/processed/.week6_cache/` (git-ignored);
`--no-cache` recomputes everything (about a minute). `scripts/week6_validate_browser.mjs` (`npm run validate:week6`) checks the
page's in-browser fates, cross-tab and stacked bars (`src/js/week6_core.js`) against the JSON. `weeks/week6/week6_gonuts.ipynb`
holds the exploration and validation cells. Needs `gensim` for the Word2Vec row (no GloVe download).

**Week 7 — `scripts/week7_analyze.py` (+ `scripts/week7_ner.py`) → `data/processed/week7.json`, `data/processed/week7_evidence.json`.**
Re-runs the 7.8 spaCy pipeline (`en_core_web_sm`, one paragraph per document, lemmatizer off) and the 7.8 resolution rules, which live in
`week7_ner.py` (lifted from the exercise notebook), and reproduces every 7.8 number before applying anything new: P/R on the gold sample,
the 1,848 / 8,401 sentence network, 640 page-subject edges at 64% hyperlinked. Then it maps each of the 303 pages to at most one
resolved entity (title_name + alias table + a stated mantle rule), compares sentence co-mention with the undirected Week 1 links on the
mapped pages (precision, recall, own-page vs third-party provenance, a mention baseline), computes the share hyperlinked per co-mention
weight bin against 1,000 degree-preserving double-edge-swap rewirings (seed 7), runs four robustness rows (paragraph window, raw PERSON
spans, ≥ 1 mention, list sentences dropped), and cross-tabulates the hand labels against automatic flags. `week7_evidence.json` (the
sentences behind each pair and every pair's fate under each construction) loads lazily. The spaCy output (parquet), the rewiring null and
the hand-label reading sheet are cached in `data/cache/` (git-ignored), keyed on the corpus hash and the spaCy and model versions;
`--no-cache` recomputes everything (about 5 minutes for spaCy plus 3 for the null; 25 seconds cached). `scripts/week7_validate_browser.mjs`
(`npm run validate:week7`) checks the page's in-browser bin shares, precision, link directions and cross-tabs (`src/js/week7_core.js`)
against the JSON. `weeks/week7/week7_gonuts.ipynb` holds the exploration and validation cells. Needs `spacy` + `en_core_web_sm` and
`pyarrow` (for the parquet cache); no transformer models.

## Running locally

Requirements: Python 3 with `pandas`, `networkx` (≥ 3.4, for `forceatlas2_layout`), `numpy`, `scipy`,
`matplotlib`, `scikit-learn` and `infomap` (Week 4), `spacy` with its `en_core_web_sm` model (Week 5:
`python -m spacy download en_core_web_sm`), `gensim` (Week 6), `pyarrow` (Week 7's cache), Node (for `validate:week4` … `validate:week7`), and any static file server.

```bash
# 1. Regenerate the analyses from the raw dataset
npm run analyze          # Week 1 -> data/processed/analysis.json
npm run analyze:week2    # Week 2 -> data/processed/week2.json
npm run analyze:week3    # Week 3 -> data/processed/week3.json (+ weeks/week3/figures/, git-ignored)
npm run analyze:week4    # Week 4 -> data/processed/week4.json + weeks/week4/figures/
npm run validate:week4   # Week 4 in-browser computations vs the Python output
npm run analyze:week5    # Week 5 -> data/processed/week5.json, week5_search.json + weeks/week5/figures/
npm run validate:week5   # Week 5 in-browser fit and search ranking vs the Python output
npm run analyze:week6    # Week 6 -> data/processed/week6.json, week6_pairs.json + weeks/week6/figures/
npm run validate:week6   # Week 6 in-browser fates, cross-tab and stacked bars vs the Python output
npm run analyze:week7    # Week 7 -> data/processed/week7.json, week7_evidence.json (spaCy cached in data/cache/)
npm run validate:week7   # Week 7 in-browser bin shares, precision, link directions and cross-tabs vs the Python output

# 2. Serve the site locally (any static server works)
npm start
# then open http://localhost:8080 (the hub) — or any other free port, e.g.
# npx http-server . -p 8099 -c-1 if 8080 is taken on your machine
```

If you don't have Node/npm, any static server works, e.g. `python -m http.server 8080`.
Opening `index.html` directly via `file://` will **not** work — the browser blocks the
`fetch()` of the analysis JSON files under the `file://` protocol.

## Project structure

```
index.html                    # hub page: week-card grid (src/js/hub.js + weeks.js)
weeks/
  week1.html                  # Week 1 — Marvel Network Explorer
  week2.html                  # Week 2 — The Friendship Paradox
  week3.html                  # Week 3 — Who Holds the Marvel Universe Together?
  week4.html                  # Week 4 — Solid Cores, Moving Borders (philosophers)
  week5.html                  # Week 5 — Fame Buys Length, Not New Words (Marvel pages as text)
  week6.html                  # Week 6 — Strangers in the Graph Are Mostly Namesakes (TF-IDF vs network distance)
  week7.html                  # Week 7 — Named Together, Mostly Linked Already (co-mention vs hyperlinks)
  week2/                      # week2_gonuts.ipynb, week2_gonuts.md, figures/*.png (embedded in the .md)
  week3/                      # week3_gonuts.ipynb, week3_gonuts.md (figures/ is regenerated and git-ignored)
  week4/                      # week4_gonuts.ipynb, week4_gonuts.md, figures/*.png
  week5/                      # week5_gonuts.ipynb, week5_gonuts.md, figures/*.png
  week6/                      # week6_gonuts.ipynb, week6_gonuts.md, figures/fig1_names_or_meaning.png
  week7/                      # week7_gonuts.ipynb, week7_gonuts.md (no static figures)
week2.html                    # redirect stub -> weeks/week2.html (old links)
src/css/styles.css            # shared dark/comic visual design system
src/js/
  weeks.js                    # the week manifest — the only place a week is registered
  tooltip.js                  # shared tooltip + readout helpers used by every chart (hover, focus, tap)
  hub.js                      # renders the hub's card grid from weeks.js
  weeknav.js                  # shared chrome on every week page (hub link, switcher, prev/next)
  data.js, main.js, charts.js, network.js, hero.js, experiments.js   # Week 1 dashboard
  week2.js                    # Week 2 page
  week3.js                    # Week 3 page
  week4.js, week4_core.js     # Week 4 page; week4_core.js = pure computations shared with the Node validator
  week5.js, week5_core.js     # Week 5 page; week5_core.js = power-law fit + Bag-of-Words ranking, shared with the Node validator
  week6.js, week6_core.js     # Week 6 page; week6_core.js = fate rule, cross-tab, stacked-bar segments, shared with the Node validator
  week7.js, week7_core.js     # Week 7 page; week7_core.js = bin shares, precision per setting, link direction, cross-tabs, shared with the Node validator
data/raw/                     # frozen course snapshots (Marvel weeks 1 + 4 + 5, philosophers week 4) + Wikidata caches + week6_hand_labels.tsv + week7_ner_gold_sample.tsv + week7_edge_labels.tsv
data/cache/                   # git-ignored: Week 7 spaCy output (parquet), rewiring null, reading sheet
data/processed/               # analysis.json (Week 1), week2.json (Week 2), week3.json (Week 3), week4.json (Week 4), week5.json + week5_search.json (Week 5), week6.json + week6_pairs.json (Week 6), week7.json + week7_evidence.json (Week 7)
scripts/analyze.py            # Week 1 pipeline ("npm run analyze")
scripts/week2_analyze.py      # Week 2 pipeline ("npm run analyze:week2")
scripts/week3_analyze.py      # Week 3 pipeline ("npm run analyze:week3")
scripts/week4_analyze.py      # Week 4 pipeline ("npm run analyze:week4")
scripts/netlib.py             # shared loaders, nulls, NMI, modularity, partition helpers
scripts/week5_analyze.py      # Week 5 pipeline ("npm run analyze:week5")
scripts/week6_analyze.py      # Week 6 pipeline ("npm run analyze:week6")
scripts/week7_analyze.py      # Week 7 pipeline ("npm run analyze:week7")
scripts/week7_ner.py          # Week 7: the 7.8 spaCy run and resolution rules, as a library
scripts/week4_validate_browser.mjs   # "npm run validate:week4"
scripts/week5_validate_browser.mjs   # "npm run validate:week5"
scripts/week6_validate_browser.mjs   # "npm run validate:week6"
scripts/week7_validate_browser.mjs   # "npm run validate:week7"
```

### Adding a new week

1. Add one entry to the `WEEKS` array in `src/js/weeks.js` (`status: "live"`, `title`,
   `teaser`, `href: "weeks/weekN.html"`). The hub grid and every week page's switcher
   re-render from this manifest automatically — nothing else references the week list.
2. Add `weeks/weekN.html`, following an existing week page: link `../src/css/styles.css`
   and any scripts with `../src/js/...`, and call `initWeekNav(N)` from
   `../src/js/weeknav.js` at the bottom of the page for the shared chrome.
3. If the week needs its own computed data, add `scripts/weekN_analyze.py` writing
   `data/processed/weekN.json`, and an `analyze:weekN` script in `package.json`.
4. For interactive marks, bind `bindTip` from `src/js/tooltip.js` (hover, keyboard focus and
   touch in one call) and put a `<p class="w4-readout" aria-live="polite">` under the chart
   that keeps the last selection — hover alone never fires on a phone. Give marks smaller than
   ~10px an invisible hit area (see `addHitDots` in `charts.js`).

## GitHub Pages

This is a plain static site (HTML/CSS/JS + D3 via CDN) with no build step and only
relative paths, so it deploys as-is:

1. Push this repository to GitHub.
2. In **Settings → Pages**, set the source to the `main` branch, root folder (`/`).
3. Share the published `https://<user>.github.io/<repo>/` URL.

## Reproducibility

If a dataset changes, drop the new raw file(s) into `data/raw/`, re-run the matching
`npm run analyze...` script, and commit the regenerated JSON — each week's page picks up
the new numbers automatically since nothing is hard-coded into its HTML/JS.

## Attribution

No official Marvel artwork, logos, or trademarks are used. All visual design (colors,
type, layout, iconography) is original, only inspired by comic-book and network-diagram
aesthetics. Character data and descriptions come from Wikipedia via the course dataset.
