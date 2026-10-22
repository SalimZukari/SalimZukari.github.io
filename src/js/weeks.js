// Single manifest of weeks — the only place a week is registered.
// Adding a new week later means adding one entry here and one HTML file
// in weeks/; the hub grid and the shared week-page chrome both render from
// this list, nothing else needs to change.
//
// href/course are root-relative (as used by index.html); weeknav.js
// converts href to a same-directory link when rendering chrome inside
// weeks/*.html.

export const WEEKS = [
  {
    n: 1,
    courseTitle: "Networks",
    title: "Marvel Network Explorer",
    teaser: "303 characters, one force-directed graph — degree, density, islands, and articulation points, all computed live from the raw dataset.",
    status: "live",
    href: "weeks/week1.html",
    course: "https://sunelehmann.com/socialgraphs2026-web/weeks/week1.html",
  },
  {
    n: 2,
    courseTitle: "Models & null models",
    title: "The Friendship Paradox",
    teaser: "Your Marvel friends really are more popular than you — and a 500-shuffle null model shows it's basically all Spider-Man's fault.",
    status: "live",
    href: "weeks/week2.html",
    course: "https://sunelehmann.com/socialgraphs2026-web/weeks/week2.html",
  },
  {
    n: 3,
    courseTitle: "Who matters, and why",
    title: "Who Holds the Marvel Universe Together?",
    teaser: "Real brokers vs. raw popularity against a degree-preserving null, a network-breaking experiment, and six degrees to Spider-Man.",
    status: "live",
    href: "weeks/week3.html",
    course: "https://sunelehmann.com/socialgraphs2026-web/weeks/week3.html",
  },
  {
    n: 4,
    courseTitle: "Communities & backbones",
    title: "Solid Cores, Moving Borders",
    teaser: "Where are the borders of philosophy? Ten Louvain seeds, Infomap, overlapping communities and a disparity backbone agree on the cores and argue about the borders.",
    status: "live",
    href: "weeks/week4.html",
    course: "https://sunelehmann.com/socialgraphs2026-web/weeks/week4.html",
  },
  {
    n: 5,
    courseTitle: "The language half · NLP I",
    title: "Fame Buys Length, Not New Words",
    teaser: "Does fame buy you words? The most-linked Marvel characters get longer Wikipedia pages, but read them first and Heaps' curve looks like any random order. The new words come from the pages nobody links to.",
    status: "live",
    href: "weeks/week5.html",
    course: "https://sunelehmann.com/socialgraphs2026-web/weeks/week5.html",
  },
  {
    n: 6,
    courseTitle: "NLP II",
    title: "Strangers in the Graph Are Mostly Namesakes",
    teaser: "When two Marvel pages read alike but the link network keeps them apart, is it a shared story or a shared name? Mostly a name: Frost and Frost, Kane and Kane. Mask the names, though, and linked pages still read far more alike than chance.",
    status: "live",
    href: "weeks/week6.html",
    course: "https://sunelehmann.com/socialgraphs2026-web/weeks/week6.html",
  },
  {
    n: 7,
    courseTitle: "NLP III",
    title: "Named Together, Mostly Linked Already",
    teaser: "Can the prose rebuild the Marvel link network? Mostly it redraws it: two characters named in one sentence are usually hyperlinked, far beyond a degree-preserving null, even when the sentence sits on a third page. But it finds only 40% of the links, and the unlinked pairs it adds from third-party pages are mostly rosters.",
    status: "live",
    href: "weeks/week7.html",
    course: "https://sunelehmann.com/socialgraphs2026-web/weeks/week7.html",
  },
  {
    n: 8,
    courseTitle: "Networks × language",
    status: "coming",
  },
];

export function liveWeeks() {
  return WEEKS.filter((w) => w.status === "live").sort((a, b) => a.n - b.n);
}

export function weekByN(n) {
  return WEEKS.find((w) => w.n === n) || null;
}
