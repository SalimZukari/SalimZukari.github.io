# Named together, mostly linked already: can the prose rebuild the graph?

*Week 7 · NLP III · exercise 7.13, "Go nuts with your LLM" (opener 5, "Can text build a useful network?").*
Interactive version: [weeks/week7.html](../week7.html) · exploration and validation: [week7_gonuts.ipynb](week7_gonuts.ipynb) ·
pipeline: `scripts/week7_analyze.py` (+ `scripts/week7_ner.py`) → `data/processed/week7.json`, `week7_evidence.json`.

The first half of the course gave us the editors' hyperlink network between the 303 Marvel pages; the second half gave us the pages as
text. This post puts the two halves against each other. If you build a network from the prose alone (two characters linked whenever
they are named in the same sentence), how much of the hyperlink network comes back? And are the edges that exist in only one of the
two real relationships, or artefacts of how the text is written and tagged?

We picked opener 5 because it is the only one that uses both halves of the course. 7.8 had already built and checked the instrument.
Opener 1 would repeat Week 6's spine with a different encoder, and openers 3, 4 and 6 leave the network out.

**Instrument, stated once and meant everywhere below unless a line says otherwise.** spaCy 3.8.16 with `en_core_web_sm` 3.8.0, one
paragraph (a non-empty line of a page) per document; the **sentence** window; entities **after the 7.8 resolution rules** (alias table,
multi-word page-title gazetteer, corpus-wide majority vote, drop list, page-local first-name rule); nodes = entities with **≥ 3
mentions**; **list sentences** (≥ 6 entities) kept. On the 80-sentence gold sample (174 PERSON spans) the rules give **P = 0.92,
R = 0.64** (the model alone: 0.84 / 0.49; recall ± 0.07 at 95%). That is optimistic: the drop list and part of the gazetteer were
written after seeing errors on this same sample. The sample was labelled by one annotator, Claude, before any model output was seen,
and the group did not blind-check it. Hyperlinks: the Week 1 network made **undirected** (a link either way counts), all 303 pages,
1,434 edges.

Every number below comes from `week7.json`. Every 7.8 number reproduces exactly: 15,793 paragraphs, 38,763 sentences and 94,099 spans
(the hash of the (page, line, start, end, label) columns equals that of 7.8's `ner_mentions_raw.tsv`); the sentence network's
1,848 nodes and 8,401 edges; 640 page-subject edges at 64% hyperlinked. The page's sanity table lists them side by side.

7.13's checklist: **question** §1 · **representation** sentence co-mention on the page subjects, §2 · **one figure** §3 ·
**surprise** §3 and §5 · **text check** §5 · **limitation** §4 and §6.

---

## 1 · The hook: a marriage and a mash-up weigh the same

Black Panther – Storm share 28 sentences across five pages (Arabian Knight, Black Panther, Isaiah Bradley, Shamrock, Storm). They meet
as children, marry, have the marriage annulled and rule together, and most of those sentences name two or three characters. Spider-Man –
Moon Knight share 7, and the first one in our sample is this:

> This causes them to round up Arachknight (a combination of Spider-Man and Moon Knight), Ghost Panther (a combination of Ghost Rider and
> Black Panther), Green Widow … *(Adam Warlock's page, 11 names)*

Only one of the seven describes the two teaming up. To a co-mention network both are the same kind of thing, one more sentence on an
edge, and both pairs are hyperlinked. So the question: **when the prose puts two characters in one sentence, did the editors link them?
And when they didn't, who is right?**

## 2 · Making the two networks comparable

The hyperlink network's nodes are the 303 pages. The text network's nodes are whatever names spaCy finds. Each step from one to the
other drops something:

| step | count | what it loses |
|---|---|---|
| prose | 38,763 sentences in 15,793 paragraphs | the link markup: we can't see where on a page a link sits |
| spans | 94,099, 33,645 of them PERSON | codenames typed ORG/GPE/LOC: *Captain America* PERSON 0 of 400 times, *Venom* 1 of 545 |
| person mentions | 38,488 after the rules | still R = 0.64; 22 gold names get no span at all |
| entities | 6,930 (from 6,967 names); 1,848 share a sentence with ≥ 3 mentions | bare first names stay ambiguous; one person under two names stays two nodes |
| page subjects | **229 of 303** pages map to an entity | **74 never become a node**: 51 names are never a person mention (19 typed ORG, 11 GPE, 5 PRODUCT, …; 12 never a span), 17 have 1–2 mentions, 6 are versions of another page |
| edges | 589 pairs of page subjects share ≥ 1 sentence; 1,029 pairs are hyperlinked | 47 mapped pages share no sentence with any other page subject |

**The entity → page mapping** uses title_name + the alias table, with one new rule fixed before the figure, the **mantle rule**. A
codename that 7.8 refused to merge (several holders with pages) maps to the page whose title is the codename with no holder in brackets
(*Black Panther*, *Captain Marvel*, *Ghost Rider*, *Hawkeye*, *Iron Fist*, *Ms. Marvel*, *She-Hulk*, *Spider-Woman*, *Venom*). A holder
page maps through the holder's name (`Ghost_Rider_(Danny_Ketch)` → *Danny Ketch*, and nine more). With no mantle page, the codename maps
nowhere. Version pages (Ultimate Iron Man and Wolverine, the Mangaverse Spider-Man, the film Jean Grey, the android Human Torch, the
Heroes for Hire White Tiger) never take the main character's name. On the ten holder pages a bare first name now resolves to the holder
instead of the codename, which moves the 7.8 network from 8,401 to 8,411 edges. Three costs we accept. A holder page's sentences that
say the codename create an edge to the mantle page. *Gwen Stacy* as a holder name also catches Spider-Man's Gwen Stacy. And every
"Human Torch" lands on Johnny Storm's page, including the android's (which is how Human Torch – Toro becomes one of the heaviest unlinked
pairs).

The unmapped pages are not random. *Hercules* is GPE 134 times out of 211, *Shuri* GPE in all 115 of her spans, *Mockingbird* a
PRODUCT, *Cable* an ORG. Single-word titles are not in the 7.8 gazetteer, so they lose the majority vote. *Ms. Marvel* and *Citizen V*
are never returned as a span at all. They stay visible on the page as their own category, not as "pages with no co-mentions".

**The circularity trap.** Editors put a link where a name is mentioned, so "page A names B" is close to "A links to B" by construction.
Every co-mention pair is therefore split by where its sentences sit: on one of the two pages' **own** articles, or on a **third-party**
page (page C names both). Only the second is an honest test: a link between A and B can't have been placed on C.

| text network | pairs | … also hyperlinked | text precision | text recall |
|---|---|---|---|---|
| all sentences | 589 | 415 | **70%** | **40%** |
| own-page sentences only | 452 | 368 | 81% | 36% |
| **third-party pages only** | 263 | 157 | **60%** | **15%** |
| all, list sentences dropped | 520 | 386 | 74% | 38% |
| third-party, list sentences dropped | 203 | 134 | 66% | 13% |
| *mention baseline: A's page mentions B anywhere* | 947 | 729 | 77% | 71% |

*229 page subjects; 1,029 undirected hyperlink pairs among them (density 3.9%). The mention baseline needs no shared sentence; it is the
ceiling for "links sit on mentions".*

368 of the 415 agreeing pairs have at least one own-page sentence: most of the agreement is the link network read back. The
third-party row is the one that tests something.

## 3 · The figure: the more sentences, the more likely a link, far above chance

For every pair of page subjects with ≥ 1 shared sentence, x = the number of shared sentences (bins 1, 2, 3–5, 6–10, 11+) and y = the
share of pairs in that bin that are hyperlinked. The null is the same share after rewiring the undirected Week 1 graph **1,000 times
with every degree kept** (double-edge swaps, 10 per edge, seed 7). Spider-Man is co-mentioned with everyone and linked to everyone;
the rewiring keeps that, so only what goes beyond degree shows up as a gap.

| weight | pairs | hyperlinked | null mean | null middle 95% |
|---|---|---|---|---|
| **all sentences, lists kept** | | | | |
| 1 | 341 | **60%** | 17% | 14–20% |
| 2 | 93 | 73% | 20% | 13–27% |
| 3–5 | 84 | 87% | 23% | 15–31% |
| 6–10 | 34 | 94% | 28% | 15–41% |
| 11+ | 37 | 97% | 41% | 27–54% |
| **third-party pages only, lists kept** | | | | |
| 1 | 165 | **48%** | 19% | 14–24% |
| 2 | 42 | 64% | 26% | 14–38% |
| 3–5 | 37 | 86% | 32% | 19–46% |
| 6–10 | 13 | 100% | 49% | 23–69% |
| 11+ | 6 | 100% | 61% | 33–83% |

*Corpus: all 303 pages; en_core_web_sm 3.8.0, sentence window, resolved, ≥ 3 mentions; node set: the 229 mapped page subjects; Week 1
links undirected, all 303 pages; null: 1,000 degree-preserving rewirings (seed 7), empirical p ≈ 0.001 in every bin with more than 6
pairs. The page's version adds the list-sentence toggle and one dot per pair with its sentences.*

**The verdict.** Co-mention is a strong signal of a link, and it is not just degree. A single shared sentence puts a pair's chance of
being hyperlinked at 60%, against 17% after rewiring; the null rises with weight too (heavy pairs involve hubs), but the observed share
sits above the top of the null box in **19 of the 20 bins** across the four settings. The exception is 11+ sentences with third-party
pages only and lists dropped: 4 pairs, all linked, with a null box reaching 100%.

**The circularity guard.** Third-party sentences drop the agreement from 70% to 60%, and from 60% to 48% for a single sentence, but it
stays far from the null (19%). Own-page sentences alone give 81%: that part is the link network read back. The third-party part is
not, and it still says that two characters a third page's editors name together are usually linked by their own.

**Recall is the weak side.** Co-mention recovers 40% of the 1,029 links between page subjects, and third-party sentences only 15%. Even
the mention baseline stops at 71%.

**Edges in only one network.**

- **Text-only pairs** (co-mentioned, never linked): 174. 134 survive dropping list sentences. 68 come only from own-page sentences, 90
  only from third-party pages, 16 from both.
- **Link-only pairs** (linked, never in one sentence): 614. In 325 at least one page has a person mention of the other character (just
  never in a sentence with the subject's name); in 289 neither page has one.

## 4 · Robustness: does the verdict depend on how the network was built?

| construction | pages mapped | pairs | precision all / third-party | recall all / third-party | text-only | mapped pages with no edge |
|---|---|---|---|---|---|---|
| **spine**: sentence · resolved · ≥ 3 · lists kept | 229 | 589 | 70% / 60% | 40% / 15% | 174 | 47 |
| paragraph window | 229 | 941 | 62% / 47% | 57% / 22% | 359 | 29 |
| raw spaCy PERSON spans only | 159 | 165 | 76% / 70% | 24% / 11% | 39 | 56 |
| entities with ≥ 1 mention | 246 | 592 | 70% / 60% | 37% / 14% | 175 | 62 |
| list sentences dropped | 229 | 520 | 74% / 66% | 38% / 13% | 134 | 48 |

- **Window.** The paragraph window finds more of the links (40% → 57%) and pays in precision (70% → 62%; third-party 60% → 47%).
  Text-only pairs double. It is the same trade as in 7.8.
- **Instrument.** This is where the codename failure becomes a network fact. With raw PERSON spans only 159 pages map, and **85 page
  subjects that have co-mention edges in the spine have none at all**: Black Panther, Black Cat, Phoenix Force, She-Hulk, Scarlet
  Witch, Spider-Woman, Storm, Venom, Cyclops, Spider-Bitch, Man-Thing, Black Bolt, … (spaCy calls their names ORG, LOC or GPE almost
  every time). The resolution rules give them back. Raw precision looks better only because the survivors are the characters known by
  a real name. Under raw spans the hook pair itself, Black Panther – Storm, is not in the network.
- **Node threshold.** At ≥ 1 mention, 17 more pages map. They bring links, not sentences, so recall falls to 37% and precision stays
  at 70%.
- **List sentences.** Dropping them removes 40 text-only pairs and leaves the figure's shape unchanged.

**The instrument's error, where its output is used.** P = 0.92 / R = 0.64 per mention is not 0.64 per edge. An edge needs one
co-mention among many, so heavy edges survive missed mentions (part of why the share climbs with weight), while a codename that is
*never* tagged loses every edge, and missed mentions push light pairs from weight 1 to 0: from "text-only" to nothing, or from "both"
to "link-only".

## 5 · The text wins: where the code and the text disagreed

Before trusting any flag we read a sample drawn with seed 7: **40 text-only pairs** and **20 link-only pairs**. The text-only pairs
were read from a sheet that showed only the two names and their sentences, in shuffled order, with no link status, provenance, source
page, entity count or flag. The labels and a one-line reason for each are in `data/raw/week7_edge_labels.tsv`. They were written by
Claude, the AI assistant on this project, and the group did not check them blind.

**Text-only (40):** 18 a relationship the editors didn't link · 14 list or roster sentence · 3 mention without interaction · 2 comic
title · 2 NER or resolution error · 1 alias. The rate depends on provenance. Own-page-only pairs are relationships 9 times out of 14 and
pairs with both kinds of sentence 6 of 6, but third-party-only pairs only **3 of 20, where 13 are rosters and team line-ups**.

**Link-only (20):** 6 the subject is only "she", "he" or "the character" · 6 a name typed as a non-person and lost · 3 named in separate
places · 5 no support in the plain text at all (presumably an infobox, navbox or "See also" link, which the zip doesn't keep).

The automatic flags: list sentence (≥ 6 entities in at least half the pair's sentences), comic title (`#` + digit or "(vol." right after
a name), real person (a member of the 7.8 creators' community), alias (alias table, mantle and holder, or one name inside the other).
They agree with our reading on **23 of 40** text-only pairs and **11 of 20** link-only pairs. The disagreements, with the sentences:

- **Phil Urich – Ricochet**: *"Members of this group included Phil Urich, Turbo, Lightspeed, and Ricochet."* A roster, but the resolver
  counts only 2 entities in it, under the cutoff of 6, so the code calls it a relationship. Of the 14 pairs we read as lists, the code
  caught 8.
- **Human Torch – Storm**: *"… implanted in his body by Annihilus in an attempt to force Storm to help open the Negative Zone portal."*
  A Storm of the Fantastic Four, not Ororo Munroe. The 7.8 alias table merges *Ororo Munroe* into *Storm* and nothing tells this Storm
  apart. Last week's surname trap, now inside the entity resolver.
- **Blue Eagle – Hawkeye**: *"Black Widow and Hawkeye later kill Blue Eagle and take his wings."* The code says "real person": 16 page
  subjects (Blue Eagle, Blazing Skull, Man-Thing, Union Jack, …) sit in the 7.8 creators' community because their pages are mostly
  publication history. The community is a fact about the page, not about the sentence.
- **Black Panther – Storm** (linked, the hook's real relationship) carries *"Written by Christopher Priest, Black Panther #25-27 …
  reintroduces Storm"*, where Black Panther is a comic series. The majority rule rightly keeps the pair a relationship. The weight of
  28 still counts sentences about a comic.
- **Moon Knight – Spider-Man** (linked, weight 7): one sentence describes them teaming up; the rest are the fused-character list, an
  issue list, a story published in *Spectacular Spider-Man*, and Moon Knight's personalities imitating Spider-Man.
- **Black Rider – Two-Gun Kid** (link-only): *"… sharing the title with other Western characters like Kid Colt and the Black Rider."*
  Both names are there, typed ORG; the code guessed "separate".

**The rule this leaves us with:** an edge weight counts sentences, not relationships. Read the sentences behind an edge before you
believe it, and count the names in each one. Where the flags disagreed with the text, the text won, and we did not tune the flags until
they agreed.

## 6 · What we can and can't conclude

**We can conclude** that on the 229 Marvel pages whose subject spaCy and our rules can find, two characters named in the same sentence
are usually hyperlinked (70%), far more often than a degree-preserving rewiring gives, at every co-mention weight. Most of that is a page
naming a character it also links to. It survives the circularity guard, though: third-party sentences give 60% against a null of about
19%. The prose network is mostly the link network, partially redrawn. It recovers 40% of the links, and what it adds from third-party
pages is mostly rosters.

**We can't conclude** that an unlinked relationship is the editors' mistake (we read sentences, not their reasons), that our hand labels
are the truth (one reader, not blind-checked, 60 pairs), or that the instrument is validated (80 sentences, the same annotator whose
errors shaped the rules). **The main limitation: the node set is chosen by the instrument.** 74 of 303 pages never become a node, and they
are not a random sample. They are the characters whose codename spaCy reads as an organisation, a place or a product (Hercules,
Mockingbird, Solo, Silk). Every number here is about the characters the model can see. That is §7's "who is present in the data"
question, and here the model answers it.

### Grading an LLM

The course's §5 shows an AI-drafted report that claims *"1,847 distinct characters"*; our sentence network has 1,848 nodes. We gave
Claude a prompt with two facts (1,848 names; 174 unlinked co-mentioned page pairs) and got:

> Running named-entity recognition over the 303 Marvel Wikipedia pages, spaCy identified 1,848 distinct Marvel characters, and the
> network of who appears alongside whom shows clear community structure, from the Spider-Man family to the X-Men. Even more striking,
> the co-mention network reveals 174 relationships between characters that Wikipedia's editors never linked … With an off-the-shelf NER
> model achieving over 90% precision, text alone can rebuild, and improve on, the structure that editors maintain by hand.

- *"1,848 distinct Marvel characters"*: **a node count presented as a character count.** About 198 sit in a community of real people
  (Stan Lee, Jack Kirby, Chris Claremont), 752 are single words such as bare first names, and identity pairs (Venom / Eddie Brock) are
  two nodes for one person.
- *"reveals 174 relationships"*: **co-mention read as relationship.** We read 40: 18 are relationships, 14 rosters.
- *"that Wikipedia's editors never linked"*: **"not linked" read as "the editors missed it"**, with no provenance split (90 of the 174 are
  co-mentioned only on a third page) and no null.
- *"text alone can rebuild … the structure"*: **precision quoted, recall ignored.** The text finds 40% of the links (15% from third-party
  pages), and 74 pages never become a node.
- *"over 90% precision"*: **an optimistic, self-graded score presented as validation.** That is 80 sentences, one annotator, and rules
  tuned on the same sample. The model alone gets R = 0.49 and never tags Captain America or Venom as a person.

**With another week** we'd hand-label a fresh NER sample the rules were never tuned on, blind, with a second group member. Then we'd apply
7.8's sentiment-on-edges idea to the text-only pairs read as relationships only, to see whether the relationships editors leave unlinked
are disproportionately enemies.

**Bottom line.** Named together, mostly linked already. The prose rebuilds the link network where it is dense and the names are tagged,
and the rest of what it finds is lists.

---

*Built on the course's [§5 explorable (prose → entities → resolved names → network)](https://sunelehmann.com/socialgraphs2026-web/weeks/week7.html#entities)
and the Goodies box on [Fields et al.'s entity networks](https://sunelehmann.com/socialgraphs2026-web/weeks/week7.html#entity-networks).
Exercise: [7.13 on the course page](https://sunelehmann.com/socialgraphs2026-web/weeks/week7.html#go-nuts).*
