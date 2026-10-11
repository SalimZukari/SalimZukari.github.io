// Hub hero: the network canvas plus the week links laid over it.
//
// The week nodes are real DOM elements built from the weeks.js manifest —
// live weeks are <a href> links (Tab order = week order = left to right),
// coming weeks are inert, unfocusable spans. The canvas behind them is
// decoration (aria-hidden) drawn by hero_net.js's pure frame(t).
//
// Motion: one entrance, then an idle loop on requestAnimationFrame. The loop
// stops entirely while the hero is off screen or the tab is hidden. Under
// prefers-reduced-motion the page gets the site's existing
// body.reduced-motion class and the hero draws one still frame, no entrance.
import { WEEKS } from "./weeks.js";
import { createScene, frame, REST_T } from "./hero_net.js";

const LAYOUT_URL = "data/processed/hero_layout.json";

export async function initHubHero(root) {
  if (!root) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    document.body.classList.add("reduced-motion");
  }
  const still = () => document.body.classList.contains("reduced-motion");

  let layout;
  try {
    const res = await fetch(LAYOUT_URL);
    if (!res.ok) throw new Error(res.status);
    layout = await res.json();
  } catch (err) {
    console.warn("hub hero: layout unavailable, keeping the plain hero", err);
    return;
  }

  const weeks = [...WEEKS].sort((a, b) => a.n - b.n);
  const canvas = root.querySelector("canvas");
  const list = root.querySelector(".hero-net-weeks");
  const ctx = canvas.getContext("2d");

  const items = weeks.map((w, i) => {
    const li = document.createElement("li");
    const live = w.status === "live";
    const el = document.createElement(live ? "a" : "span");
    el.className = `hero-week ${live ? "is-live" : "is-coming"}`;
    const num = String(w.n).padStart(2, "0");
    if (live) {
      el.href = w.href;
      el.setAttribute("aria-label", `Week ${w.n}: ${w.title}`);
      el.innerHTML =
        `<span class="hero-week-num">WEEK ${num}</span>` +
        `<span class="hero-week-title"><span class="hero-week-course">Week ${w.n} · ${w.courseTitle}</span>${w.title}</span>`;
    } else {
      el.innerHTML =
        `<span class="hero-week-num">WEEK ${num} · SOON</span>` +
        `<span class="hero-week-title"><span class="hero-week-course">Week ${w.n} · ${w.courseTitle}</span>Coming soon</span>`;
    }
    li.appendChild(el);
    list.appendChild(li);
    if (live) {
      const on = () => setActive(i);
      const off = () => { if (active === i) setActive(-1); };
      el.addEventListener("pointerenter", on);
      el.addEventListener("pointerleave", off);
      el.addEventListener("focus", on);
      el.addEventListener("blur", off);
    }
    return el;
  });

  let scene = null;
  let active = -1;
  let raf = 0;
  let clock0 = null;   // performance.now() at t = 0
  let pausedAt = 0;    // t when the loop last stopped
  let onScreen = true;

  function setActive(i) {
    active = i;
    if (!raf) draw(currentT());
  }

  function currentT() {
    if (still()) return REST_T;
    return clock0 === null ? pausedAt : (performance.now() - clock0) / 1000;
  }

  function draw(t) {
    if (scene) frame(ctx, scene, t, active);
  }

  function resize() {
    const W = root.clientWidth, H = root.clientHeight;
    if (!W || !H) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    scene = createScene(layout, weeks, W, H, dpr);
    if (!scene) {
      console.warn("hub hero: hero_layout.json has fewer week slots than weeks.js — re-run npm run layout:hero");
      root.classList.remove("is-ready");
      return;
    }
    scene.anchors.forEach((a, i) => {
      const el = items[i];
      el.style.left = `${a.x}px`;
      el.style.top = `${a.y}px`;
      el.classList.toggle("label-up", a.label === "up");
      el.classList.toggle("label-down", a.label !== "up");
      // keep the title card inside the hero: shift it sideways if needed
      const card = el.querySelector(".hero-week-title");
      const half = card.offsetWidth / 2;
      const shift = Math.min(0, W - 4 - (a.x + half)) + Math.max(0, 4 - (a.x - half));
      card.style.setProperty("--shift", `${shift}px`);
    });
    draw(currentT());
  }

  function tick(now) {
    if (clock0 === null) clock0 = now - pausedAt * 1000;
    draw((now - clock0) / 1000);
    raf = requestAnimationFrame(tick);
  }

  function updateRunning() {
    const shouldRun = !still() && onScreen && !document.hidden && scene;
    if (shouldRun && !raf) {
      raf = requestAnimationFrame(tick);
    } else if (!shouldRun && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
      if (clock0 !== null) pausedAt = (performance.now() - clock0) / 1000;
      clock0 = null;
    }
  }

  root.classList.add("is-ready");
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  resize();

  new ResizeObserver(() => resize()).observe(root);
  new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    updateRunning();
  }).observe(root);
  document.addEventListener("visibilitychange", updateRunning);
  updateRunning();
}
