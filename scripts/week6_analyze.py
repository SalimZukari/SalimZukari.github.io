"""
Marvel Wikipedia pages — Week 6 analysis pipeline ("Names or meaning?").

Reads the frozen course files in data/raw/:

  marvel_pages.zip                 303 plain-text Wikipedia articles
  week1_nodes.tsv, week1_edges.tsv the same 303 characters as a directed link network
  week6_hand_labels.tsv            our reading of the close-but-far pairs (written by hand)

and computes every number used by weeks/week6.html and weeks/week6/week6_gonuts.md:

  1. the corpus under the shared Week 6 tokenizer, and TF-IDF exactly as the course
     page defines it (tf = count/|d|, idf = ln(N/df), no smoothing, no norm), checked
     against a corrected scikit-learn reconstruction
  2. shortest-path distance for all 45,753 pairs on the UNDIRECTED Week 1 graph, with
     "unreachable" kept as its own category
  3. three definitions of "a name" (title tokens; the 6.5 capitalisation filter; title
     tokens plus the capitalised words of every lead sentence) and the cosines with
     each one masked
  4. the close pairs (each page's top-1 TF-IDF neighbour), their distance, name share,
     top contributing terms and fate when names are masked
  5. mean cosine at each distance against a node-label permutation null
     (1,000 shuffles of which text sits on which node), names in and masked
  6. robustness: the same close-but-far selection under counts without stopwords,
     PPMI-averaged and Word2Vec-averaged page vectors; the pronoun effect
  7. the hand labels against the automatic name-share rule, the Storm hook, the
     §0.2 numbers from week6/week6_exercises.ipynb (recomputed, never copied), the
     LLM box, and a top-k neighbour file for the page's toy pair widget
     (-> data/processed/week6_pairs.json)

The tokenizer, the TF-IDF construction, shared_terms, title_tokens, the `proper` name
filter, the Louvain setup and the PPMI / Word2Vec builders are lifted from
week6/week6_exercises.ipynb (cells 1, 21-24, 31, 42, 47, 83, 112-114, 128). Selection
rules (top-1, distance >= 3, name share >= 0.3, top-3 survival, label seed) are fixed in
the constants below and were written down before the figure was drawn.

Slow steps (the permutations, Word2Vec) are cached under data/processed/.week6_cache/,
keyed by a hash of the inputs; pass --no-cache to recompute.

Usage:
    python scripts/week6_analyze.py [--no-cache]
    (or: npm run analyze:week6)
"""

import hashlib
import json
import math
import pickle
import re
import sys
import time
import urllib.parse
import zipfile
import zlib
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import networkx as nx
import numpy as np
import pandas as pd
import sklearn
from networkx.algorithms import community
from scipy import sparse
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS, TfidfVectorizer

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt

sys.path.insert(0, str(Path(__file__).resolve().parent))
import analyze as week1  # noqa: E402  (reuses its week1_*.tsv parsing)
import netlib  # noqa: E402  (giant_component)

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
PROCESSED_DIR = ROOT / "data" / "processed"
CACHE_DIR = PROCESSED_DIR / ".week6_cache"
OUTPUT_PATH = PROCESSED_DIR / "week6.json"
PAIRS_PATH = PROCESSED_DIR / "week6_pairs.json"
FIG_DIR = ROOT / "weeks" / "week6" / "figures"
PAGES_ZIP = RAW_DIR / "marvel_pages.zip"
LABELS_PATH = RAW_DIR / "week6_hand_labels.tsv"

COURSE_WEEK_URL = "https://sunelehmann.com/socialgraphs2026-web/weeks/week6.html"
DATA_PAGE_URL = "https://sunelehmann.com/socialgraphs2026-web/data/"

# --- selection rules, fixed before the results were read ---------------------
CLOSE_TOPK = 1            # "textually close": a page's top-1 TF-IDF neighbour
FAR_MIN = 3               # "structurally far": undirected distance >= 3, or unreachable
NAME_SHARE_CUT = 0.3      # automatic label "name-driven": names supply >= 30% of the cosine
SURVIVE_TOPK = 3          # with names masked, a pair "survives" if it is still in the top 3 of either page
HAND_SEED = 6             # order in which the close-but-far pairs were shuffled for labelling
TOP_SHARE = 0.01          # secondary "close" rule, reported alongside: the top 1% of all pairs
# -----------------------------------------------------------------------------
RNG_SEED = 42
N_PERM = 1000
LOUVAIN_SEED = 42
N_TERMS = 6               # contributing terms kept per pair
WIDGET_K = 8              # neighbours per page in week6_pairs.json
DIST_CATS = ["1", "2", "3", "4", "5+", "unr"]
FEMALE = ("she", "her", "hers", "herself", "she's")
CACHE_VERSION = "w6-v1"

# exercise notebook, cell 1: lowercased runs of letters, one internal apostrophe allowed
TOKEN = re.compile(r"[a-z]+(?:'[a-z]+)?")
TOKEN_LABEL = "Week 6 tokenizer: lowercase, then [a-z]+(?:'[a-z]+)? (digits dropped, single letters kept, one internal apostrophe kept, no stemming, no stopword list)"
TFIDF_LABEL = "the course page's TF-IDF: tf = count/|d|, idf = ln(N/df), no smoothing, no +1, no sublinear tf, no row norm"
SENT_SPLIT = re.compile(r"(?<!Ms\.)(?<!Mr\.)(?<!Dr\.)(?<=[.!?])\s+|\n+")
LEAD_SPLIT = re.compile(r"(?<!Ms\.)(?<!Mr\.)(?<!Dr\.)(?<=[.!?])\s")
STOP = set(ENGLISH_STOP_WORDS)

DEFS = {
    "a": {"short": "title tokens",
          "label": "(a) title tokens: every token of the 303 page titles"},
    "b": {"short": "capitalisation filter",
          "label": "(b) the 6.5 filter: words capitalised in more than half of their uses"},
    "c": {"short": "titles + lead names",
          "label": "(c) title tokens plus the capitalised words of every page's lead sentence (stopwords and the boilerplate Marvel/Comics/American excluded)"},
}

# Numbers worked out in week6/week6_exercises.ipynb. Only ever compared with what
# this script computes (the sanity table); nothing on the page reads them.
NOTEBOOK = {
    "tokens": 727440, "types": 26952, "lenMin": 194, "lenMedian": 1238, "lenMax": 14170,
    "idfZero": ["a", "and", "by", "character", "comics", "in", "is", "marvel", "of", "the", "to"],
    "topPairs": [["Eddie_Brock", "Venom_(character)", 0.857], ["Ghost_Rider", "Ghost_Rider_(Johnny_Blaze)", 0.776],
                 ["Jean_Grey", "Phoenix_Force", 0.696], ["Ghost_Rider", "Ghost_Rider_(Danny_Ketch)", 0.684],
                 ["Jean_Grey", "Jean_Grey_(X-Men_film_series)", 0.675]],
    "nameDriven": [45, 237], "giant": [277, 1421], "louvain": [8, 0.385],
    "proper": [9026, 25254], "stormTorch": 0.30, "stormContrib": 0.234, "stormLinks": 27,
    "stormOverlaps": [5, 6, 8], "morituri": [0.576, 0.584], "jessica": 0.82,
    "ppmiRows": 3747, "sentences": 39930, "w2vWords": 9831,
}

USE_CACHE = "--no-cache" not in sys.argv
TIMINGS = {}
INPUT_HASH = None


def log(msg=""):
    print(msg, flush=True)


def r3(x):
    return None if x is None else round(float(x), 3)


def r4(x):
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


def input_hash():
    h = hashlib.sha1(f"{CACHE_VERSION}|{N_PERM}|{RNG_SEED}|{LOUVAIN_SEED}".encode())
    for p in (PAGES_ZIP, week1.NODES_PATH, week1.EDGES_PATH):
        h.update(p.read_bytes().replace(b"\r\n", b"\n"))
    return h.hexdigest()[:12]


def cached(name, fn):
    path = CACHE_DIR / f"{name}-{INPUT_HASH}.pkl"
    if USE_CACHE and path.exists():
        log(f"    (cache hit: {name})")
        with open(path, "rb") as f:
            return pickle.load(f)
    result = fn()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        pickle.dump(result, f)
    return result


# ----------------------------------------------------------------------
# 1. Corpus and TF-IDF (exercise notebook, cells 1, 21, 22)
# ----------------------------------------------------------------------
def load_pages(path=PAGES_ZIP):
    """node_id -> article text. File names are URL-encoded node ids."""
    if not path.exists():
        week1.fail([f"Missing {path}.", "Download marvel_pages.zip from the course data page",
                    f"({DATA_PAGE_URL}) into data/raw/ and re-run."])
    with zipfile.ZipFile(path) as z:
        return {urllib.parse.unquote(n.split("/")[-1][:-4]): z.read(n).decode("utf-8")
                for n in z.namelist() if n.endswith(".txt") and "README" not in n}


def tokenize(text):
    return TOKEN.findall(text.lower())


def base(term):
    """'storm's' -> 'storm': name lists are matched on the part before the apostrophe."""
    return term.split("'")[0]


class Corpus:
    """The hand-built TF-IDF matrix of exercise 6.2, part 4."""

    def __init__(self, pages, names):
        self.names = names
        self.idx = {n: i for i, n in enumerate(names)}
        self.texts = [pages[n] for n in names]
        self.tokens = [tokenize(t) for t in self.texts]
        self.N = len(names)
        self.df = Counter(t for d in self.tokens for t in set(d))
        self.terms = sorted(self.df)
        self.term_idx = {t: j for j, t in enumerate(self.terms)}
        self.base = np.array([base(t) for t in self.terms])
        self.idf = np.array([math.log(self.N / self.df[t]) for t in self.terms])
        rows, cols, vals = [], [], []
        for i, d in enumerate(self.tokens):
            for t, c in Counter(d).items():
                rows.append(i)
                cols.append(self.term_idx[t])
                vals.append(c)
        self.counts = sparse.csr_matrix((vals, (rows, cols)), shape=(self.N, len(self.terms)), dtype=float)
        self.doc_len = np.array([len(d) for d in self.tokens], dtype=float)
        self.TFIDF = (sparse.diags(1 / self.doc_len) @ self.counts @ sparse.diags(self.idf)).tocsr()

    def sklearn_matches(self):
        """exercise notebook, cell 22: smooth_idf=False, norm=None, then idf_ - 1 and / |d|."""
        sk = TfidfVectorizer(tokenizer=tokenize, lowercase=False, token_pattern=None, smooth_idf=False, norm=None)
        sk.fit(self.texts)
        assert list(sk.get_feature_names_out()) == self.terms
        sk.idf_ = sk.idf_ - 1
        Xsk = sparse.diags(1 / self.doc_len) @ sk.transform(self.texts)
        return bool(np.allclose(Xsk.toarray(), self.TFIDF.toarray()))

    def term_mask(self, words):
        return np.isin(self.base, list(words))


class Space:
    """Unit-length rows of a (possibly masked) matrix: cosines are dot products and
    the per-term products Y[i] * Y[j] add up exactly to cos(i, j) (shared_terms)."""

    def __init__(self, X, mask=None):
        if mask is not None:
            X = (X @ sparse.diags((~mask).astype(float))).tocsr()
            X.eliminate_zeros()
        norms = sparse.linalg.norm(X, axis=1)
        norms[norms == 0] = 1
        self.Y = (sparse.diags(1 / norms) @ X).tocsr()
        self.S = (self.Y @ self.Y.T).toarray()
        np.fill_diagonal(self.S, 0)

    def contrib(self, i, j):
        return self.Y[i].multiply(self.Y[j]).toarray().ravel()

    def rank(self, i, j):
        """1 = j is i's closest page."""
        return int((self.S[i] > self.S[i, j]).sum()) + 1


# ----------------------------------------------------------------------
# 2. Name definitions (exercise notebook, cells 42 and 83)
# ----------------------------------------------------------------------
def title_tokens(name):
    return set(tokenize(name.replace("_", " ")))


def proper_names(pages):
    """6.5: a word capitalised in more than half of its uses counts as a name."""
    seen, capitalized = Counter(), Counter()
    for text in pages.values():
        for w in re.findall(r"[A-Za-z]+", text):
            seen[w.lower()] += 1
            capitalized[w.lower()] += w[0].isupper()
    return {w for w in seen if capitalized[w] > seen[w] / 2}, len(seen)


def lead_sentence(text):
    return LEAD_SPLIT.split(text.strip().replace("\n", " "), maxsplit=1)[0]


def lead_names(pages, names):
    """Capitalised words of every lead sentence ("Storm (Ororo Munroe) is ..."),
    minus stopwords and the boilerplate capitalised in at least half the leads."""
    leads = {n: lead_sentence(pages[n]) for n in names}
    in_leads = Counter()
    for n in names:
        for w in set(re.findall(r"[A-Z][A-Za-z]*", leads[n])):
            in_leads[w.lower()] += 1
    boiler = sorted(w for w, k in in_leads.items() if k >= len(names) / 2)
    words = {base(w.lower()) for n in names for w in re.findall(r"[A-Z][a-z]*(?:'[a-z]+)?", leads[n])}
    return words - STOP - set(boiler), boiler


# ----------------------------------------------------------------------
# 3. Network
# ----------------------------------------------------------------------
def network(nodes, edges, names):
    D = nx.DiGraph()
    D.add_nodes_from(nodes["node_id"])
    D.add_edges_from(edges[["source", "target"]].itertuples(index=False))
    U = D.to_undirected()
    N = len(names)
    idx = {n: i for i, n in enumerate(names)}
    dist = np.full((N, N), -1, dtype=int)
    for s, lengths in nx.all_pairs_shortest_path_length(U):
        for t, l in lengths.items():
            dist[idx[s], idx[t]] = l
    comps = sorted(nx.connected_components(U), key=lambda c: (-len(c), min(c)))
    comp = np.zeros(N, dtype=int)
    for k, c in enumerate(comps):
        for n in c:
            comp[idx[n]] = k
    giant = netlib.giant_component(U)
    louvain = sorted(community.louvain_communities(giant, seed=LOUVAIN_SEED), key=len, reverse=True)
    q = community.modularity(giant, louvain)
    comm = np.full(N, -1, dtype=int)
    for k, c in enumerate(louvain):
        for n in c:
            comm[idx[n]] = k
    return D, U, dist, comp, giant, louvain, q, comm


def dist_cat(d):
    return "unr" if d < 0 else (str(d) if d < 5 else "5+")


# ----------------------------------------------------------------------
# 4. Text helpers (exercise notebook, cells 26 and 31)
# ----------------------------------------------------------------------
def split_sents(text):
    return [s.strip() for s in SENT_SPLIT.split(text) if s.strip()]


def sentence_with(text, term, width=240):
    """First sentence containing `term` as a token, trimmed around the match."""
    pat = re.compile(rf"(?<![A-Za-z']){re.escape(term)}(?![A-Za-z])", re.I)
    for s in split_sents(text):
        m = pat.search(s)
        if m:
            if len(s) <= width:
                return s
            start = max(0, min(m.start() - width // 3, len(s) - width))
            return ("…" if start else "") + s[start:start + width].strip() + ("…" if start + width < len(s) else "")
    return ""


def without_shared_sentences(pages, a, b, aliases):
    """exercise notebook, cell 31: drop the sentences two pages share once their
    own names, issue numbers and dates are blanked out."""
    def norm(s):
        for al in aliases:
            s = s.replace(al, "NAME")
        return re.sub(r"#\d+|\(\w+ \d{4}\)", "", s)
    sa, sb = split_sents(pages[a]), split_sents(pages[b])
    shared = {norm(s) for s in sa} & {norm(s) for s in sb}
    keep = lambda ss: " ".join(s for s in ss if norm(s) not in shared)
    return shared, keep(sa), keep(sb)


def tfidf_vec(C, text):
    toks = tokenize(text)
    v = np.zeros(len(C.terms))
    for t, c in Counter(toks).items():
        v[C.term_idx[t]] = c / len(toks) * C.idf[C.term_idx[t]]
    return v


def cosine(a, b):
    return float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b)))


# ----------------------------------------------------------------------
# 5. The null: shuffle which page text sits on which node
# ----------------------------------------------------------------------
def distance_means(S, cats_upper, iu):
    vals = S[iu]
    return np.array([vals[cats_upper == k].mean() for k in DIST_CATS])


def permutation_null(S, cats_upper, iu, seed):
    rng = np.random.default_rng(seed)
    N = S.shape[0]
    out = np.empty((N_PERM, len(DIST_CATS)))
    masks = [cats_upper == k for k in DIST_CATS]
    for p in range(N_PERM):
        perm = rng.permutation(N)
        vals = S[np.ix_(perm, perm)][iu]
        out[p] = [vals[m].mean() for m in masks]
    return out


# ----------------------------------------------------------------------
# 6. Other representations (exercise notebook, cells 37, 112-114, 128)
# ----------------------------------------------------------------------
def build_sentences(pages, names):
    sents = [(n, s.strip()) for n in names for s in SENT_SPLIT.split(pages[n]) if s.strip()]
    return sents, [tokenize(s) for _, s in sents]


def ppmi_matrix(sent_tokens, min_count=20, window=2):
    freq = Counter(t for toks in sent_tokens for t in toks)
    vocab = sorted(w for w, c in freq.items() if c >= min_count)
    widx = {w: i for i, w in enumerate(vocab)}
    rows, cols = [], []
    for toks in sent_tokens:
        ids = [widx.get(t, -1) for t in toks]
        for i, a in enumerate(ids):
            if a < 0:
                continue
            for j in range(max(0, i - window), min(len(ids), i + window + 1)):
                if j != i and ids[j] >= 0:
                    rows.append(a)
                    cols.append(ids[j])
    M = sparse.csr_matrix((np.ones(len(rows)), (rows, cols)), shape=(len(vocab), len(vocab)))
    M.sum_duplicates()
    total = M.sum()
    rt = np.asarray(M.sum(axis=1)).ravel()
    ct = np.asarray(M.sum(axis=0)).ravel()
    M = M.tocoo()
    pmi = np.log2((M.data / total) / ((rt[M.row] / total) * (ct[M.col] / total)))
    keep = pmi > 0
    P = sparse.csr_matrix((pmi[keep], (M.row[keep], M.col[keep])), shape=M.shape)
    return P, vocab, widx


def stable_hash(s):
    return zlib.crc32(str(s).encode("utf-8"))


def train_w2v(sent_tokens):
    from gensim.models import Word2Vec
    m = Word2Vec(sent_tokens, vector_size=100, window=5, min_count=5, sg=1, seed=0, workers=1, hashfxn=stable_hash)
    return {w: m.wv[w].copy() for w in m.wv.index_to_key}


def averaged_pages(C, word_vec, dim, sparse_rows=False):
    """Mean vector of a page's content tokens (stopwords dropped, words without a
    vector skipped). Without the stopword filter every page averages to nearly the
    same vector."""
    out = []
    for toks in C.tokens:
        use = [t for t in toks if base(t) not in STOP and t in word_vec]
        if sparse_rows:
            out.append(sum((word_vec[t] for t in use), sparse.csr_matrix((1, dim))) / max(len(use), 1))
        else:
            out.append(np.mean([word_vec[t] for t in use], axis=0) if use else np.zeros(dim))
    if sparse_rows:
        return sparse.vstack(out).tocsr()
    return sparse.csr_matrix(np.array(out))


def top1_pairs(S):
    return sorted({tuple(sorted((i, int(np.argmax(S[i]))))) for i in range(S.shape[0])})


# ----------------------------------------------------------------------
# 7. Figures (static version of the hero figure, for the write-up)
# ----------------------------------------------------------------------
INK, MUTED, GRID = "#1d1d1f", "#6b6b70", "#e6e5e0"
C_NAME, C_STORY, C_NULL = "#e0457b", "#2a78d6", "#9aa0a6"


def figures(out):
    FIG_DIR.mkdir(parents=True, exist_ok=True)
    P, pairs, null = out["pages"], out["pairs"], out["null"]
    xpos = {k: i for i, k in enumerate(DIST_CATS)}
    fig, (ax1, ax2) = plt.subplots(2, 1, figsize=(9, 8.6), gridspec_kw={"height_ratios": [3, 2]}, sharex=False)
    rng = np.random.default_rng(0)
    for p in pairs["list"]:
        x = xpos[p["d"]] + rng.uniform(-0.22, 0.22)
        share = p["share"]["a"]
        col = C_NAME if share >= NAME_SHARE_CUT else C_STORY
        y0, y1 = p["cos"]["in"], p["cos"]["a"]
        if p["far"]:
            ax1.annotate("", xy=(x, y1), xytext=(x, y0), arrowprops=dict(arrowstyle="-|>", color=col, lw=0.8, alpha=0.7))
        ax1.scatter([x], [y0], s=16, color=col, alpha=0.85 if p["far"] else 0.35, linewidths=0, zorder=3)
    ax1.axvspan(1.5, 5.5, color="#f4f3ef", zorder=0)
    ax1.text(1.6, 0.87, "structurally far: distance ≥ 3 or unreachable", ha="left", va="top", fontsize=8.5, color=MUTED)
    ax1.set_xticks(range(len(DIST_CATS)), ["1 (linked)", "2", "3", "4", "5+", "unreachable"])
    ax1.set_ylabel("TF-IDF cosine")
    ax1.set_title("Each page's top-1 TF-IDF neighbour (237 pairs). Arrows, far pairs only: names masked, definition (a)",
                  loc="left", fontsize=10)
    ax1.scatter([], [], color=C_NAME, s=16, label=f"title-token names supply ≥ {NAME_SHARE_CUT:.0%} of the cosine")
    ax1.scatter([], [], color=C_STORY, s=16, label=f"names supply < {NAME_SHARE_CUT:.0%}")
    ax1.legend(frameon=False, fontsize=8.5, loc="upper left", bbox_to_anchor=(0.36, 0.92))
    for spine in ("top", "right"):
        ax1.spines[spine].set_visible(False)
    for k, (key, col, lab) in enumerate([("in", INK, "names in"), ("a", C_NAME, "names masked (a)"), ("b", "#8c6bff", "names masked (b)")]):
        v = null["variants"][key]
        xs = np.arange(len(DIST_CATS)) + (k - 1) * 0.18
        ax2.plot(xs, v["lift"], "o-", color=col, label=lab, lw=1.4, ms=4)
        ax2.fill_between(xs, v["lo95"], v["hi95"], color=col, alpha=0.12, lw=0)
    ax2.axhline(1, color=C_NULL, lw=1, ls="--")
    ax2.set_yscale("log")
    ax2.set_yticks([0.5, 1, 2, 4], ["0.5×", "1× (null)", "2×", "4×"])
    ax2.minorticks_off()
    ax2.set_xticks(range(len(DIST_CATS)), ["1 (linked)", "2", "3", "4", "5+", "unreachable"])
    ax2.set_xlabel("shortest-path distance, undirected Week 1 graph (all 303 pages)")
    ax2.set_ylabel("mean cosine ÷ null mean")
    ax2.set_title(f"All 45,753 pairs: mean cosine at each distance; bands = middle 95% of {N_PERM} node-label shuffles",
                  loc="left", fontsize=10)
    ax2.legend(frameon=False, fontsize=8.5)
    for spine in ("top", "right"):
        ax2.spines[spine].set_visible(False)
    plt.tight_layout()
    fig.savefig(FIG_DIR / "fig1_names_or_meaning.png", dpi=150)
    plt.close(fig)


# ----------------------------------------------------------------------
# 8. The LLM box
# ----------------------------------------------------------------------
def llm_grading(out):
    H = out["hook"]
    paragraph = (
        f"Storm and the Human Torch have strikingly similar Wikipedia articles: their TF-IDF cosine similarity is "
        f"{H['cos']:.2f}, which makes the Human Torch Storm's closest page among all 303 characters. Since TF-IDF rewards "
        f"distinctive shared vocabulary, this shows that their stories are closely related, both elemental heroes with "
        f"weather and fire powers. Yet the two pages do not link to each other, which reveals a missing connection in "
        f"the Marvel link network that Wikipedia's editors have overlooked."
    )
    ann = [
        {"claim": f"\"their TF-IDF cosine similarity is {H['cos']:.2f}, which makes the Human Torch Storm's closest page\"",
         "verdict": "True, and it is the only true sentence.",
         "why": f"The number is right under the page's TF-IDF. What it is made of is the problem: the single word "
                f"<em>storm</em> supplies {H['termContrib']:.3f} of the {H['cos']:.3f} ({H['termShare']:.0%})."},
        {"claim": "\"TF-IDF rewards distinctive shared vocabulary, this shows that their stories are closely related\"",
         "verdict": "A high cosine presented as evidence of similar meaning.",
         "why": "This is the exact flaw the course's \"On Test 2\" list asks you to spot. A cosine is a sum of per-word "
                "contributions; nobody looked at which words carry it. Here it is a surname: Johnny and Sue Storm."},
        {"claim": "\"both elemental heroes with weather and fire powers\"",
         "verdict": "A story invented to fit the number.",
         "why": "Neither word list supports it: <em>weather</em> and <em>fire</em> are not among the pair's top "
                "contributing terms. The explanation was written from general knowledge, not from the text that produced the cosine."},
        {"claim": "\"the two pages do not link to each other, which reveals a missing connection … editors have overlooked\"",
         "verdict": "\"Not linked\" read as \"the editors missed it\", without reading either page.",
         "why": f"Storm has {H['stormLinks']} link neighbours; the Human Torch is not one, and nothing on either page "
                f"suggests it should be. Across the corpus, {out['handLabels']['counts'].get('namesake', 0)} of the "
                f"{out['handLabels']['n']} close-but-far pairs we read were namesakes."},
        {"claim": "(what the paragraph never says)",
         "verdict": "One representation presented as the answer.",
         "why": f"With stopwords removed and raw counts, Storm's neighbours are X-Men pages; the link network gives "
                f"{H['stormLinks']} neighbours. The three lists share {H['overlaps'][0]} (counts ∩ TF-IDF top 10) and "
                f"{H['overlaps'][2]} (TF-IDF top 10 that are links) pages. Which one is \"similar\" depends on the representation."},
    ]
    return {"prompt": "Write a short, confident paragraph for a blog post about what TF-IDF similarity reveals about Storm "
                      "and the Human Torch. Use these facts: their TF-IDF cosine and that it is Storm's highest, and that the "
                      "two pages are not linked in the Wikipedia link network.",
            "paragraph": paragraph, "annotations": ann}


# ----------------------------------------------------------------------
# main
# ----------------------------------------------------------------------
def main():
    global INPUT_HASH
    t_start = time.time()
    INPUT_HASH = input_hash()

    with timed("load"):
        nodes, edges = week1.load_raw()
        pages = load_pages()
        names = sorted(pages)
        assert set(names) == set(nodes["node_id"]), "pages and nodes do not join"
        meta_nodes = nodes.set_index("node_id").loc[names]

    with timed("tfidf"):
        C = Corpus(pages, names)
        sk_ok = C.sklearn_matches()
        assert sk_ok, "hand-built TF-IDF and the corrected sklearn reconstruction differ"
        N = C.N
        idf_zero = sorted(t for t in C.terms if C.df[t] == N)
        corpus = {
            "nPages": N, "tokens": int(C.doc_len.sum()), "types": len(C.terms),
            "lenMin": int(C.doc_len.min()), "lenMedian": int(np.median(C.doc_len)), "lenMax": int(C.doc_len.max()),
            "oneDocShare": r3(np.mean([C.df[t] == 1 for t in C.terms])), "idfZero": idf_zero,
            "label": TOKEN_LABEL, "tfidfLabel": TFIDF_LABEL, "sklearnMatches": sk_ok,
            "week5Tokens": 744495, "week5Types": 26987,
            "pronouns": {t: {"df": C.df[t], "idf": r3(C.idf[C.term_idx[t]])} for t in FEMALE if t in C.term_idx},
        }
        log(f"    {corpus['tokens']:,} tokens, {corpus['types']:,} types; sklearn reconstruction matches: {sk_ok}")

    with timed("network"):
        D, U, dist, comp, giant, louvain, Q, comm = network(nodes, edges, names)
        iu = np.triu_indices(N, 1)
        cats_upper = np.array([dist_cat(x) for x in dist[iu]])
        net = {
            "nodes": N, "directedEdges": int(D.number_of_edges()), "undirectedEdges": int(U.number_of_edges()),
            "giantNodes": giant.number_of_nodes(), "giantEdges": giant.number_of_edges(),
            "outsideGiant": int((comp != 0).sum()), "isolates": int(sum(1 for n in U if U.degree(n) == 0)),
            "components": int(comp.max() + 1), "louvain": {"k": len(louvain), "Q": r3(Q), "seed": LOUVAIN_SEED},
            "nPairs": int(len(iu[0])), "pairsByDistance": {k: int((cats_upper == k).sum()) for k in DIST_CATS},
        }
        log(f"    giant {net['giantNodes']} nodes / {net['giantEdges']} edges; Louvain {len(louvain)} communities, Q = {Q:.3f}")

    with timed("names"):
        title_tok = set().union(*(title_tokens(n) for n in names))
        proper, n_seen = proper_names(pages)
        leadw, boiler = lead_names(pages, names)
        name_sets = {"a": title_tok, "b": proper, "c": title_tok | leadw}
        masks = {k: C.term_mask(v) for k, v in name_sets.items()}
        pron_mask = np.isin(np.array(C.terms), FEMALE)
        spaces = {"in": Space(C.TFIDF)}
        for k in DEFS:
            spaces[k] = Space(C.TFIDF, masks[k])
        names_meta = {}
        for k, d in DEFS.items():
            words = name_sets[k]
            names_meta[k] = {**d, "words": len(words), "maskedTerms": int(masks[k].sum()),
                             "maskedTokenShare": r3(C.counts[:, np.where(masks[k])[0]].sum() / C.doc_len.sum()),
                             "examples": sorted(words & {"storm", "frost", "kane", "jessica", "morituri", "squadron", "man",
                                                         "spider", "earth", "white", "black", "red", "devil", "knight",
                                                         "johnny", "sue", "weying", "ar", "shi", "x", "men"})}
        names_meta["b"]["seen"] = n_seen
        names_meta["c"]["leadWords"] = len(leadw - title_tok)
        names_meta["c"]["boilerplate"] = boiler
        names_meta["b"]["leaks"] = {w: (w in proper) for w in ("shi", "ar", "man", "spider", "earth", "storm", "hulk")}

    S = spaces["in"].S
    term = C.terms
    is_name = {k: masks[k] for k in DEFS}

    def term_rows(sp, i, j, k=N_TERMS):
        c = sp.contrib(i, j)
        top = np.argsort(-c)[:k]
        rows = []
        for t in top:
            if c[t] <= 0:
                break
            flags = sum(bit for bit, key in ((1, "a"), (2, "b"), (4, "c")) if is_name[key][t]) + (8 if pron_mask[t] else 0)
            rows.append([term[t], r4(c[t]), int(flags)])
        return rows

    with timed("pairs"):
        means = {k: float(sp.S[iu].mean()) for k, sp in spaces.items()}
        sel = top1_pairs(S)
        lab_order = {}
        plist = []
        for i, j in sel:
            d = dist_cat(dist[i, j])
            far = d in ("3", "4", "5+", "unr")
            c_in = spaces["in"].contrib(i, j)
            cos_in = S[i, j]
            rec = {"a": i, "b": j, "d": d, "far": far, "linked": bool(D.has_edge(names[i], names[j]) or D.has_edge(names[j], names[i])),
                   "cos": {"in": r4(cos_in)}, "share": {}, "rank": {"in": [spaces["in"].rank(i, j), spaces["in"].rank(j, i)]},
                   "fate": {}, "terms": {"in": term_rows(spaces["in"], i, j)}, "pron": {}}
            rec["pron"]["in"] = r3(c_in[pron_mask].sum() / cos_in)
            for k in DEFS:
                sp = spaces[k]
                rec["cos"][k] = r4(sp.S[i, j])
                rec["share"][k] = r3(c_in[masks[k]].sum() / cos_in)
                rk = [sp.rank(i, j), sp.rank(j, i)]
                rec["rank"][k] = rk
                rec["fate"][k] = "survive" if min(rk) <= SURVIVE_TOPK else "collapse"
                rec["terms"][k] = term_rows(sp, i, j)
                cm = sp.contrib(i, j)
                rec["pron"][k] = r3(cm[pron_mask].sum() / sp.S[i, j]) if sp.S[i, j] > 0 else 0
            rec["rise"] = {k: bool(rec["cos"][k] > rec["cos"]["in"]) for k in DEFS}
            # masking shifts every cosine up, so "rise" is also judged against each variant's own mean
            rec["liftRise"] = {k: bool(spaces[k].S[i, j] / means[k] > cos_in / means["in"]) for k in DEFS}
            # one sentence from each page for the readout: the top term, names in, and (far pairs) the top masked term
            want = [rec["terms"]["in"][0][0]] + ([rec["terms"][k][0][0] for k in DEFS if rec["terms"][k]] if far else [])
            rec["sent"] = {}
            for t in dict.fromkeys(want):
                rec["sent"][t] = [sentence_with(pages[names[i]], t), sentence_with(pages[names[j]], t)]
            plist.append(rec)
        far_pairs = [p for p in plist if p["far"]]
        pair_key = {frozenset((p["a"], p["b"])): p for p in plist}

        # the §0.2 count, reproduced with the notebook's own rule (cell 42): the top-1 term
        # of the pair, its share, and whether it is in either title
        seen, nd_rows = set(), []
        for i in range(N):
            j = int(np.argmax(S[i]))
            if frozenset((i, j)) in seen:
                continue
            seen.add(frozenset((i, j)))
            c = spaces["in"].contrib(i, j)
            t = int(np.argmax(c))
            share = c[t] / S[i, j]
            in_title = base(term[t]) in title_tokens(names[i]) or base(term[t]) in title_tokens(names[j])
            linked = D.has_edge(names[i], names[j]) or D.has_edge(names[j], names[i])
            if share >= NAME_SHARE_CUT and in_title and not linked:
                nd_rows.append([names[i], names[j], r3(S[i, j]), term[t], r3(share)])
        nd_rows.sort(key=lambda r: -r[4])

        # secondary "close" rule: the top 1% of all 45,753 pairs
        thr = float(np.quantile(S[iu], 1 - TOP_SHARE))
        top_mask = S[iu] >= thr
        top_far = top_mask & np.isin(cats_upper, ["3", "4", "5+", "unr"])
        far_set = {frozenset((p["a"], p["b"])) for p in far_pairs}
        top_far_pairs = {frozenset((int(iu[0][k]), int(iu[1][k]))) for k in np.where(top_far)[0]}
        secondary = {"threshold": r4(thr), "nPairs": int(top_mask.sum()), "nFar": int(top_far.sum()),
                     "overlapWithTop1Far": len(top_far_pairs & far_set),
                     "nameDrivenFar": int(sum(1 for k in np.where(top_far)[0]
                                              if spaces["in"].contrib(int(iu[0][k]), int(iu[1][k]))[masks["a"]].sum() / S[iu][k] >= NAME_SHARE_CUT))}

        summary = {"nPairs": len(plist), "nFar": len(far_pairs),
                   "byDistance": {k: sum(1 for p in plist if p["d"] == k) for k in DIST_CATS},
                   "nameDrivenFar": {k: sum(1 for p in far_pairs if p["share"][k] >= NAME_SHARE_CUT) for k in DEFS},
                   "nameDrivenAll": {k: sum(1 for p in plist if p["share"][k] >= NAME_SHARE_CUT) for k in DEFS},
                   "nameDrivenNear": {k: sum(1 for p in plist if not p["far"] and p["share"][k] >= NAME_SHARE_CUT) for k in DEFS},
                   "survive": {k: sum(1 for p in far_pairs if p["fate"][k] == "survive") for k in DEFS},
                   "rise": {k: sum(1 for p in far_pairs if p["rise"][k]) for k in DEFS},
                   "liftRise": {k: sum(1 for p in far_pairs if p["liftRise"][k]) for k in DEFS},
                   "meanCos": {k: r4(v) for k, v in means.items()},
                   "survivorsAll3": sum(1 for p in far_pairs if all(p["fate"][k] == "survive" for k in DEFS)),
                   "collapseAll3": sum(1 for p in far_pairs if all(p["fate"][k] == "collapse" for k in DEFS)),
                   "fateChanges": sum(1 for p in far_pairs if len({p["fate"][k] for k in DEFS}) > 1),
                   "pronounFar": sum(1 for p in far_pairs if p["pron"]["in"] >= NAME_SHARE_CUT),
                   "pronounMax": max(([p["pron"]["in"], p["a"], p["b"]] for p in far_pairs), key=lambda r: r[0]),
                   "pronounNearMax": max(([p["pron"]["in"], p["a"], p["b"]] for p in plist if not p["far"]), key=lambda r: r[0]),
                   "pronounAll": sum(1 for p in plist if p["pron"]["in"] >= NAME_SHARE_CUT),
                   "pronounSurvivors": {k: sum(1 for p in far_pairs if p["fate"][k] == "survive" and p["pron"][k] >= NAME_SHARE_CUT) for k in DEFS},
                   "nameDriven45": {"n": len(nd_rows), "of": len(seen), "rows": nd_rows[:12]},
                   "secondary": secondary}
        log(f"    {len(plist)} top-1 pairs, {len(far_pairs)} close-but-far; name-driven top-1 (notebook rule): {len(nd_rows)} of {len(seen)}")

    with timed("null"):
        def run_null():
            res = {}
            for key, sp in spaces.items():
                obs = distance_means(sp.S, cats_upper, iu)
                mu = float(sp.S[iu].mean())
                perm = permutation_null(sp.S, cats_upper, iu, RNG_SEED)
                res[key] = (obs, mu, perm)
            return res
        raw_null = cached("null", run_null)
        variants = {}
        for key, (obs, mu, perm) in raw_null.items():
            lift_perm = perm / mu
            p_hi = [(1 + int((perm[:, c] >= obs[c]).sum())) / (N_PERM + 1) for c in range(len(DIST_CATS))]
            p_lo = [(1 + int((perm[:, c] <= obs[c]).sum())) / (N_PERM + 1) for c in range(len(DIST_CATS))]
            variants[key] = {"mean": [r4(x) for x in obs], "overall": r4(mu), "lift": [r3(x) for x in obs / mu],
                             "lo95": [r3(x) for x in np.percentile(lift_perm, 2.5, axis=0)],
                             "hi95": [r3(x) for x in np.percentile(lift_perm, 97.5, axis=0)],
                             "min": [r3(x) for x in lift_perm.min(axis=0)], "max": [r3(x) for x in lift_perm.max(axis=0)],
                             "nullMean": [r4(x) for x in perm.mean(axis=0)],
                             "p": [r4(min(1.0, 2 * min(a, b))) for a, b in zip(p_hi, p_lo)]}
        excess = {k: r3(1 - (variants[k]["lift"][0] - 1) / (variants["in"]["lift"][0] - 1)) for k in DEFS}
        null = {"nPerm": N_PERM, "seed": RNG_SEED, "cats": DIST_CATS, "variants": variants, "excessRemovedAt1": excess,
                "nullMeanMaxDev": r4(max(abs(np.array(v["nullMean"]) / v["overall"] - 1).max() for v in variants.values()))}
        log(f"    lift at distance 1: " + ", ".join(f"{k} {v['lift'][0]}" for k, v in variants.items()))

    with timed("hand labels"):
        lab = pd.read_csv(LABELS_PATH, sep="\t", comment="#")
        idx = C.idx
        labels = {}
        for r in lab.itertuples(index=False):
            key = frozenset((idx[r.page_a], idx[r.page_b]))
            assert key in far_set, f"labelled pair is not close-but-far: {r.page_a} / {r.page_b}"
            labels[key] = (r.label, r.note)
        assert set(labels) == far_set, "every close-but-far pair needs exactly one hand label"
        for p in far_pairs:
            p["hand"], p["note"] = labels[frozenset((p["a"], p["b"]))]
        order = ["namesake", "mantle", "story", "template", "pronoun"]
        cross = {}
        for k in DEFS:
            cross[k] = {l: {"name": sum(1 for p in far_pairs if p["hand"] == l and p["share"][k] >= NAME_SHARE_CUT),
                            "notName": sum(1 for p in far_pairs if p["hand"] == l and p["share"][k] < NAME_SHARE_CUT)} for l in order}
        fate_cross = {k: {l: {"survive": sum(1 for p in far_pairs if p["hand"] == l and p["fate"][k] == "survive"),
                              "collapse": sum(1 for p in far_pairs if p["hand"] == l and p["fate"][k] == "collapse")} for l in order}
                      for k in DEFS}
        agree = {k: sum(1 for p in far_pairs if (p["hand"] == "namesake") == (p["share"][k] >= NAME_SHARE_CUT)) for k in DEFS}

        def side_by_side(p, why):
            t = p["terms"]["in"][0][0]
            return {"a": p["a"], "b": p["b"], "cos": p["cos"]["in"], "shareA": p["share"]["a"], "hand": p["hand"], "note": p["note"],
                    "term": t, "terms": p["terms"]["in"][:4], "sentA": p["sent"][t][0], "sentB": p["sent"][t][1], "why": why,
                    "cosA": p["cos"]["a"], "fateA": p["fate"]["a"], "d": p["d"]}
        fp = sorted([p for p in far_pairs if p["hand"] in ("story", "mantle") and p["share"]["a"] >= NAME_SHARE_CUT], key=lambda p: -p["cos"]["in"])
        fn = sorted([p for p in far_pairs if p["hand"] == "namesake" and p["share"]["a"] < NAME_SHARE_CUT], key=lambda p: -p["cos"]["in"])
        disagreements = []
        if fp:
            disagreements.append(side_by_side(fp[0], "code says name, text says story"))
        if fn:
            disagreements.append(side_by_side(fn[0], "code says not a name, text says namesake"))
        hand = {"n": len(far_pairs), "seed": HAND_SEED, "order": order, "counts": dict(Counter(p["hand"] for p in far_pairs)),
                "cross": cross, "fateCross": fate_cross, "agree": agree, "disagreements": disagreements,
                "falseName": {k: [[p["a"], p["b"]] for p in far_pairs if p["hand"] != "namesake" and p["share"][k] >= NAME_SHARE_CUT] for k in DEFS},
                "missedName": {k: [[p["a"], p["b"]] for p in far_pairs if p["hand"] == "namesake" and p["share"][k] < NAME_SHARE_CUT] for k in DEFS}}
        log(f"    hand labels: {hand['counts']}; agreement with the (a) rule: {agree['a']} of {len(far_pairs)}")

    with timed("hook and §0.2 checks"):
        s, h = C.idx["Storm_(Marvel_Comics)"], C.idx["Human_Torch"]
        top_s = int(np.argmax(S[s]))
        cs = spaces["in"].contrib(s, h)
        STOPW = set(ENGLISH_STOP_WORDS)
        keep_idx = np.array([j for j, t in enumerate(term) if base(t) not in STOPW])
        Sc = Space(C.counts[:, keep_idx]).S
        top10 = lambda M: {int(j) for j in np.argsort(-M[s])[:10]}
        links = {C.idx[n] for n in set(D.successors(names[s])) | set(D.predecessors(names[s]))}
        hook = {"storm": s, "torch": h, "topNeighbour": top_s, "cos": r3(S[s, h]),
                "termContrib": r3(cs[C.term_idx["storm"]]), "termShare": r3(cs[C.term_idx["storm"]] / S[s, h]),
                "terms": term_rows(spaces["in"], s, h), "linked": bool(D.has_edge(names[s], names[h]) or D.has_edge(names[h], names[s])),
                "distance": dist_cat(dist[s, h]), "stormLinks": len(links),
                "overlaps": [len(top10(Sc) & top10(S)), len(top10(Sc) & links), len(top10(S) & links)],
                "maskedCos": {k: r3(spaces[k].S[s, h]) for k in DEFS},
                "maskedRank": {k: spaces[k].rank(s, h) for k in DEFS},
                "maskedTop": {k: int(np.argmax(spaces[k].S[s])) for k in DEFS},
                "maskedTopDist": {k: dist_cat(dist[s, int(np.argmax(spaces[k].S[s]))]) for k in DEFS},
                "countsTop": [int(j) for j in np.argsort(-Sc[s])[:3]],
                "sentTorch": sentence_with(pages["Human_Torch"], "Storm"), "sentStorm": sentence_with(pages[names[s]], "Storm")}
        jj, jd = C.idx["Jessica_Jones"], C.idx["Spider-Woman_(Jessica_Drew)"]
        cj = spaces["in"].contrib(jj, jd)
        allpairs_rank = int((S[iu] > S[jj, jd]).sum()) + 1
        jessica = {"a": jj, "b": jd, "cos": r3(S[jj, jd]), "share": r3(cj[C.term_idx["jessica"]] / S[jj, jd]),
                   "rankOverall": allpairs_rank, "linked": bool(D.has_edge(names[jj], names[jd]) or D.has_edge(names[jd], names[jj])),
                   "terms": term_rows(spaces["in"], jj, jd), "cosA": r3(spaces["a"].S[jj, jd]),
                   "sentA": sentence_with(pages["Jessica_Jones"], "Drew"), "sentB": sentence_with(pages["Spider-Woman_(Jessica_Drew)"], "Jones")}
        mor = {}
        for a, b, aliases in [("Scaredycat", "Scatterbrain_(Morituri)", ["Scaredycat", "Scatterbrain", "Pilar Lisieux", "Will Deguchi", "Pilar", "Deguchi"]),
                              ("Backhand_(character)", "Vyking", ["Backhand", "Vyking", "Greg Mattingly", "Harold Carl Everson", "Mattingly", "Everson"])]:
            shared, ta, tb = without_shared_sentences(pages, a, b, aliases)
            mor[a] = {"a": C.idx[a], "b": C.idx[b], "before": r3(S[C.idx[a], C.idx[b]]), "after": r3(cosine(tfidf_vec(C, ta), tfidf_vec(C, tb))),
                      "removed": len(shared), "example": sorted(shared)[0] if shared else ""}
        top5 = [[names[i], names[j], r3(S[i, j])] for i, j in
                [(iu[0][k], iu[1][k]) for k in np.argsort(-S[iu])[:5]]]

    with timed("representations"):
        def reps():
            sents, sent_tokens = build_sentences(pages, names)
            P_, vocab, widx = ppmi_matrix(sent_tokens)
            rows = {w: P_[widx[w]] for w in vocab}
            Xp = averaged_pages(C, rows, len(vocab), sparse_rows=True)
            wv = train_w2v(sent_tokens)
            Xw = averaged_pages(C, wv, 100)
            return {"nSent": len(sents), "ppmiRows": len(vocab), "w2vWords": len(wv), "Xp": Xp, "Xw": Xw}
        R = cached("reps", reps)
        rep_spaces = {"counts": Space(C.counts[:, keep_idx]), "ppmi": Space(R["Xp"]), "w2v": Space(R["Xw"])}
        rep_terms = np.array(term)[keep_idx]
        hand_by = {frozenset((p["a"], p["b"])): p["hand"] for p in far_pairs}
        rep_rows = []
        for key, label in [("tfidf", "TF-IDF (the post)"), ("counts", "counts, stopwords removed (Week 5)"),
                           ("ppmi", "PPMI-averaged page vectors (±2, words ≥ 20 uses)"), ("w2v", "Word2Vec-averaged page vectors (skip-gram, seed 0)")]:
            M = S if key == "tfidf" else rep_spaces[key].S
            t1 = top1_pairs(M)
            farr = [(i, j) for i, j in t1 if dist_cat(dist[i, j]) in ("3", "4", "5+", "unr")]
            fs = {frozenset(p) for p in farr}
            mu = float(M[iu].mean())
            lift1 = float(M[iu][cats_upper == "1"].mean() / mu)
            row = {"key": key, "label": label, "nTop1": len(t1), "nFar": len(farr), "shared": len(fs & far_set),
                   "sharedNamesake": sum(1 for k in fs & far_set if hand_by[k] == "namesake"),
                   "sharedStory": sum(1 for k in fs & far_set if hand_by[k] in ("story", "mantle")),
                   "lift1": r3(lift1), "examples": []}
            new = sorted((p for p in farr if frozenset(p) not in far_set), key=lambda p: -M[p[0], p[1]])
            for i, j in new[:4]:
                ex = {"a": i, "b": j, "cos": r3(M[i, j]), "d": dist_cat(dist[i, j])}
                if key == "counts":
                    c = rep_spaces["counts"].contrib(i, j)
                    top = np.argsort(-c)[:4]
                    ex["terms"] = [[str(rep_terms[t]), r3(c[t] / M[i, j])] for t in top]
                row["examples"].append(ex)
            if key == "counts":
                carriers = Counter()
                for i, j in farr:
                    c = rep_spaces["counts"].contrib(i, j)
                    carriers[str(rep_terms[int(np.argmax(c))])] += 1
                row["topCarriers"] = carriers.most_common(6)
            rep_rows.append(row)
        robustness = {"reps": rep_rows, "nSent": R["nSent"], "ppmiRows": R["ppmiRows"], "w2vWords": R["w2vWords"]}

    # sanity: the §0.2 numbers, recomputed here, against the exercise notebook
    checks = [
        ("tokens (Week 6 tokenizer)", corpus["tokens"], NOTEBOOK["tokens"]),
        ("types", corpus["types"], NOTEBOOK["types"]),
        ("tokens per page: min / median / max", [corpus["lenMin"], corpus["lenMedian"], corpus["lenMax"]],
         [NOTEBOOK["lenMin"], NOTEBOOK["lenMedian"], NOTEBOOK["lenMax"]]),
        ("terms with idf = 0", idf_zero, NOTEBOOK["idfZero"]),
        ("top 5 TF-IDF pairs", top5, NOTEBOOK["topPairs"]),
        ("unlinked top-1 pairs carried ≥30% by one title word", [len(nd_rows), len(seen)], NOTEBOOK["nameDriven"]),
        ("giant component: nodes / edges", [net["giantNodes"], net["giantEdges"]], NOTEBOOK["giant"]),
        ("Louvain (seed 42): communities / Q", [len(louvain), r3(Q)], NOTEBOOK["louvain"]),
        ("6.5 name filter: names / distinct words", [len(proper), n_seen], NOTEBOOK["proper"]),
        ("Storm ↔ Human Torch cosine", round(hook["cos"], 2), NOTEBOOK["stormTorch"]),
        ("… of which 'storm'", hook["termContrib"], NOTEBOOK["stormContrib"]),
        ("Storm's link neighbours", hook["stormLinks"], NOTEBOOK["stormLinks"]),
        ("Storm top-10 overlaps: counts∩TF-IDF / counts in links / TF-IDF in links", hook["overlaps"], NOTEBOOK["stormOverlaps"]),
        ("Scaredycat ↔ Scatterbrain before / after template removal", [mor["Scaredycat"]["before"], mor["Scaredycat"]["after"]], NOTEBOOK["morituri"]),
        ("Jessica Jones ↔ Jessica Drew: share from 'jessica'", round(jessica["share"], 2), NOTEBOOK["jessica"]),
        ("PPMI rows (words ≥ 20 uses) / sentences", [robustness["ppmiRows"], robustness["nSent"]], [NOTEBOOK["ppmiRows"], NOTEBOOK["sentences"]]),
        ("Word2Vec vocabulary (min_count 5)", robustness["w2vWords"], NOTEBOOK["w2vWords"]),
    ]
    sanity = [{"what": w, "ours": o, "notebook": n, "ok": o == n} for w, o, n in checks]
    log("")
    log("Sanity: this run vs week6/week6_exercises.ipynb")
    for c in sanity:
        log(f"  {'ok ' if c['ok'] else 'DIFF'}  {c['what']}: {c['ours']}  (notebook: {c['notebook']})")

    # pages
    louvain_names = []
    for k, c in enumerate(louvain):
        top = sorted(c, key=lambda n: -giant.degree(n))[:3]
        louvain_names.append([k, len(c), top])
    pages_out = {"id": names, "name": [n.replace("_", " ") for n in names], "url": meta_nodes["url"].tolist(),
                 "tokens": C.doc_len.astype(int).tolist(), "degree": [int(U.degree(n)) for n in names],
                 "comp": comp.tolist(), "comm": comm.tolist()}

    # widget: each page's WIDGET_K closest pages, names in, with what carries each cosine
    widget = {"k": WIDGET_K, "nb": []}
    for i in range(N):
        row = []
        for j in np.argsort(-S[i])[:WIDGET_K]:
            j = int(j)
            row.append({"j": j, "cos": r3(S[i, j]), "cosA": r3(spaces["a"].S[i, j]), "cosB": r3(spaces["b"].S[i, j]),
                        "cosC": r3(spaces["c"].S[i, j]), "d": dist_cat(dist[i, j]),
                        "t": [[t, round(c, 3), f] for t, c, f in term_rows(spaces["in"], i, j, k=5)],
                        "tA": [[t, round(c, 3), f] for t, c, f in term_rows(spaces["a"], i, j, k=5)]})
        widget["nb"].append(row)

    out = {
        "meta": {
            "generatedAt": datetime.now(timezone.utc).isoformat(), "courseWeek": COURSE_WEEK_URL, "dataPage": DATA_PAGE_URL,
            "datasetNote": "marvel_pages.zip, week1_nodes.tsv and week1_edges.tsv are the course's frozen snapshot, committed to "
                           "data/raw/ so the pipeline runs offline; week6_hand_labels.tsv is our own reading of the close-but-far pairs.",
            "versions": {"sklearn": sklearn.__version__, "numpy": np.__version__, "networkx": nx.__version__},
            "params": {"closeTopK": CLOSE_TOPK, "farMin": FAR_MIN, "nameShareCut": NAME_SHARE_CUT, "surviveTopK": SURVIVE_TOPK,
                       "handSeed": HAND_SEED, "topShare": TOP_SHARE, "nPerm": N_PERM, "seed": RNG_SEED, "nTerms": N_TERMS},
            "network": net,
        },
        "corpus": corpus, "names": names_meta, "pages": pages_out, "louvain": louvain_names,
        "pairs": {"summary": summary, "list": plist},
        "null": null, "handLabels": hand, "hook": hook, "jessica": jessica, "morituri": mor,
        "robustness": robustness, "sanity": sanity, "widget": {"file": PAIRS_PATH.name, "k": WIDGET_K},
    }
    out["llmGrading"] = llm_grading(out)

    with timed("figures"):
        figures(out)

    TIMINGS["total"] = round(time.time() - t_start, 1)
    out["meta"]["timings"] = TIMINGS
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    with open(PAIRS_PATH, "w", encoding="utf-8") as f:
        json.dump(widget, f, ensure_ascii=False, separators=(",", ":"))
    log("")
    log("Runtime summary (seconds): " + ", ".join(f"{k} {v}" for k, v in TIMINGS.items()))
    log(f"Wrote {OUTPUT_PATH.relative_to(ROOT)} ({OUTPUT_PATH.stat().st_size / 1024:.0f} kB) and "
        f"{PAIRS_PATH.relative_to(ROOT)} ({PAIRS_PATH.stat().st_size / 1024:.0f} kB)")
    return out


if __name__ == "__main__":
    main()
