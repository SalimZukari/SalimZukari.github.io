# Strangers in the graph are mostly namesakes: names or meaning?

*Week 6 · NLP II · exercise 6.11, "Go nuts with your LLM" (openers 1 and 6, asked as one question).*
Interactive version: [weeks/week6.html](../week6.html) · exploration and validation: [week6_gonuts.ipynb](week6_gonuts.ipynb) ·
pipeline: `scripts/week6_analyze.py` → `data/processed/week6.json`.

TF-IDF is supposed to reward rare words that two pages share. A surname is about as rare and as shared as a word gets. So when two
Marvel pages read alike but the link network keeps them apart, which is it usually: a shared story nobody linked, or a shared name?

**Corpus:** all 303 pages of `marvel_pages.zip`. **Tokenizer:** lowercase, then `[a-z]+(?:'[a-z]+)?` (digits dropped, single letters
kept, one internal apostrophe kept, no stemming, no stopword list): **727,440 tokens, 26,952 types**. This is *not* Week 5's count
(spaCy, 744,495 tokens); the two are never mixed. **TF-IDF:** the course page's: tf = count/|d|, idf = ln(N/df), no smoothing, no +1,
no sublinear tf, no row norm (scikit-learn's defaults would change the cosines; our matrix equals scikit-learn's with
`smooth_idf=False, norm=None`, `idf_ − 1` and a division by |d|). **Graph:** the undirected Week 1 network (a link either way counts),
303 pages and 1,434 edges; giant component 277 pages and 1,421 edges; 26 pages outside it, 17 with no links.

Every number below comes from `week6.json`, and every number we had already worked out in `week6/week6_exercises.ipynb` reproduces
exactly (the page's sanity table lists them side by side).

6.11's checklist: **question** §1 · **representation** TF-IDF + cosine, §2 · **one figure** §3 · **surprise** §5 · **text check** §5 ·
**limitation** §6.

---

## 1 · The hook: Storm's closest page is the Human Torch

Of the 302 other pages, the Human Torch's TF-IDF vector is the closest to Storm's: cosine **0.297**. The pages are not linked (two steps
apart, through Doctor Strange or Spider-Man). A cosine between unit vectors is a sum with one term per shared word, and here one word,
*storm*, supplies 0.234 of it (79%): "The Human Torch (Jonathan Lowell Spencer "Johnny" Storm) is a superhero…". Mask the names and the
Human Torch drops to rank 26 among Storm's neighbours; her closest page becomes Jean Grey, linked to hers.

So, for the whole corpus: **how much of "textual similarity" between pages the network keeps apart is really namesake similarity?**

## 2 · Two distances on the same pairs

For all 45,753 pairs: the TF-IDF cosine with its per-word contributions, and the shortest-path distance on the undirected graph
(1,434 pairs linked, 7,491 unreachable, which stay a category of their own).

**Rules, fixed before the figure was drawn** (constants at the top of the pipeline):

- *close* = a page's top-1 TF-IDF neighbour, names in → **237 unique pairs** (169 of them linked);
- *far* = distance ≥ 3 or unreachable (1 is a link, 2 a shared neighbour; from 3 on neither page's links lead to the other) →
  **41 close-but-far pairs** (21 at distance 3, 2 at distance 4, 18 unreachable);
- *name-driven* = names supply ≥ 30% of the cosine; *survives masking* = still in the top 3 of either page with names masked;
- hand labels: all 41 pairs, read in an order shuffled with seed 6.

A second "close" rule is reported alongside: the top 1% of all pairs (cosine ≥ 0.109) gives 458 pairs, 44 of them far, 18 shared with
our 41, and 36 of the 44 name-driven under the title-token definition.

## 3 · The figure: take the names away and watch who falls

![Close pairs against network distance, before and after masking names, and the permutation null](figures/fig1_names_or_meaning.png)

*Upper: the 237 top-1 TF-IDF pairs (names in) by distance on the undirected Week 1 graph, all 303 pages; colour = share of the cosine
from title tokens (definition (a)); arrows = the far pairs' cosines with title tokens masked. Lower: all 45,753 pairs, mean cosine at
each distance ÷ the overall mean, names in and masked (a) and (b); bands = middle 95% of 1,000 node-label shuffles (seed 42). Masked
cosines sit on a different scale (mean 0.028 instead of 0.015), which is why the lower panel divides each by its own null mean.*

**Most close-but-far pairs are carried by names.** Under definition (a), title tokens supply ≥ 30% of the cosine for 28 of the 41
(and for 171 of the 196 close-and-near pairs: linked pages share names too). Mask the title tokens and **23 collapse**; 18 of those
are pairs we read as namesakes: Emma Frost ↔ Jack Frost (0.443 → 0.056), Garrison Kane ↔ Solomon Kane (0.322 → 0.009), Blue Diamond ↔
Blue Marvel (0.238 → 0.031), Breeze Barton ↔ Hawkeye (0.205 → 0.007).

**18 survive.** 8 are shared stories nobody linked, mostly team-mates: Happy Sam Sawyer ↔ Junior Juniper (Howling Commandos), Blue Eagle
↔ Moonglow (Squadron Supreme), Brian Braddock ↔ Captain Midlands (MI-13), Blue Bullet ↔ Brain Drain (Invaders villains), Firelord ↔
Nova (Nova Corps), Peggy Carter ↔ William Burnside (Captain America's cast), Force ↔ Iron Man (Ultimate), Brian Braddock ↔ Miracleman
(Alan Moore, British publishing). But 7 survivors are namesakes whose name isn't a title word (*hiro*, *ivan*, *techno*, *gabriel*,
*luis*…), so surviving the mask is not the same as sharing a story.

**Do any rise?** Masking lifts every cosine, so we count a rise only relative to each variant's own mean: 6 pairs rise. The clearest is
Happy Sam Sawyer ↔ Junior Juniper, 0.103 → 0.418. Four of the six are namesakes, whose remaining non-title name now weighs more. Only 4
pairs survive under all three name definitions.

**The null.** Linked pages read alike: their mean cosine is **5.71×** the overall mean, against a null band of 0.87–1.17× (p ≈ 0.002,
the floor for 1,000 shuffles). Distance 2 is 1.30×; distance 3 and beyond, including unreachable pairs, sit *below* the null. With
title tokens masked the linked pairs fall to **3.56×** (46% of the excess removed); with the broad capitalisation filter to 2.22× (74%
removed, but that filter also deletes *man*, *spider* and *earth*). Distance 2 doesn't move (1.30× → 1.35×). So part of "the text
agrees with the graph" is names, linked characters mention each other by name, but the agreement survives every mask.

## 4 · Robustness

**Three definitions of a name**, on the same 41 pairs:

| A name is… | words | tokens masked | name-driven | survive / collapse | stories that survive | namesakes that collapse | rule = our reading |
|---|---:|---:|---:|---:|---:|---:|---:|
| (a) title tokens | 425 | 26% | 28 | 18 / 23 | 8 of 13 | 18 of 25 | 26 of 41 |
| (b) 6.5 capitalisation filter | 9,026 | 22% | 40 | 6 / 35 | 4 of 13 | 23 of 25 | 24 of 41 |
| (c) titles + lead-sentence names | 752 | 28% | 34 | 15 / 26 | 7 of 13 | 19 of 25 | 24 of 41 |

15 of the 41 pairs change fate between definitions. Titles miss names that aren't titles and include team names and ordinary title
words (*morituri*, *white*, *red*, *knight*, even *she* from She-Hulk). The capitalisation filter catches 24 of 25 namesakes but calls all
13 story pairs name-driven (team names are capitalised) and leaks on split names (*Shi'ar* → *shi* masked, *ar* kept). No definition
separates namesakes from shared stories, because a team name is a name.

**Other representations**, same selection rule, names in:

| Representation | top-1 pairs | close but far | shared with TF-IDF's 41 | linked pairs vs null |
|---|---:|---:|---:|---:|
| TF-IDF (the post) | 237 | 41 | 41 | 5.71× |
| counts, stopwords removed (Week 5) | 254 | 54 | 15 | 2.02× |
| PPMI-averaged page vectors (±2, words ≥ 20 uses) | 252 | 60 | 8 | 1.07× |
| Word2Vec-averaged page vectors (skip-gram, seed 0) | 249 | 90 | 3 | 1.02× |

Each fails in its own way: counts' far pairs are most often carried by *marvel* (Blue Marvel ↔ Ms. Marvel, 84%); averaged PPMI and
Word2Vec vectors make every page look like every other (Word2Vec's top-1 cosines are ≥ 0.99) and barely see the graph.
**Pronouns:** *she* (idf 0.46) and *her* (0.38) supply at most 24% of any far pair's cosine (Spider-Woman ↔ Yo-Yo Rodriguez, the one pair
we read as "pronoun"), 55% at most among the near pairs (Shamrock ↔ She-Hulk), and carry no survivor.

## 5 · The text wins: where the code and the text disagreed

We read all 41 pairs from a sheet with each page's lead sentence and the first sentence containing each of the pair's three top words,
with no cosines or shares, and labelled them: **25 namesake, 13 shared story, 1 same mantle, 1 template, 1 pronoun**
(`data/raw/week6_hand_labels.tsv`, with a reason each). Caveat: the labeller had seen a prototype table with name shares for some pairs
beforehand, so the labels are not blind.

The rule (a) agrees with "namesake or not" on 26 of 41. The disagreements run both ways:

- **Code says name, text says story — Backhand ↔ Blackthorn** (distance 3, cosine 0.354, 86% from *morituri*). Both pages:
  "The character is usually depicted as a member of the Strikeforce: Morituri." *Morituri* is a title token (Scatterbrain (Morituri)),
  so masking it collapses the pair to 0.154. They are team-mates.
- **Code says not a name, text says namesake — Tarantula ↔ Thunderbolt** (distance 3, cosine 0.078, 0% from title tokens, 96% from
  *luis*). "…successors (such as Luis Alvarez and Jacinda Rodriquez)" against "The Luis Barrett version of Thunderbolt…": two different
  Luises. The pair survives the mask.
- **A real relationship carried by a first name — Jessica Jones ↔ Spider-Woman (Jessica Drew)**: linked, cosine 0.640 (#8 of all
  pairs), 82% from *jessica*. Jones was written as a reinvention of Drew, so the story is real, but the cosine mostly measures the name.
- **What we got wrong last week — Scaredycat ↔ Scatterbrain**: removing their 7 shared template sentences moved the cosine 0.576 →
  0.584, up. The carrier is the team name *morituri*: the kind of word a name mask deletes, and the kind that means "same story".

**The rule this leaves us with:** a cosine is a sum of per-word contributions, and you have to read the top few words before you
believe it. The name-share rule is good enough to sort a list, not to label one.

## 6 · What we can and can't conclude

**Can:** under this TF-IDF and tokenizer, pages that are each other's closest text but sit 3+ steps apart (or in different
components) are mostly namesakes (25 of 41 by reading, 28 of 41 by the title rule). A handful are real shared stories nobody linked,
nearly all team-mates. Across all pairs, linked pages read 5.71× more alike than a random placement of texts, about half of that excess
from names (3.56× with title tokens masked).

**Can't:** that any survivor "should" be linked (we read the pages, not the editors' reasons); that the labels are blind or one
reader's labels are the truth; that the result holds for other "close" rules or tokenizers. **Main limitation:** "name" has no clean
definition. Team names, codenames and surnames are all names, and the first is evidence of a shared story; our three masks disagree on
15 of 41 pairs.

### Grading an LLM

Prompt: *"Write a short, confident paragraph for a blog post about what TF-IDF similarity reveals about Storm and the Human Torch. Use
these facts: their TF-IDF cosine and that it is Storm's highest, and that the two pages are not linked."* The paragraph (on the page)
claims their stories are "closely related, both elemental heroes", and that the missing link is something "editors have overlooked".
What's wrong: a high cosine presented as similar meaning (the "On Test 2" flaw) with no look at which words carry it (*storm*, 79%, a
surname); a story invented to fit the number (*weather* and *fire* aren't among the contributors); "not linked" read as "missed"
without reading either page; one representation presented as *the* answer (counts give X-Men pages, the link network 27 neighbours).

**With another week:** test the name rule on held-out pages, labelled blind; and a dialectogram-style comparison (Goodies) of how two
communities use the same capitalised words, to tell team names (story words) from surnames.

**Bottom line.** Twins on paper, strangers in the graph: usually because they share a name. Read the top words first.

---

*A toy, not a finding:* the page ends with a "why are these two pages close?" widget (each page's 8 closest pages, their top words as a
stacked bar, a mask-names switch). It demonstrates per-word contributions and is not evidence for anything above.
