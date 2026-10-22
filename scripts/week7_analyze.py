"""
Marvel Wikipedia pages — Week 7 analysis pipeline ("Can the prose rebuild the graph?").

Reads the frozen course files in data/raw/:

  marvel_pages.zip                 303 plain-text Wikipedia articles
  week1_nodes.tsv, week1_edges.tsv the same 303 characters as a directed link network
  week7_ner_gold_sample.tsv        80 hand-labelled sentences, 174 PERSON spans (7.8; one annotator)
  week7_edge_labels.tsv            our reading of a seeded sample of text-only and link-only pairs

and computes every number used by weeks/week7.html and weeks/week7/week7_gonuts.md:

  1. the 7.8 spaCy run (en_core_web_sm, paragraph = one non-empty line), cached under
     data/cache/ (git-ignored) and checked against week7/ner_mentions_raw.tsv when that
     file is present; the gold-sample P/R, raw and after the 7.8 resolution rules
  2. the 7.8 sentence and paragraph co-occurrence networks, reproduced (1,848 / 8,401 and
     640 page-subject edges at 64% hyperlinked) before any new choice is applied
  3. the entity -> page mapping (title_name + alias table, with a stated mantle rule),
     every unmapped page with its reason
  4. the page-subject comparison: co-mention pairs vs undirected hyperlink pairs, split by
     provenance (own-page sentences vs third-party pages), the mention baseline, text-only
     and link-only pairs
  5. the hero: share hyperlinked by co-mention weight, against >= 1,000 degree-preserving
     double-edge-swap rewirings of the undirected Week 1 graph, for each provenance x
     list-sentence setting
  6. robustness: window, instrument (raw PERSON vs resolved), node threshold, list sentences
  7. the hand labels against automatic flags, the LLM box, and the evidence sentences for
     the pairs the page shows (-> data/processed/week7_evidence.json, loaded lazily)

The spaCy run and every resolution rule live in scripts/week7_ner.py, lifted from
week7/week7_exercises.ipynb (7.8). Selection rules (>= 3 mentions, >= 6 entities = list
sentence, the weight bins, the mantle rule, the comic-title regex, the hand-label seed) are
fixed in the constants below and were written down before the figure was drawn.

Usage:
    python scripts/week7_analyze.py [--no-cache]
    (or: npm run analyze:week7)
"""

import hashlib
import json
import pickle
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone
from itertools import combinations
from pathlib import Path

import networkx as nx
import numpy as np
import pandas as pd
from networkx.algorithms import community

sys.path.insert(0, str(Path(__file__).resolve().parent))
import analyze as week1  # noqa: E402  (reuses its week1_*.tsv parsing)
import netlib  # noqa: E402  (giant_component)
import week7_ner as W  # noqa: E402  (the 7.8 spaCy run and resolution rules)

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
PROCESSED_DIR = ROOT / "data" / "processed"
CACHE_DIR = W.CACHE_DIR
OUTPUT_PATH = PROCESSED_DIR / "week7.json"
EVIDENCE_PATH = PROCESSED_DIR / "week7_evidence.json"
LABELS_PATH = RAW_DIR / "week7_edge_labels.tsv"
RAW_MENTIONS_CHECK = ROOT.parent / "week7" / "ner_mentions_raw.tsv"   # the 7.8 output, never committed

COURSE_WEEK_URL = "https://sunelehmann.com/socialgraphs2026-web/weeks/week7.html"
DATA_PAGE_URL = "https://sunelehmann.com/socialgraphs2026-web/data/"

# --- selection rules, fixed before the results were read ---------------------
MIN_MENTIONS = 3          # node threshold (7.8): resolved entities with >= 3 mentions
LIST_CUT = 6              # a "list sentence" names >= 6 entities (7.8's cutoff)
BINS = [(1, 1, "1"), (2, 2, "2"), (3, 5, "3–5"), (6, 10, "6–10"), (11, 10**9, "11+")]
N_REWIRE = 1000           # degree-preserving rewirings of the undirected Week 1 graph
REWIRE_SEED = 7
SWAPS_PER_EDGE = 10
HAND_SEED = 7             # seed of the hand-label sample
N_TEXT_ONLY = 40          # text-only pairs to read
N_LINK_ONLY = 20          # link-only pairs to read
COMIC_TITLE = r"(?:\s*(?:vol\.|Vol\.|\(vol\.|\(Vol\.)|\s*#\s?\d)"   # right after the name: "Black Panther #25", "Hulk (vol. 2"
# The mantle rule. A codename in the 7.8 NOT_MERGED list (several holders with pages) maps to
# the page whose title is that codename with no holder in brackets, the mantle page. A holder
# page ("Ghost_Rider_(Danny_Ketch)") maps through the holder's name. With no mantle page the
# codename maps nowhere. Version pages (Ultimate, Mangaverse, the film series) never take the
# main character's name. Every other page maps through title_name + the alias table.
VERSION = {"Ultimate_Marvel_character", "Marvel_Mangaverse", "X-Men_film_series"}
GENERIC = {"character", "characters", "Marvel_Comics", "comics", "Marvel"}
DESCRIPTOR = {"Inhuman", "Morituri", "New_Universe", "Heroes_for_Hire", "android"}
# -----------------------------------------------------------------------------
LOUVAIN_SEED = 42
FATE_ORDER = ["spine", "paragraph", "raw", "thr1", "nolist"]
MAX_EVIDENCE = 4          # sentences kept per pair in the evidence file
SENT_CHARS = 320
CACHE_VERSION = "w7-v1"

USE_CACHE = "--no-cache" not in sys.argv
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")   # the log prints ≥ and – on a cp1252 console
TIMINGS = {}

# Numbers worked out in week7/week7_exercises.ipynb (7.8). Only ever compared with what this
# script computes (the sanity table); nothing on the page reads them.
NOTEBOOK = {
    "paragraphs": 15793, "sentences": 38763, "spans": 94099,
    "labels": {"PERSON": 33645, "ORG": 24927, "DATE": 7561, "GPE": 7042, "CARDINAL": 4224,
               "NORP": 2954, "WORK_OF_ART": 2581, "ORDINAL": 2353},
    "rawPR": [0.84, 0.49], "rawTrimPR": [0.86, 0.50], "resolvedPR": [0.92, 0.64],
    "personMentions": 38488, "names": 6967, "entities": 6930,
    "sentence": {"nodes": 1848, "edges": 8401, "pageEdges": 640, "hyper": 0.64, "louvain": 18, "q": 0.579},
    "paragraph": {"nodes": 1901, "edges": 18630, "pageEdges": 1010, "hyper": 0.56, "louvain": 14, "q": 0.497},
    "nmi": 0.47, "listSentences": 56, "listPairs": 1149, "edgeSentences": 7523, "listOnlyEdges": 624,
    "bpStorm": 28, "mkSpidey": 7, "spideyVenom": 106,
}


def log(msg=""):
    print(msg, flush=True)


def r3(x):
    """Shares are shipped with four decimals so the page's own rounding (and its
    in-browser recomputation) never disagrees with a doubly rounded value."""
    return None if x is None else round(float(x), 4)


class timed:
    def __init__(self, name):
        self.name = name

    def __enter__(self):
        self.t = time.time()
        log(f"[{self.name}] ...")

    def __exit__(self, *a):
        TIMINGS[self.name] = round(time.time() - self.t, 1)
        log(f"[{self.name}] done in {TIMINGS[self.name]}s")


def disamb(page):
    mm = re.search(r"\((.*)\)$", page)
    return mm.group(1) if mm else ""


# ----------------------------------------------------------------------
# Entity -> page mapping
# ----------------------------------------------------------------------
def page_targets(nodes):
    """page -> (entity name it should map to, or None, and the rule that decided)."""
    subj = W.subjects(nodes)
    groups = defaultdict(list)
    for p in nodes.node_id:
        groups[subj[p][0]].append(p)
    out = {}
    for canon, ps in groups.items():
        generic = [p for p in ps if disamb(p) in GENERIC or disamb(p) == ""]
        for p in ps:
            d = disamb(p)
            holder = d and d not in GENERIC | VERSION | DESCRIPTOR
            holder_name = W.ALIAS_OF.get(d.replace("_", " "), d.replace("_", " ")) if holder else None
            if canon in W.NOT_MERGED:
                if p in generic and len(generic) == 1:
                    out[p] = (canon, "mantle page")
                elif holder:
                    out[p] = (holder_name, "holder page")
                else:
                    out[p] = (None, "mantle, no mantle page")
            elif len(ps) == 1:
                out[p] = (None, "version page") if d in VERSION else (canon, "title")
            elif p in generic and len(generic) == 1:
                out[p] = (canon, "title")
            elif holder:
                out[p] = (holder_name, "holder page")
            else:
                out[p] = (None, "version page")
    return out


def page_mapping(nodes, persons, net_entities, targets):
    """page -> dict(entity, status, reason). status 'mapped' only if the entity is a network node."""
    counts = persons.entity.value_counts()
    out = {}
    for p in nodes.node_id:
        e, rule = targets[p]
        if e is None:
            out[p] = {"entity": None, "status": rule, "rule": rule, "mentions": 0}
            continue
        c = int(counts.get(e, 0))
        if e in net_entities:
            status = "mapped"
        elif c > 0:
            status = "below threshold"
        else:
            status = "never a person"
        out[p] = {"entity": e, "status": status, "rule": rule, "mentions": c}
    return out


def never_person_reason(name, mentions):
    """Why a page's name never became a person mention: no span, or typed as something else."""
    labs = mentions.loc[mentions.name == name, "label"].value_counts()
    if labs.empty:
        return "no span", {}
    return "typed " + labs.index[0], {k: int(v) for k, v in labs.items()}


# ----------------------------------------------------------------------
# Sentence table with entities, and the page-subject pairs
# ----------------------------------------------------------------------
def unit_table(net_mentions, unit):
    """One row per unit with >= 2 distinct entities: (unit key..., entities)."""
    ents = W.unit_entities(net_mentions, unit)
    return ents


def page_pairs(units, ent_page, list_cut=LIST_CUT):
    """For every pair of mapped pages co-mentioned in a unit: per-unit records.
    units: Series indexed by (page, line[, sentence]) -> list of entities."""
    rec = defaultdict(list)   # (pa, pb) -> list of (unit key, n entities, provenance)
    for key, ents in units.items():
        src = key[0]
        mapped = sorted({ent_page[e] for e in ents if e in ent_page})
        if len(mapped) < 2:
            continue
        n = len(ents)
        for a, b in combinations(mapped, 2):
            rec[(a, b)].append((key, n, "own" if src in (a, b) else "third"))
    return rec


def weights(rec, provenance="all", lists="kept"):
    out = {}
    for pair, rows in rec.items():
        w = sum(1 for _, n, prov in rows
                if (provenance == "all" or prov == provenance) and (lists == "kept" or n < LIST_CUT))
        if w:
            out[pair] = w
    return out


def pr(cpairs, hyper):
    c = set(cpairs)
    both = len(c & hyper)
    return {"pairs": len(c), "hyper": len(hyper), "both": both,
            "precision": r3(both / len(c)) if c else None, "recall": r3(both / len(hyper)) if hyper else None}


def bin_of(w):
    for i, (lo, hi, _) in enumerate(BINS):
        if lo <= w <= hi:
            return i
    return None


def hyper_pairs(U, pages_set):
    return {tuple(sorted(e)) for e in U.edges() if e[0] in pages_set and e[1] in pages_set and e[0] != e[1]}


def direction(D, a, b):
    ab, ba = D.has_edge(a, b), D.has_edge(b, a)
    return "both" if ab and ba else "ab" if ab else "ba" if ba else "none"


def mention_pairs(persons, ent_page):
    """The plainest text network: A - B whenever A's page has a person mention resolved to B's entity."""
    mapped = set(ent_page.values())
    out = set()
    for page, ents in persons.groupby("page").entity.agg(set).items():
        if page not in mapped:
            continue
        for e in ents:
            q = ent_page.get(e)
            if q and q != page:
                out.add(tuple(sorted((page, q))))
    return out


# ----------------------------------------------------------------------
# One construction = instrument x window x threshold -> page-subject pairs
# ----------------------------------------------------------------------
class Construction:
    def __init__(self, key, label, persons, nodes, targets, unit, min_mentions, lists, U):
        self.key, self.label, self.lists = key, label, lists
        self.nm = W.network_mentions(persons, min_mentions)
        self.mapping = page_mapping(nodes, persons, set(self.nm.entity), targets)
        self.ent_page = {v["entity"]: p for p, v in self.mapping.items() if v["status"] == "mapped"}
        self.pages = set(self.ent_page.values())
        self.units = W.unit_entities(self.nm, unit)
        self.rec = page_pairs(self.units, self.ent_page)
        self.hyper = hyper_pairs(U, self.pages)
        self.w = {prov: weights(self.rec, prov, lists) for prov in ("all", "own", "third")}

    def summary(self):
        a, t = pr(self.w["all"], self.hyper), pr(self.w["third"], self.hyper)
        deg = Counter()
        for x, y in self.w["all"]:
            deg[x] += 1
            deg[y] += 1
        return {"key": self.key, "label": self.label, "mapped": len(self.pages),
                "hyper": len(self.hyper), "pairs": a["pairs"], "both": a["both"],
                "precision": a["precision"], "recall": a["recall"],
                "pairs3": t["pairs"], "precision3": t["precision"], "recall3": t["recall"],
                "textOnly": a["pairs"] - a["both"], "textOnly3": t["pairs"] - t["both"],
                "isolated": sorted(p for p in self.pages if deg[p] == 0)}

    def fate(self, pair):
        if pair[0] not in self.pages or pair[1] not in self.pages:
            return "unmapped"
        c, h = pair in self.w["all"], pair in self.hyper
        return "both" if c and h else "text" if c else "link" if h else "none"


# ----------------------------------------------------------------------
# The null: degree-preserving rewirings of the undirected Week 1 graph
# ----------------------------------------------------------------------
def rewire_graphs(U, n, seed):
    base = nx.Graph(U.edges())
    base.add_nodes_from(U.nodes())
    m = base.number_of_edges()
    deg0 = dict(base.degree())
    for s in np.random.default_rng(seed).integers(0, 2**31 - 1, size=n):
        H = base.copy()
        nx.double_edge_swap(H, nswap=SWAPS_PER_EDGE * m, max_tries=100 * m, seed=int(s))
        assert dict(H.degree()) == deg0, "rewiring changed a degree"
        yield H


def rewire_null(U, settings, n=N_REWIRE, seed=REWIRE_SEED):
    """settings: key -> {bin index: [pairs]}. Returns key -> array (n, n_bins) of the share of
    each bin's pairs that are edges in each rewiring (nan for an empty bin), plus every pair's
    edge frequency (for the analytic check)."""
    out = {k: np.full((n, len(BINS)), np.nan) for k in settings}
    all_pairs = sorted({p for by in settings.values() for ps in by.values() for p in ps})
    freq = Counter()
    for i, H in enumerate(rewire_graphs(U, n, seed)):
        for p in all_pairs:
            freq[p] += H.has_edge(*p)
        for k, by in settings.items():
            for b, pairs in by.items():
                if pairs:
                    out[k][i, b] = np.mean([H.has_edge(*p) for p in pairs])
    return out, {p: freq[p] / n for p in all_pairs}


def cached(name, key, fn):
    path = CACHE_DIR / f"week7_{name}-{key}.pkl"
    if USE_CACHE and path.exists():
        log(f"    (cache hit: {path.name})")
        with open(path, "rb") as f:
            return pickle.load(f)
    result = fn()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        pickle.dump(result, f)
    return result


# ----------------------------------------------------------------------
# Evidence sentences and automatic flags
# ----------------------------------------------------------------------
def surfaces(by_sent, key, entity):
    rows = by_sent.get(key, ())
    return sorted({W.LEAD.sub("", t) for t, e in rows if e == entity}, key=len, reverse=True)


def clip(text, marks, width=SENT_CHARS):
    """Shorten a long sentence around the highlighted names."""
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) <= width:
        return text
    pos = [text.find(mk) for mk in marks if mk and text.find(mk) >= 0]
    if not pos:
        return text[: width - 1] + "…"
    lo, hi = min(pos), max(pos)
    start = max(0, min(lo - 60, hi + 60 - width))
    end = min(len(text), start + width)
    return ("…" if start else "") + text[start:end].strip() + ("…" if end < len(text) else "")


def comic_title_hit(text, names):
    return any(re.search(re.escape(n) + COMIC_TITLE, text) for n in names if n)


def pair_flags(pair, rows, sent_text, by_sent, ent_of, creators, alias_pairs):
    """Automatic guesses for one co-mention pair (rows = its sentence records)."""
    a, b = ent_of[pair[0]], ent_of[pair[1]]
    n = len(rows)
    lst = sum(1 for _, k, _ in rows if k >= LIST_CUT)
    comic = sum(1 for key, _, _ in rows
                if comic_title_hit(sent_text[key], surfaces(by_sent, key, a) + surfaces(by_sent, key, b)))
    alias = (frozenset((a, b)) in alias_pairs) or (a in b) or (b in a)
    real = a in creators or b in creators
    return {"list": lst * 2 >= n, "comic": comic * 2 >= n, "alias": bool(alias), "real": bool(real),
            "nList": lst, "nComic": comic}


def code_guess(f):
    if f["alias"]:
        return "alias"
    if f["real"]:
        return "creator"
    if f["list"]:
        return "list"
    if f["comic"]:
        return "comic"
    return "relationship"


TEXT_LABELS = {
    "relationship": "relationship the editors didn't link",
    "list": "list or roster sentence",
    "comic": "comic title read as a person",
    "creator": "creator or other real person",
    "alias": "alias or identity (one character, two names)",
    "mention": "mention without interaction",
    "error": "NER or resolution error",
}
LINK_LABELS = {
    "pronoun": "subject only referred to by pronoun",
    "nonperson": "name typed as non-person and lost",
    "separate": "mentioned in a different sentence than the subject's name",
    "absent": "link not supported by the plain text",
}


def page_names(page, mapping, subj):
    names = set(subj[page][2]) | {W.title_name(page)}
    e = mapping[page]["entity"]
    if e:
        names |= {e, *W.ALIASES.get(e, [])}
    return sorted({n for n in names if n and len(n) > 2 and not n.startswith(("also known", "originally"))},
                  key=len, reverse=True)


def link_only_evidence(a, b, pages, mapping, subj, max_n=3):
    """Sentences on a's page that name b, and on b's page that name a (plain string match)."""
    out = []
    for src, other in ((a, b), (b, a)):
        names = page_names(other, mapping, subj)
        found = []
        for line in pages[src].split("\n"):
            for sent in W.SENTENCE_END.split(line):
                hit = next((n for n in names if re.search(r"(?<!\w)" + re.escape(n) + r"(?!\w)", sent)), None)
                if hit:
                    found.append({"page": src, "text": clip(sent, [hit]), "hl": [hit]})
        out.append({"page": src, "names": names, "n": len(found), "sents": found[:max_n]})
    return out


def link_guess(ev, persons_by_page, ent_of, pair):
    """Automatic guess for a link-only pair: is the other name in the text at all, and as a person?"""
    a, b = pair
    if ev[0]["n"] == 0 and ev[1]["n"] == 0:
        return "absent"
    pa, pb = persons_by_page.get(a, set()), persons_by_page.get(b, set())
    if ent_of[b] not in pa and ent_of[a] not in pb:
        return "nonperson"
    pron = re.compile(r"\b(?:he|she|his|her|him|they|their)\b", re.I)
    sents = [s["text"] for side in ev for s in side["sents"]]
    return "pronoun" if any(pron.search(t) for t in sents) else "separate"


def net_stats(G):
    deg = np.array([d for _, d in G.degree()])
    giant = G.subgraph(max(nx.connected_components(G), key=len))
    louv = sorted(community.louvain_communities(giant, weight="weight", seed=LOUVAIN_SEED), key=len, reverse=True)
    return {"nodes": G.number_of_nodes(), "edges": G.number_of_edges(),
            "meanDeg": round(float(deg.mean()), 1), "medianDeg": float(np.median(deg)), "maxDeg": int(deg.max()),
            "w1": r3(np.mean([w == 1 for *_, w in G.edges(data="weight")])), "giant": giant.number_of_nodes(),
            "louvain": len(louv), "q": round(community.modularity(giant, louv, weight="weight"), 3)}, louv


def read_labels(path=LABELS_PATH):
    if not path.exists():
        return None
    rows = [ln.rstrip("\n").split("\t") for ln in path.read_text(encoding="utf-8").splitlines()
            if ln.strip() and not ln.startswith("#")]
    head, body = rows[0], rows[1:]
    assert head == ["kind", "a", "b", "label", "note"], head
    return {(k, a, b): (lab, note) for k, a, b, lab, note in body}


# ----------------------------------------------------------------------
# main
# ----------------------------------------------------------------------
def main():
    t_start = time.time()
    out = {}

    with timed("load"):
        nodes, edges = week1.load_raw()
        pages = W.load_pages()
        names = sorted(pages)
        assert set(names) == set(nodes.node_id), "pages and nodes do not join"
        nodes = nodes.set_index("node_id").loc[names].reset_index()
        idx = {p: i for i, p in enumerate(names)}
        D = nx.DiGraph()
        D.add_nodes_from(names)
        D.add_edges_from(edges[["source", "target"]].itertuples(index=False))
        U = D.to_undirected()
        dist = dict(nx.all_pairs_shortest_path_length(U))
        giant = netlib.giant_component(U)
        wl = sorted(community.louvain_communities(giant, seed=LOUVAIN_SEED), key=len, reverse=True)
        wq = community.modularity(giant, wl)
        wcomm = {p: k for k, c in enumerate(wl) for p in c}
        comps = sorted(nx.connected_components(U), key=lambda c: (-len(c), min(c)))
        comp_of = {p: k for k, c in enumerate(comps) for p in c}
        net = {"nodes": len(names), "directedEdges": D.number_of_edges(), "undirectedEdges": U.number_of_edges(),
               "giantNodes": giant.number_of_nodes(), "giantEdges": giant.number_of_edges(),
               "isolates": sum(1 for p in U if U.degree(p) == 0), "louvain": len(wl), "q": r3(wq),
               "nPairs": len(names) * (len(names) - 1) // 2}

    # ------------------------------------------------------------------ 1. NER
    with timed("spaCy"):
        mentions, sentences, run = W.run_spacy(pages, use_cache=USE_CACHE, log=log)
        vers = W.versions()
        n_par = int(sentences.groupby(["page", "line"]).ngroups)
        labels = {k: int(v) for k, v in mentions.label.value_counts().items()}
        check = {"available": RAW_MENTIONS_CHECK.exists()}
        if check["available"]:
            rawf = pd.read_csv(RAW_MENTIONS_CHECK, sep="\t", keep_default_na=False, quoting=3)
            check.update({"rows": len(rawf), "hash": W.mention_hash(rawf), "ours": W.mention_hash(mentions),
                          "match": W.mention_hash(rawf) == W.mention_hash(mentions) and len(rawf) == len(mentions)})
            log(f"    raw mention file check: {check}")
        sent_text = {tuple(k): t for k, t in zip(sentences[W.UNIT].itertuples(index=False), sentences.text)}

    with timed("7.8 reproduced"):
        gold, gold_info = W.load_gold(pages)
        assert gold_info["sampleMatches"], "gold sample is not the seed-42 draw"
        res0, majority = W.resolve_mentions(mentions, nodes)
        persons0 = res0[res0.is_person]
        ev = {"raw": W.evaluate(res0, res0.label == "PERSON", gold),
              "rawTrim": W.evaluate(res0, res0.label == "PERSON", gold, trim=True),
              "resolved": W.evaluate(res0, res0.is_person, gold, trim=True)}
        outc = W.gold_outcomes(res0, gold)
        wrong = outc[outc.outcome.str.startswith("wrong label")]
        nm0 = W.network_mentions(persons0)
        S0 = W.cooccurrence_graph(nm0, W.UNIT)
        P0 = W.cooccurrence_graph(nm0, ["page", "line"])
        s0, louvS = net_stats(S0)
        p0, louvP = net_stats(P0)
        subj = W.subjects(nodes)
        page_of = {}
        for p in names:
            page_of.setdefault(subj[p][0], []).append(p)
        page_of = {c: min(ps, key=len) for c, ps in page_of.items()}
        for st, G in ((s0, S0), (p0, P0)):
            bp = [(a, b) for a, b in G.edges() if a in page_of and b in page_of]
            st["pageEdges"] = len(bp)
            st["hyper"] = r3(np.mean([U.has_edge(page_of[a], page_of[b]) for a, b in bp]))
        lab_s = {n: i for i, c in enumerate(louvS) for n in c}
        lab_p = {n: i for i, c in enumerate(louvP) for n in c}
        shared = sorted(set(lab_s) & set(lab_p))
        nmi_sp = netlib.nmi([lab_s[n] for n in shared], [lab_p[n] for n in shared])
        units0 = W.unit_entities(nm0, W.UNIT)
        lists0 = units0[units0.map(len) >= LIST_CUT]
        src = Counter()
        for ents in units0:
            for a, b in combinations(ents, 2):
                src[(a, b, len(ents) >= LIST_CUT)] += 1
        list_only = sum(1 for (a, b, isl) in src if isl and (a, b, False) not in src)
        creators = next(c for c in louvS if "Stan Lee" in c)
        famous = ["Spider-Man", "Wolverine", "Hulk", "Captain America", "Venom", "Storm", "Cyclops", "Phoenix",
                  "Shuri", "Hercules", "Peter Parker", "Tony Stark"]
        bare = mentions.text.str.replace(W.LEAD, "", regex=True).str.replace(W.TAIL, "", regex=True)
        famous_tab = []
        for f in famous:
            lab = mentions.label[bare == f].value_counts()
            famous_tab.append({"name": f, "n": int(lab.sum()), "person": r3(lab.get("PERSON", 0) / max(1, lab.sum())),
                               "top": lab.index[0] if len(lab) else None, "topN": int(lab.iloc[0]) if len(lab) else 0})
        log(f"    sentence {s0}, paragraph {p0}, NMI {nmi_sp:.2f}")

    # ------------------------------------------------------------------ 2. constructions
    with timed("constructions"):
        targets = page_targets(nodes)
        local = {p: e for p, (e, r) in targets.items() if r == "holder page"}
        res, _ = W.resolve_mentions(mentions, nodes, local_target=local)
        persons = res[res.is_person]
        rawp = W.raw_person_mentions(mentions)
        rawp = rawp[rawp.is_person]
        C = {
            "spine": Construction("spine", "sentence · resolved · ≥ 3 mentions · lists kept", persons, nodes, targets, W.UNIT, MIN_MENTIONS, "kept", U),
            "paragraph": Construction("paragraph", "paragraph window", persons, nodes, targets, ["page", "line"], MIN_MENTIONS, "kept", U),
            "raw": Construction("raw", "raw spaCy PERSON spans only", rawp, nodes, targets, W.UNIT, MIN_MENTIONS, "kept", U),
            "thr1": Construction("thr1", "entities with ≥ 1 mention", persons, nodes, targets, W.UNIT, 1, "kept", U),
            "nolist": Construction("nolist", "list sentences dropped", persons, nodes, targets, W.UNIT, MIN_MENTIONS, "dropped", U),
        }
        sp = C["spine"]
        S1 = W.cooccurrence_graph(sp.nm, W.UNIT)
        s1 = {"nodes": S1.number_of_nodes(), "edges": S1.number_of_edges()}
        ent_of = {p: e for e, p in sp.ent_page.items()}
        by_sent = defaultdict(list)
        for r in sp.nm[W.UNIT + ["text", "entity"]].itertuples(index=False):
            by_sent[(r.page, r.line, r.sentence)].append((r.text, r.entity))
        persons_by_page = persons.groupby("page").entity.agg(set).to_dict()
        for k, c in C.items():
            log(f"    {k}: {c.summary()}")

    # ------------------------------------------------------------------ 3. comparison
    with timed("comparison"):
        hyper = sp.hyper
        prt = {}
        for prov in ("all", "own", "third"):
            for lists in ("kept", "dropped"):
                prt[f"{prov}|{lists}"] = pr(weights(sp.rec, prov, lists), hyper)
        cls = Counter()
        for pair, rows in sp.rec.items():
            pv = {r[2] for r in rows}
            cls[("both" if len(pv) == 2 else next(iter(pv))) + ("|linked" if pair in hyper else "|unlinked")] += 1
        ments = mention_pairs(persons, sp.ent_page)
        wall = sp.w["all"]
        link_only = sorted(h for h in hyper if h not in wall)
        text_only = sorted(p for p in wall if p not in hyper)
        nolist_w = weights(sp.rec, "all", "dropped")
        third_w = sp.w["third"]
        own_w = sp.w["own"]
        comparison = {
            "pr": prt, "classes": dict(cls), "mention": pr(ments, hyper),
            "mentionThird": None,
            "textOnly": {"n": len(text_only), "survivesNoList": sum(p in nolist_w for p in text_only),
                         "own": sum(p in own_w and p not in third_w for p in text_only),
                         "third": sum(p in third_w and p not in own_w for p in text_only),
                         "both": sum(p in third_w and p in own_w for p in text_only)},
            "linkOnly": {"n": len(link_only), "mentioned": sum(p in ments for p in link_only),
                         "notMentioned": sum(p not in ments for p in link_only)},
            "density": r3(len(hyper) / (len(sp.pages) * (len(sp.pages) - 1) / 2)),
        }
        log(f"    {comparison}")

    # ------------------------------------------------------------------ 4. null
    with timed("null"):
        settings = {}
        for prov in ("all", "third"):
            for lists in ("kept", "dropped"):
                w = weights(sp.rec, prov, lists)
                by = defaultdict(list)
                for pair, x in w.items():
                    by[bin_of(x)].append(pair)
                settings[f"{prov}|{lists}"] = {b: sorted(by.get(b, [])) for b in range(len(BINS))}
        key = hashlib.sha1(json.dumps({k: {b: v for b, v in s.items()} for k, s in settings.items()}, sort_keys=True,
                                      default=str).encode() + f"{CACHE_VERSION}{N_REWIRE}{REWIRE_SEED}{SWAPS_PER_EDGE}".encode()).hexdigest()[:12]
        null, freq = cached("null", key, lambda: rewire_null(U, settings))
        hero = {}
        for k, by in settings.items():
            arr = null[k]
            rows = []
            for b in range(len(BINS)):
                ps = by[b]
                real = float(np.mean([p in hyper for p in ps])) if ps else None
                col = arr[:, b]
                rows.append({"bin": BINS[b][2], "n": len(ps), "linked": sum(p in hyper for p in ps), "share": r3(real),
                             "nullMean": r3(np.nanmean(col)) if ps else None,
                             "lo": r3(np.nanpercentile(col, 2.5)) if ps else None,
                             "hi": r3(np.nanpercentile(col, 97.5)) if ps else None,
                             "p": r3((np.sum(col >= real) + 1) / (len(col) + 1)) if ps else None})
            allp = [p for b in by for p in by[b]]
            # overall null share = the bin means weighted by bin size (an expected count is linear)
            hero[k] = {"bins": rows, "n": len(allp), "share": r3(np.mean([p in hyper for p in allp])),
                       "nullMean": r3(sum(r["nullMean"] * r["n"] for r in rows if r["n"]) / len(allp))}
        # analytic check: pairs where both degrees are small, so the Chung-Lu probability
        # 1 - exp(-k_i k_j / 2m) is a good approximation of a uniformly rewired simple graph
        deg = dict(U.degree())
        m2 = 2 * U.number_of_edges()
        allp = sorted(freq)
        x = np.array([deg[a] * deg[b] / m2 for a, b in allp])
        f = np.array([freq[p] for p in allp])
        low = x < 0.1
        cl = 1 - np.exp(-x)
        analytic = {"pairs": int(low.sum()), "nullMean": r3(f[low].mean()), "chungLu": r3(cl[low].mean()),
                    "se": round(float(np.sqrt(np.sum(f[low] * (1 - f[low])) / N_REWIRE) / low.sum()), 4),
                    "allPairsNull": r3(f.mean()), "allPairsChungLu": r3(cl.mean())}
        analytic["ok"] = abs(analytic["nullMean"] - analytic["chungLu"]) < 0.02
        log(f"    analytic check {analytic}")
    out["null"] = {"n": N_REWIRE, "seed": REWIRE_SEED, "swapsPerEdge": SWAPS_PER_EDGE, "settings": hero, "analytic": analytic}

    # ------------------------------------------------------------------ 5. hand-label sample
    with timed("hand labels"):
        rng = np.random.default_rng(HAND_SEED)
        sample_text = [text_only[i] for i in sorted(rng.choice(len(text_only), size=N_TEXT_ONLY, replace=False))]
        sample_link = [link_only[i] for i in sorted(rng.choice(len(link_only), size=N_LINK_ONLY, replace=False))]
        alias_pairs = {frozenset((c, a)) for c, al in W.ALIASES.items() for a in al}
        alias_pairs |= {frozenset((targets[p][0], W.title_name(p))) for p in names if targets[p][1] == "holder page"}
        alias_pairs |= {frozenset((ent_of[p], subj[p][0])) for p in ent_of}
        flags = {p: pair_flags(p, sp.rec[p], sent_text, by_sent, ent_of, creators, alias_pairs) for p in wall}
        link_ev = {p: link_only_evidence(p[0], p[1], pages, sp.mapping, subj) for p in sample_link}
        # the reading sheet: sentences only, no link status, provenance, source page or flags
        sheet = ["# Week 7 reading sheet (generated; labels go to data/raw/week7_edge_labels.tsv)", ""]
        order = list(enumerate(sample_text))
        np.random.default_rng(HAND_SEED + 1).shuffle(order)
        for i, p in order:
            sheet.append(f"## T{i:02d}  {ent_of[p[0]]}  <->  {ent_of[p[1]]}")
            for key, n, _ in sp.rec[p][:10]:
                sheet.append(f"- {re.sub(r'\s+', ' ', sent_text[key])[:500]}")
            sheet.append("")
        for i, p in enumerate(sample_link):
            sheet.append(f"## L{i:02d}  {ent_of[p[0]]} ({p[0]})  <->  {ent_of[p[1]]} ({p[1]})")
            for side in link_ev[p]:
                other = p[1] if side["page"] == p[0] else p[0]
                labs = Counter(mentions.loc[(mentions.page == side["page"]) &
                                            mentions.text.map(lambda t: any(n in t for n in side["names"][:3])), "label"])
                sheet.append(f"  on {side['page']}: {side['n']} sentences name {other} {side['names'][:4]}; spaCy labels {dict(labs)}")
                for s_ in side["sents"]:
                    sheet.append(f"  - {s_['text']}")
            sheet.append("")
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        (CACHE_DIR / "week7_label_sheet.md").write_text("\n".join(sheet), encoding="utf-8")
        edge_labels = read_labels()
        log(f"    sheet written; labels file {'found' if edge_labels else 'missing'}")
        if "--sheet" in sys.argv:
            return locals()
        assert edge_labels, f"{LABELS_PATH} is missing: label the sheet in {CACHE_DIR / 'week7_label_sheet.md'} first"
        hand_t = {p: edge_labels[("text", *p)] for p in sample_text}
        hand_l = {p: edge_labels[("link", *p)] for p in sample_link}
        guess_t = {p: code_guess(flags[p]) for p in sample_text}
        guess_l = {p: link_guess(link_ev[p], persons_by_page, ent_of, p) for p in sample_link}
        tl, ll = list(TEXT_LABELS), list(LINK_LABELS)
        ct_t = {h: {g: sum(1 for p in sample_text if hand_t[p][0] == h and guess_t[p] == g) for g in tl} for h in tl}
        ct_l = {h: {g: sum(1 for p in sample_link if hand_l[p][0] == h and guess_l[p] == g) for g in ll} for h in ll}
        prov_of = {p: ("both" if p in own_w and p in third_w else "own" if p in own_w else "third") for p in wall}
        hand_counts_t = Counter(hand_t[p][0] for p in sample_text)
        hand_by_prov = {pv: dict(Counter(hand_t[p][0] for p in sample_text if prov_of[p] == pv)) for pv in ("own", "third", "both")}
        log(f"    text-only hand labels {dict(hand_counts_t)}; agree {sum(hand_t[p][0] == guess_t[p] for p in sample_text)}/40")
        log(f"    link-only hand labels {dict(Counter(v[0] for v in hand_l.values()))}; agree {sum(hand_l[p][0] == guess_l[p] for p in sample_link)}/20")

    # ------------------------------------------------------------------ 6. pages, pairs, evidence
    with timed("pairs + evidence"):
        tdeg = Counter()
        for x, y in wall:
            tdeg[x] += 1
            tdeg[y] += 1
        rdeg = Counter()
        for x, y in C["raw"].w["all"]:
            rdeg[x] += 1
            rdeg[y] += 1
        page_rows = []
        for p in names:
            mp = sp.mapping[p]
            row = {"id": p, "name": W.title_name(p), "url": nodes.set_index("node_id").url[p],
                   "entity": mp["entity"], "status": mp["status"], "rule": mp["rule"], "mentions": mp["mentions"],
                   "hdeg": U.degree(p), "tdeg": tdeg[p], "comp": comp_of[p], "comm": wcomm.get(p, -1),
                   "raw": C["raw"].mapping[p]["status"] == "mapped", "rdeg": rdeg[p]}
            if mp["status"] == "never a person":
                row["why"], row["labels"] = never_person_reason(mp["entity"], res)
            page_rows.append(row)
        P = {k: [r[k] for r in page_rows] for k in page_rows[0] if k not in ("why", "labels")}
        P["why"] = [r.get("why") for r in page_rows]
        P["labels"] = [r.get("labels") for r in page_rows]
        status_counts = Counter(r["status"] for r in page_rows)
        why_counts = Counter(r.get("why") for r in page_rows if r.get("why"))

        named = {}
        def find(a, b):
            k = tuple(sorted((a, b)))
            return k
        hook_bp, hook_mk = find("Black_Panther_(character)", "Storm_(Marvel_Comics)"), find("Moon_Knight", "Spider-Man")
        top_pairs = sorted(wall, key=lambda p: -wall[p])[:6]
        disagree_t = [p for p in sample_text if hand_t[p][0] != guess_t[p]]
        for p in [hook_bp, hook_mk, *top_pairs, *disagree_t]:
            named[p] = True

        def sent_rec(key, n, prov, pair, full=False):
            a, b = ent_of[pair[0]], ent_of[pair[1]]
            ha, hb = surfaces(by_sent, key, a), surfaces(by_sent, key, b)
            text = sent_text[key] if full else clip(sent_text[key], ha + hb)
            return {"p": idx[key[0]], "n": n, "prov": prov, "t": re.sub(r"\s+", " ", text).strip(), "ha": ha, "hb": hb}

        evidence = {}
        sampled = set(sample_text)
        for p in wall:
            rows = sp.rec[p]
            cap = 10 if (p in named or p in sampled) else MAX_EVIDENCE
            evidence[f"{idx[p[0]]}-{idx[p[1]]}"] = {"n": len(rows), "s": [sent_rec(k, n, pv, p) for k, n, pv in rows[:cap]]}

        pair_list = []
        for p in sorted(wall, key=lambda q: (-wall[q], q)):
            rows = sp.rec[p]
            rec_ = {"a": idx[p[0]], "b": idx[p[1]],
                    "w": wall[p], "w3": third_w.get(p, 0), "wl": nolist_w.get(p, 0),
                    "w3l": weights({p: rows}, "third", "dropped").get(p, 0), "own": own_w.get(p, 0),
                    "nl": sum(1 for _, n, _ in rows if n >= LIST_CUT),
                    "h": p in hyper, "dir": direction(D, *p), "d": dist[p[0]].get(p[1], -1),
                    "fate": {k: C[k].fate(p) for k in ("paragraph", "raw", "thr1", "nolist")},
                    "guess": code_guess(flags[p])}
            if p in hand_t:
                rec_["hand"], rec_["note"] = hand_t[p]
            pair_list.append(rec_)

        link_rows = []
        for p in sample_link:
            link_rows.append({"a": idx[p[0]], "b": idx[p[1]], "dir": direction(D, *p), "hand": hand_l[p][0],
                              "note": hand_l[p][1], "guess": guess_l[p], "mentioned": p in ments,
                              "ev": [{"p": idx[s_["page"]], "n": s_["n"], "s": s_["sents"][:2]} for s_ in link_ev[p]]})

    # ------------------------------------------------------------------ 7. robustness
    with timed("robustness"):
        universe = set(wall) | set(hyper)
        for k in C:
            universe |= set(C[k].w["all"]) | C[k].hyper
        rob = []
        for k in ("spine", "paragraph", "raw", "thr1", "nolist"):
            s_ = C[k].summary()
            moves = Counter()
            if k != "spine":
                for p in universe:
                    f0, f1 = sp.fate(p), C[k].fate(p)
                    if f0 != f1:
                        moves[f"{f0}>{f1}"] += 1
            s_["moves"] = dict(moves)
            s_["named"] = [{"a": idx[p[0]], "b": idx[p[1]], "spine": sp.fate(p), "here": C[k].fate(p)}
                           for p in named if sp.fate(p) != C[k].fate(p)] if k != "spine" else []
            s_["isolated"] = len(s_["isolated"])
            rob.append(s_)
        casualties = []
        for p in names:
            if tdeg[p] > 0 and (C["raw"].mapping[p]["status"] != "mapped" or rdeg[p] == 0):
                e = sp.mapping[p]["entity"]
                lab = mentions.label[bare == e].value_counts()
                casualties.append({"i": idx[p], "tdeg": tdeg[p], "raw": C["raw"].mapping[p]["status"],
                                   "rdeg": rdeg[p], "n": int(lab.sum()), "person": int(lab.get("PERSON", 0)),
                                   "top": lab.index[0] if len(lab) else None})
        casualties.sort(key=lambda r: -r["tdeg"])
        code = {"both": "B", "text": "T", "link": "L", "none": "N", "unmapped": "U"}
        fates = {f"{idx[p[0]]}-{idx[p[1]]}": "".join(code[C[k].fate(p)] for k in FATE_ORDER) for p in sorted(universe)}
        log(f"    raw-PERSON casualties: {len(casualties)}; top {[names[c['i']] for c in casualties[:8]]}")

    # ------------------------------------------------------------------ 8. hook, checks, LLM, sanity
    def all_sents(pair, full=True):
        return [sent_rec(k, n, pv, pair, full=full) for k, n, pv in sp.rec[pair]]
    hook = {"bp": {"a": idx[hook_bp[0]], "b": idx[hook_bp[1]], "w": wall[hook_bp], "h": hook_bp in hyper,
                   "dir": direction(D, *hook_bp), "sents": all_sents(hook_bp),
                   "pages": sorted({idx[s_[0][0]] for s_ in sp.rec[hook_bp]}), "maxN": max(n for _, n, _ in sp.rec[hook_bp]),
                   "medN": float(np.median([n for _, n, _ in sp.rec[hook_bp]]))},
            "mk": {"a": idx[hook_mk[0]], "b": idx[hook_mk[1]], "w": wall[hook_mk], "h": hook_mk in hyper,
                   "dir": direction(D, *hook_mk), "sents": all_sents(hook_mk)}}
    one_dir = next(p for p in sorted(wall) if direction(D, *p) in ("ab", "ba"))
    both_dir = next(p for p in sorted(wall) if direction(D, *p) == "both")
    no_dir = next(p for p in sorted(wall) if direction(D, *p) == "none")
    raw_edges = [ln.split("\t")[:2] for ln in week1.EDGES_PATH.read_text(encoding="utf-8").splitlines() if ln and not ln.startswith("#")]
    edge_set = {tuple(e) for e in raw_edges}
    link_checks = [{"a": p[0], "b": p[1], "ab": (p[0], p[1]) in edge_set, "ba": (p[1], p[0]) in edge_set,
                    "dir": direction(D, *p)} for p in (one_dir, both_dir, no_dir)]
    for c in link_checks:
        assert c["dir"] == ("both" if c["ab"] and c["ba"] else "ab" if c["ab"] else "ba" if c["ba"] else "none")
    map_checks = [{"page": p, "entity": sp.mapping[p]["entity"], "status": sp.mapping[p]["status"], "rule": sp.mapping[p]["rule"]}
                  for p in ("Venom_(character)", "Ghost_Rider", "Ghost_Rider_(Danny_Ketch)", "Box_(comics)", "Speed_(character)",
                            "Storm_(Marvel_Comics)", "Iron_Man_(Ultimate_Marvel_character)", "Shuri_(character)")]

    single = [e for e in S0.nodes if " " not in e and "-" not in e]
    in_creators = len(creators)
    sp_iso = sum(1 for p in sp.pages if tdeg[p] == 0)
    llm_prompt = ("Write a short, confident paragraph for a blog post about what named-entity recognition reveals about the "
                  "Marvel Wikipedia pages. Use these facts: spaCy's NER found {nodes} distinct names with at least 3 mentions "
                  "that share a sentence with someone, and {textOnly} pairs of characters with their own pages are named in "
                  "the same sentence but not hyperlinked.").format(nodes=s0["nodes"], textOnly=len(text_only))
    llm_par = (f"Running named-entity recognition over the 303 Marvel Wikipedia pages, spaCy identified {s0['nodes']:,} distinct "
               f"Marvel characters, and the network of who appears alongside whom shows clear community structure, from the "
               f"Spider-Man family to the X-Men. Even more striking, the co-mention network reveals {len(text_only)} relationships "
               f"between characters that Wikipedia's editors never linked: characters who are written about together but who "
               f"the hyperlink network treats as strangers. With an off-the-shelf NER model achieving over 90% precision, text "
               f"alone can rebuild, and improve on, the structure that editors maintain by hand.")
    rel = hand_counts_t.get("relationship", 0)
    llm = {"prompt": llm_prompt, "paragraph": llm_par, "annotations": [
        {"claim": f"\"spaCy identified {s0['nodes']:,} distinct Marvel characters\"",
         "verdict": "A node count presented as a character count.",
         "why": f"The {s0['nodes']:,} are resolved names with ≥ {MIN_MENTIONS} mentions that share a sentence with another name. "
                f"About {in_creators} of them sit in a community of real people (Stan Lee, Jack Kirby, Chris Claremont), "
                f"{len(single):,} are single words such as bare first names (<em>Peter</em> is Parker, Quill or Rasputin), and "
                f"identity pairs such as <em>Venom</em> / <em>Eddie Brock</em> are two nodes for one person. The course page's own "
                f"AI-drafted report makes the same move with 1,847."},
        {"claim": "\"the co-mention network reveals … relationships\"",
         "verdict": "Co-mention read as relationship.",
         "why": f"We read {len(sample_text)} of the {len(text_only)} unlinked pairs: {rel} describe the two characters actually "
                f"interacting. {hand_counts_t.get('list', 0)} come only from rosters and lists, and the rest are comic titles, "
                f"comparisons, alias pairs and the wrong Storm. An edge weight counts sentences, not relationships."},
        {"claim": "\"that Wikipedia's editors never linked\"",
         "verdict": "\"Not linked\" read as \"the editors missed it\".",
         "why": f"Nobody split the pairs by where their sentences come from. {comparison['textOnly']['third']} of the "
                f"{len(text_only)} unlinked pairs are co-mentioned <em>only</em> on a third character's page, where neither "
                f"character's editors would place a link. And co-mention already agrees with linking far beyond chance: "
                f"{pct_(prt['all|kept']['precision'])} of co-mentioned pairs are linked, against "
                f"{pct_(hero['all|kept']['nullMean'])} for the same pairs after degree-preserving rewiring. Nobody checked that either."},
        {"claim": "\"text alone can rebuild … the structure\"",
         "verdict": "Precision quoted, recall ignored.",
         "why": f"Co-mention finds {pct_(prt['all|kept']['recall'])} of the hyperlinks between page subjects, and "
                f"{pct_(prt['third|kept']['recall'])} from third-party pages. {len(names) - len(sp.pages)} of the 303 "
                f"pages never become a node at all: their codename is tagged ORG or GPE, or never extracted."},
        {"claim": "\"an off-the-shelf NER model achieving over 90% precision\"",
         "verdict": "An optimistic, self-graded score presented as validation.",
         "why": f"P = {ev['resolved']['precision']:.2f}, R = {ev['resolved']['recall']:.2f} is measured on {len(gold)} sentences "
                f"({ev['resolved']['gold']} spans) labelled by one annotator, and the rules that produce it were written after "
                f"seeing errors on the same sample. The model alone gets R = {ev['raw']['recall']:.2f}, and it never tags "
                f"Captain America or Venom as a person."},
    ]}

    checks = [
        ("paragraphs", n_par, NOTEBOOK["paragraphs"]), ("sentences", len(sentences), NOTEBOOK["sentences"]),
        ("entity spans", len(mentions), NOTEBOOK["spans"]),
        *[(f"{k} spans", labels.get(k, 0), v) for k, v in NOTEBOOK["labels"].items()],
        ("P / R, raw PERSON strict", [ev["raw"]["precision"], ev["raw"]["recall"]], NOTEBOOK["rawPR"]),
        ("P / R, raw PERSON trimmed", [ev["rawTrim"]["precision"], ev["rawTrim"]["recall"]], NOTEBOOK["rawTrimPR"]),
        ("P / R, after the rules", [ev["resolved"]["precision"], ev["resolved"]["recall"]], NOTEBOOK["resolvedPR"]),
        ("person mentions after the rules", len(persons0), NOTEBOOK["personMentions"]),
        ("distinct names / entities", [int(persons0.name.nunique()), int(persons0.entity.nunique())], [NOTEBOOK["names"], NOTEBOOK["entities"]]),
        ("sentence network nodes / edges", [s0["nodes"], s0["edges"]], [NOTEBOOK["sentence"]["nodes"], NOTEBOOK["sentence"]["edges"]]),
        ("paragraph network nodes / edges", [p0["nodes"], p0["edges"]], [NOTEBOOK["paragraph"]["nodes"], NOTEBOOK["paragraph"]["edges"]]),
        ("Louvain communities, Q (sentence)", [s0["louvain"], s0["q"]], [NOTEBOOK["sentence"]["louvain"], NOTEBOOK["sentence"]["q"]]),
        ("Louvain communities, Q (paragraph)", [p0["louvain"], p0["q"]], [NOTEBOOK["paragraph"]["louvain"], NOTEBOOK["paragraph"]["q"]]),
        ("page-subject edges, sentence / paragraph", [s0["pageEdges"], p0["pageEdges"]], [NOTEBOOK["sentence"]["pageEdges"], NOTEBOOK["paragraph"]["pageEdges"]]),
        ("… also a hyperlink (7.8 mapping)", [round(s0["hyper"], 2), round(p0["hyper"], 2)], [NOTEBOOK["sentence"]["hyper"], NOTEBOOK["paragraph"]["hyper"]]),
        ("NMI sentence vs paragraph partitions", round(nmi_sp, 2), NOTEBOOK["nmi"]),
        ("sentences creating edges / list sentences", [len(units0), len(lists0)], [NOTEBOOK["edgeSentences"], NOTEBOOK["listSentences"]]),
        ("pairs from list sentences / list-only edges", [int(sum(len(e) * (len(e) - 1) // 2 for e in lists0)), list_only], [NOTEBOOK["listPairs"], NOTEBOOK["listOnlyEdges"]]),
        ("Black Panther – Storm / Moon Knight – Spider-Man / Spider-Man – Venom", [S0["Black Panther"]["Storm"]["weight"], S0["Moon Knight"]["Spider-Man"]["weight"], S0["Spider-Man"]["Venom"]["weight"]],
         [NOTEBOOK["bpStorm"], NOTEBOOK["mkSpidey"], NOTEBOOK["spideyVenom"]]),
        ("Week 1 giant component", [giant.number_of_nodes(), giant.number_of_edges()], [277, 1421]),
    ]
    sanity = [{"what": w, "ours": o, "notebook": n, "ok": o == n} for w, o, n in checks]
    bad = [c for c in sanity if not c["ok"]]
    for c in sanity:
        log(f"    {'ok ' if c['ok'] else 'NO '} {c['what']}: {c['ours']} vs {c['notebook']}")
    assert not bad, f"7.8 numbers not reproduced: {bad}"

    TIMINGS["total"] = round(time.time() - t_start, 1)
    out.update({
        "meta": {"generatedAt": datetime.now(timezone.utc).isoformat(), "courseUrl": COURSE_WEEK_URL, "dataUrl": DATA_PAGE_URL,
                 "versions": {**vers, "networkx": nx.__version__, "pandas": pd.__version__, "numpy": np.__version__},
                 "spacyRun": run, "rawCheck": check, "timings": TIMINGS,
                 "params": {"minMentions": MIN_MENTIONS, "listCut": LIST_CUT, "bins": [b[2] for b in BINS],
                            "nRewire": N_REWIRE, "rewireSeed": REWIRE_SEED, "swapsPerEdge": SWAPS_PER_EDGE,
                            "handSeed": HAND_SEED, "nTextOnly": N_TEXT_ONLY, "nLinkOnly": N_LINK_ONLY,
                            "comicTitle": COMIC_TITLE, "maxEvidence": MAX_EVIDENCE},
                 "network": net, "evidenceFile": EVIDENCE_PATH.name},
        "instrument": {"model": f"{vers['model']} {vers['modelVersion']}", "spacy": vers["spacy"],
                       "paragraphs": n_par, "sentences": len(sentences), "spans": len(mentions), "labels": labels,
                       "eval": {k: {kk: v[kk] for kk in ("predicted", "gold", "tp", "precision", "recall", "recallOverlap")} for k, v in ev.items()},
                       "goldSentences": len(gold), "outcomes": {k: int(v) for k, v in outc.outcome.value_counts().items()},
                       "wrongLabel": int(len(wrong)), "famous": famous_tab,
                       "personMentions": len(persons0), "names": int(persons0.name.nunique()), "entities": int(persons0.entity.nunique()),
                       "recallHalfWidth": r3(1.96 * np.sqrt(ev["resolved"]["recallExact"] * (1 - ev["resolved"]["recallExact"]) / ev["resolved"]["gold"]))},
        "nets78": {"sentence": s0, "paragraph": p0, "nmi": r3(nmi_sp), "creators": in_creators,
                   "edgeSentences": len(units0), "listSentences": len(lists0),
                   "listPairs": int(sum(len(e) * (len(e) - 1) // 2 for e in lists0)), "listOnly": list_only,
                   "singleWord": len(single)},
        "build": {"sentence1": s1, "localRulePages": sorted(local), "networkEntities": int(sp.nm.entity.nunique()),
                  "mapped": len(sp.pages), "statusCounts": dict(status_counts), "whyCounts": dict(why_counts),
                  "rules": dict(Counter(sp.mapping[p]["rule"] for p in names)), "isolated": sp_iso,
                  "pagePairs": len(wall), "hyperPairs": len(hyper), "hyperAll": U.number_of_edges(), "mapChecks": map_checks,
                  "creatorPages": sorted(idx[p] for p, e in ent_of.items() if e in creators)},
        "links": sorted([idx[s_], idx[t_]] for s_, t_ in D.edges()),
        "pages": P,
        "comparison": comparison,
        "pairs": pair_list,
        "hook": hook,
        "robustness": {"rows": rob, "casualties": casualties},
        "handLabels": {"seed": HAND_SEED, "textLabels": TEXT_LABELS, "linkLabels": LINK_LABELS,
                       "text": {"n": len(sample_text), "counts": dict(hand_counts_t), "cross": ct_t, "byProv": hand_by_prov,
                                "agree": sum(hand_t[p][0] == guess_t[p] for p in sample_text),
                                "disagree": [{"a": idx[p[0]], "b": idx[p[1]], "hand": hand_t[p][0], "note": hand_t[p][1],
                                              "guess": guess_t[p], "flags": flags[p], "w": wall[p], "h": False,
                                              "sents": all_sents(p, full=False)[:6]} for p in disagree_t]},
                       "link": {"n": len(sample_link), "counts": dict(Counter(v[0] for v in hand_l.values())), "cross": ct_l,
                                "agree": sum(hand_l[p][0] == guess_l[p] for p in sample_link), "rows": link_rows}},
        "checks": {"links": link_checks},
        "llm": llm,
        "sanity": sanity,
    })
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    with open(EVIDENCE_PATH, "w", encoding="utf-8") as f:
        json.dump({"pairs": evidence, "maxShown": MAX_EVIDENCE, "fateOrder": FATE_ORDER, "fates": fates},
                  f, ensure_ascii=False, separators=(",", ":"))
    log(f"\nwrote {OUTPUT_PATH.name} ({OUTPUT_PATH.stat().st_size / 1024:.0f} KB) and {EVIDENCE_PATH.name} "
        f"({EVIDENCE_PATH.stat().st_size / 1024:.0f} KB)")
    log("runtime summary: " + ", ".join(f"{k} {v}s" for k, v in TIMINGS.items()))
    return locals()


def pct_(x):
    return f"{100 * float(x):.0f}%"


if __name__ == "__main__":
    main()
