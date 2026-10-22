"""
Week 7: the spaCy run and the 7.8 resolution rules, as a library.

Lifted from week7/week7_exercises.ipynb, exercise 7.8 (cells 78-99), so the pipeline
(scripts/week7_analyze.py) and the notebook (weeks/week7/week7_gonuts.ipynb) share one
copy of every rule:

  - the paragraph-as-document spaCy run (en_core_web_sm, lemmatizer disabled; one
    non-empty line of a page = one paragraph), cached under data/cache/ (git-ignored),
    keyed on the corpus hash plus the spaCy and model versions
  - LEAD / TAIL trimming and the " / " split that produce `name`
  - the alias table, the page-title gazetteer (multi-word or hyphenated titles only),
    the corpus-wide majority-label vote and the DROP list that produce `is_person`
  - title_name(page), the page subject's own names and the page-local first-name rule
    that produce `entity`
  - the gold-sample scorer (strict / overlap, optional trimming)
  - the sentence and paragraph co-occurrence builders and the entities-per-sentence table

Nothing here was tuned on the gold sample after 7.8: the alias table, DROP list and
gazetteer are byte-for-byte the notebook's.
"""

import hashlib
import re
import time
import urllib.parse
import zipfile
from collections import Counter
from itertools import combinations
from pathlib import Path

import networkx as nx
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
CACHE_DIR = ROOT / "data" / "cache"
PAGES_ZIP = RAW_DIR / "marvel_pages.zip"
GOLD_PATH = RAW_DIR / "week7_ner_gold_sample.tsv"

MODEL = "en_core_web_sm"
UNIT = ["page", "line", "sentence"]              # (page, line) = paragraph; + sentence number = sentence
SENTENCE_END = re.compile(r"(?<=[.!?])\s+")      # 7.2's splitter, used only to draw the gold sample

# ----------------------------------------------------------------------
# The 7.8 rules (cells 82, 89, 90), unchanged
# ----------------------------------------------------------------------
LEAD = re.compile(r"^(?:the|The)\s+")            # "the Black Knight" -> "Black Knight"
TAIL = re.compile(r"(?:’s|'s|'|’)$")              # "Luke Cage's"      -> "Luke Cage"

# canonical name: [other names of the same individual]
ALIASES = {
    "Spider-Man": ["Peter Parker", "Peter Benjamin Parker"],
    "Iron Man": ["Tony Stark", "Anthony Stark"],
    "Hulk": ["Bruce Banner", "Robert Bruce Banner"],
    "Wolverine": ["Logan", "James Howlett"],
    "Thor": ["Thor Odinson"],
    "Cyclops": ["Scott Summers"],
    "Storm": ["Ororo Munroe"],
    "Professor X": ["Charles Xavier", "Professor Charles Xavier"],
    "Magneto": ["Max Eisenhardt", "Erik Lehnsherr"],
    "Mister Fantastic": ["Reed Richards"],
    "Scarlet Witch": ["Wanda Maximoff"],
    "Quicksilver": ["Pietro Maximoff"],
    "Black Cat": ["Felicia Hardy"],
    "Doctor Strange": ["Stephen Strange"],
    "Doctor Doom": ["Victor von Doom", "Doom"],
    "Deadpool": ["Wade Wilson"],
    "Moon Knight": ["Marc Spector"],
    "Daredevil": ["Matt Murdock"],
    "Star-Lord": ["Peter Quill", "Peter Jason Quill"],
    "Black Bolt": ["Blackagar Boltagon"],
    "Mary Jane Watson": ["Mary Jane"],
}
ALIAS_OF = {alias: canon for canon, others in ALIASES.items() for alias in [canon] + others}

# Shared codenames: recognised as persons, but NOT merged with any one real name
NOT_MERGED = {
    "Captain America": "Steve Rogers, Isaiah Bradley, William Burnside, Jeffrey Mace, John Walker (all have pages)",
    "Venom": "Eddie Brock, Flash Thompson, Mac Gargan, ... (Venom page lists the hosts)",
    "Black Panther": "T'Challa and Shuri (page Shuri_(character))",
    "Ghost Rider": "Johnny Blaze and Danny Ketch (two pages)",
    "Spider-Woman": "Jessica Drew, Julia Carpenter, Gwen Stacy (three pages)",
    "She-Hulk": "Jennifer Walters and Lyra (page She-Hulk_(Lyra))",
    "Captain Marvel": "Mar-Vell, Carol Danvers, Genis-Vell, Khn'nr (pages)",
    "Black Widow": "Natasha Romanova and Yelena Belova (two pages)",
    "Green Goblin": "Norman Osborn, Harry Osborn, Phil Urich (page Phil_Urich)",
    "Phoenix": "the Phoenix Force, Jean Grey, Rachel Summers (three pages)",
    "Iron Fist": "a title passed down a line of warriors (Danny Rand, Orson Randall, ...)",
    "Hawkeye": "Clint Barton and Kate Bishop (same page)",
    "Power Man": "Luke Cage and Victor Alvarez (page Power_Man_(Victor_Alvarez))",
    "Ms. Marvel": "Carol Danvers and Kamala Khan",
    "Psylocke": "Betsy Braddock and Kwannon",
    "Ant-Man": "Hank Pym and Scott Lang",
    "Captain Britain": "Brian Braddock and Betsy Braddock",
    "Nova": "Richard Rider and Sam Alexander",
}

# Called PERSON by the model, but teams, publishers or plain words
DROP = {"Hydra", "America", "Appendix", "Uncanny X-Men", "Marvel Wiki", "Marvel Universe", "Dark Avengers",
        "Volumes", "Hire", "Wakandan", "Spider", "Cloak and Dagger", "Sean and Chris", "Marvel", "Avengers"}


def title_name(page):
    """Page id -> plain name: 'Storm_(Marvel_Comics)' -> 'Storm'."""
    return re.sub(r"\s*\(.*\)$", "", page.replace("_", " "))


def clean_name(text):
    """The `name` column: trimmed span, anything after ' / ' dropped ('Eddie Brock / Venom' -> 'Eddie Brock')."""
    return TAIL.sub("", LEAD.sub("", text.strip())).strip().split(" / ")[0].strip()


def trimmed(start, text):
    """(start, end) of a span after removing a leading 'the' and a trailing possessive."""
    without_lead = LEAD.sub("", text)
    start += len(text) - len(without_lead)
    return start, start + len(TAIL.sub("", without_lead))


# ----------------------------------------------------------------------
# Corpus and the spaCy run (cell 80)
# ----------------------------------------------------------------------
def load_pages(path=PAGES_ZIP):
    """node_id -> article text. File names are URL-encoded node ids."""
    with zipfile.ZipFile(path) as z:
        return {urllib.parse.unquote(n.split("/")[-1][:-4]): z.read(n).decode("utf-8")
                for n in z.namelist() if n.endswith(".txt") and "README" not in n}


def corpus_hash(pages):
    h = hashlib.sha1()
    for name in sorted(pages):
        h.update(name.encode())
        h.update(pages[name].replace("\r\n", "\n").encode())
    return h.hexdigest()[:12]


def versions():
    import spacy
    nlp_meta = spacy.util.get_package_version(MODEL)
    return {"spacy": spacy.__version__, "model": MODEL, "modelVersion": nlp_meta}


def paragraphs_of(pages):
    names = sorted(pages)
    return [(name, line_no, line) for name in names
            for line_no, line in enumerate(pages[name].split("\n")) if line.strip()]


def run_spacy(pages, use_cache=True, log=print):
    """Raw mentions (page, line, sentence, start, end, text, label) and the sentence table
    (page, line, sentence, text). Cached as parquet, keyed on corpus + spaCy + model versions."""
    import spacy
    v = versions()
    key = f"{corpus_hash(pages)}-spacy{v['spacy']}-{MODEL}{v['modelVersion']}"
    m_path, s_path = CACHE_DIR / f"week7_mentions-{key}.parquet", CACHE_DIR / f"week7_sentences-{key}.parquet"
    if use_cache and m_path.exists() and s_path.exists():
        log(f"    (cache hit: {m_path.name})")
        mentions, sentences = pd.read_parquet(m_path), pd.read_parquet(s_path)
        return mentions, sentences, {"cache": True, "key": key, "seconds": 0.0}
    t0 = time.time()
    nlp = spacy.load(MODEL, disable=["lemmatizer"])
    paragraphs = paragraphs_of(pages)
    mention_rows, sentence_rows = [], []
    for (name, line_no, line), doc in zip(paragraphs, nlp.pipe((p[2] for p in paragraphs), batch_size=64)):
        for sent_no, sent in enumerate(doc.sents):
            sentence_rows.append((name, line_no, sent_no, sent.text))
            for ent in sent.ents:
                mention_rows.append((name, line_no, sent_no, ent.start_char, ent.end_char, ent.text, ent.label_))
    mentions = pd.DataFrame(mention_rows, columns=UNIT + ["start", "end", "text", "label"])
    sentences = pd.DataFrame(sentence_rows, columns=UNIT + ["text"])
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    mentions.to_parquet(m_path, index=False)
    sentences.to_parquet(s_path, index=False)
    secs = round(time.time() - t0, 1)
    log(f"    spaCy run: {secs}s, cached to {m_path.name}")
    return mentions, sentences, {"cache": False, "key": key, "seconds": secs}


def mention_hash(df):
    """Hash of the (page, line, start, end, label) columns, row order included."""
    h = hashlib.sha1()
    for row in df[["page", "line", "start", "end", "label"]].astype(str).itertuples(index=False):
        h.update("\t".join(row).encode())
        h.update(b"\n")
    return h.hexdigest()[:16]


# ----------------------------------------------------------------------
# Resolution (cells 89-90)
# ----------------------------------------------------------------------
def subjects(nodes):
    """page -> (canonical name, set of single name words): title, alias table and the
    real name in brackets in the page's description ('Black Bolt (Blackagar Boltagon) is ...')."""
    out = {}
    for page, description in zip(nodes.node_id, nodes.description):
        canon = ALIAS_OF.get(title_name(page), title_name(page))
        own_names = {title_name(page), *ALIASES.get(canon, [])}
        bracket = re.match(r"^(?:The )?[^(]{1,60}?\(([^,;)]+)", str(description))
        if bracket:
            own_names.add(bracket.group(1).strip())
        words = {w for n in own_names for w in n.split() if w[0].isupper() and len(w) > 2}
        out[page] = (canon, words, own_names)
    return out


def gazetteer(nodes):
    return (set(ALIAS_OF) | set(NOT_MERGED)
            | {title_name(p) for p in nodes.node_id if " " in title_name(p) or "-" in title_name(p)})


def resolve_mentions(mentions, nodes, local_target=None):
    """Adds name, is_person and entity to a copy of the raw mentions (never edits text/label).
    local_target (Week 7, optional): page -> entity the page-local rule should resolve to
    instead of the page's title canon (holder pages such as Ghost_Rider_(Danny_Ketch), where
    7.8 sent 'Danny' to the shared codename). None reproduces 7.8 exactly."""
    m = mentions.copy()
    subject = subjects(nodes)
    gaz = gazetteer(nodes)
    m["name"] = [clean_name(t) for t in m.text]
    majority = m.groupby("name").label.agg(lambda s: s.value_counts().index[0])
    m["is_person"] = m.name.isin(gaz) | ((m.label == "PERSON") & (m.name.map(majority) == "PERSON"))
    m.loc[m.name.isin(DROP), "is_person"] = False

    def resolve(page, name):
        if name in ALIAS_OF:
            return ALIAS_OF[name]
        canon, own_words, _ = subject.get(page, (None, set(), set()))
        if " " not in name and name in own_words:    # page-local rule
            return (local_target or {}).get(page, canon)
        return name

    m["entity"] = [resolve(p, n) if ok else None for p, n, ok in zip(m.page, m.name, m.is_person)]
    return m, majority


def raw_person_mentions(mentions):
    """The 'raw' instrument for the robustness table: spaCy PERSON spans only, trimmed,
    no gazetteer, no vote, no drop list, no aliases, no page-local rule."""
    m = mentions.copy()
    m["name"] = [clean_name(t) for t in m.text]
    m["is_person"] = m.label == "PERSON"
    m["entity"] = [n if ok else None for n, ok in zip(m.name, m.is_person)]
    return m


# ----------------------------------------------------------------------
# The gold sample (cells 78, 82)
# ----------------------------------------------------------------------
def gold_candidates(pages):
    candidates = []
    for name in sorted(pages):
        for line_no, line in enumerate(pages[name].split("\n")):
            if len(line.split()) < 8:
                continue
            position = 0
            for piece in SENTENCE_END.split(line):
                start = line.index(piece, position)
                position = start + len(piece)
                if len(piece.split()) >= 4:
                    candidates.append((name, line_no, start, start + len(piece), piece))
    return candidates


def gold_spans(sentence, persons):
    """Longer names first; a name listed twice is placed twice."""
    taken = []
    for person in sorted(filter(None, persons.split(" | ")), key=len, reverse=True):
        for mm in re.finditer(r"(?<!\w)" + re.escape(person) + r"(?!\w)", sentence):
            if not any(mm.start() < e and s < mm.end() for s, e, _ in taken):
                taken.append((mm.start(), mm.end(), person))
                break
    return sorted(taken)


def load_gold(pages, path=GOLD_PATH, seed=42, n=80):
    gold = pd.read_csv(path, sep="\t", keep_default_na=False)
    candidates = gold_candidates(pages)
    rng = np.random.default_rng(seed)
    picked = sorted(rng.choice(len(candidates), size=n, replace=False))
    drawn = [candidates[i][:4] for i in picked]
    same = drawn == [tuple(r) for r in gold[["page", "line", "start", "end"]].values.tolist()]
    gold["spans"] = [gold_spans(s, p) for s, p in zip(gold.sentence, gold.persons)]
    return gold, {"candidates": len(candidates), "drawn": n, "sampleMatches": bool(same)}


def evaluate(mentions, is_person, gold, trim=False):
    """Span-level P/R of a person detector (cell 82). is_person: boolean Series aligned with mentions."""
    tp_strict = tp_overlap = n_pred = n_gold = 0
    by_par = {k: g for k, g in mentions.groupby(["page", "line"])}
    for g in gold.itertuples():
        par = by_par.get((g.page, g.line))
        if par is None:
            inside = mentions.iloc[0:0]
        else:
            inside = par[(par.start >= g.start) & (par.end <= g.end)]
        inside = inside[is_person[inside.index]]
        pred = [trimmed(r.start - g.start, r.text) if trim else (r.start - g.start, r.end - g.start)
                for r in inside.itertuples()]
        n_pred += len(pred)
        n_gold += len(g.spans)
        tp_strict += len(set(pred) & {(s, e) for s, e, _ in g.spans})
        tp_overlap += sum(any(ps < e and s < pe for ps, pe in pred) for s, e, _ in g.spans)
    p, r = tp_strict / n_pred, tp_strict / n_gold
    return {"predicted": n_pred, "gold": n_gold, "tp": tp_strict, "precision": round(p, 2), "recall": round(r, 2),
            "precisionExact": p, "recallExact": r, "recallOverlap": round(tp_overlap / n_gold, 2)}


def gold_outcomes(mentions, gold):
    """Every gold span in one category, from all overlapping model spans (cell 84)."""
    by_par = {k: g for k, g in mentions.groupby(["page", "line"])}
    rows = []
    for g in gold.itertuples():
        par = by_par.get((g.page, g.line))
        inside = par[(par.start >= g.start) & (par.end <= g.end)] if par is not None else mentions.iloc[0:0]
        inside = inside.assign(start=inside.start - g.start, end=inside.end - g.start)
        for s, e, person in g.spans:
            ov = inside[(inside.start < e) & (s < inside.end)]
            asp = ov[ov.label == "PERSON"]
            if ((asp.start == s) & (asp.end == e)).any():
                out = "found, exact"
            elif len(asp):
                out = "found, wrong boundary"
            elif len(ov):
                out = "wrong label: " + ov.label.iloc[0]
            else:
                out = "missed"
            rows.append((out, person))
    return pd.DataFrame(rows, columns=["outcome", "gold"])


# ----------------------------------------------------------------------
# Co-occurrence (cells 93, 99)
# ----------------------------------------------------------------------
def network_mentions(persons, min_mentions=3):
    counts = persons.entity.value_counts()
    return persons[persons.entity.isin(counts[counts >= min_mentions].index)]


def unit_entities(net_mentions, unit_columns):
    """unit -> sorted list of distinct entities, units with >= 2 entities only."""
    ents = net_mentions.groupby(unit_columns).entity.agg(lambda s: sorted(set(s)))
    return ents[ents.map(len) >= 2]


def cooccurrence_graph(net_mentions, unit_columns):
    """Weighted graph: weight = number of units in which both entities are mentioned (cell 93)."""
    pair_count = Counter()
    for _, unit in net_mentions.groupby(unit_columns):
        for a, b in combinations(sorted(set(unit.entity)), 2):
            pair_count[(a, b)] += 1
    graph = nx.Graph()
    graph.add_weighted_edges_from((a, b, w) for (a, b), w in pair_count.items())
    return graph
