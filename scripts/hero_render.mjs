// Dev-time renders and checks for the hub hero (never shipped; needs the
// playwright devDependency). Everything is drawn by the same pure
// frame(t) from src/js/hero_net.js that the live page runs.
//
// Usage: node scripts/hero_render.mjs [--out DIR] [sheets] [checks] [perf] [poster] [page]
//   (no task names = all of them; DIR defaults to hero-renders/, git-ignored)
//   sheets  contact sheets: 24 evenly spaced idle frames (wide, 800px mid,
//           tall), 12 entrance frames, the resting state every 2s, with the
//           DOM labels drawn in; every node's idle path; the idle loop as a
//           GIF (if ffmpeg is installed)
//   checks  loop seam, entrance->idle join, frame-to-frame popping,
//           nodes off canvas, nodes under labels, determinism, per variant
//           at its largest and smallest stage; plus a geometry sweep over
//           every stage size the CSS can produce (320-1400px viewports)
//   perf    frame() script cost at 1x / 4x / 6x CPU throttle; real frame
//           cadence of index.html in a headed window (opens briefly);
//           whether the loop really stops off screen / in a hidden tab
//   poster  the resting frame as a PNG
//   page    screenshots of the real index.html: entrance, rest, hover, focus,
//           unpublished hover, 390px, 800px and 1000px windows, reduced
//           motion, JavaScript off
// Chromium: the one Playwright installs (npx playwright install chromium), or
// set HERO_CHROME to a chrome executable.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join, extname, resolve } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const OUT = resolve(ROOT, outIdx >= 0 ? args.splice(outIdx, 2)[1] : "hero-renders");
const TASKS = args.length ? new Set(args) : new Set(["sheets", "checks", "perf", "poster", "page"]);
mkdirSync(OUT, { recursive: true });

// Stage sizes (CSS px) checked pixel by pixel: each layout variant at the
// largest and smallest stage it is used at, plus the 800px window.
const SIZES = {
  wide: [1140, 440], wide_min: [920, 355],
  mid_max: [919, 355], mid_800: [743, 340], mid_min: [640, 340],
  tall: [350, 560],
};
// Every stage .hero-net can have (styles.css), for the geometry sweep: the
// container is the viewport minus 40px (and, in desktop-sized windows, a 17px
// scrollbar), at most
// 1140; the height is clamp(340px, (100vw - 40px) * 0.386, 440px), 560 under 700px.
const STAGES = [];
for (let vw = 320; vw <= 1400; vw += 10) for (const sb of vw < 500 ? [0] : [0, 17]) {
  const W = Math.min(1140, vw - 40 - sb);
  const H = vw <= 700 ? 560 : Math.round(Math.min(440, Math.max(340, (vw - 40) * 0.386)));
  STAGES.push([W, H]);
}

const HARNESS = `<!doctype html><html><head><meta charset="utf-8">
<style>body{margin:0;background:#0a0d16}</style></head><body>
<script type="module">
import * as H from "/src/js/hero_net.js";
import { WEEKS } from "/src/js/weeks.js";
const layout = await (await fetch("/data/processed/hero_layout.json")).json();
window.H = H;
window.weeks = [...WEEKS].sort((a, b) => a.n - b.n);
window.layout = layout;
window.mk = (W, Hh, dpr = 1) => {
  const c = document.createElement("canvas");
  c.width = W * dpr; c.height = Hh * dpr;
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { c, ctx, scene: H.createScene(layout, window.weeks, W, Hh, dpr) };
};
// Label boxes as the CSS draws them: Courier 0.72rem bold, 2px tracking,
// 2px from the 44px hit circle, above or below the node.
window.labelBoxes = (scene) => {
  const m = document.createElement("canvas").getContext("2d");
  m.font = "bold 11.52px 'Courier New'";
  return scene.anchors.map((a, i) => {
    const w = window.weeks[i];
    const text = "WEEK " + String(w.n).padStart(2, "0") + (a.live ? "" : " · SOON");
    const tw = m.measureText(text).width + 2 * text.length;
    const h = 13;
    const y0 = a.label === "up" ? a.y - 22 - 2 - h : a.y + 22 + 2;
    return { text, x0: a.x - tw / 2, x1: a.x + tw / 2, y0, y1: y0 + h };
  });
};
window.ready = true;
</script></body></html>`;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
function serve() {
  return new Promise((ok) => {
    const server = createServer((req, res) => {
      const path = decodeURIComponent(req.url.split("?")[0]);
      if (path === "/__hero_harness.html") {
        res.writeHead(200, { "content-type": "text/html" });
        return res.end(HARNESS);
      }
      const f = join(ROOT, path === "/" ? "index.html" : path);
      if (!f.startsWith(ROOT) || !existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": TYPES[extname(f)] || "application/octet-stream", "cache-control": "no-store" });
      res.end(readFileSync(f));
    }).listen(0, () => ok(server));
  });
}

async function launch(headless = true) {
  if (process.env.HERO_CHROME) return chromium.launch({ executablePath: process.env.HERO_CHROME, headless });
  try {
    return await chromium.launch({ headless });
  } catch (err) {
    // fall back to any Chromium a different Playwright version installed
    const base = join(process.env.LOCALAPPDATA || join(process.env.HOME || "", ".cache"), "ms-playwright");
    const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
    for (const d of dirs) {
      for (const exe of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"]) {
        const p = join(base, d, exe);
        if (existsSync(p)) return chromium.launch({ executablePath: p, headless });
      }
    }
    throw err;
  }
}

const savePng = (name, dataUrl) => {
  const p = join(OUT, name);
  writeFileSync(p, Buffer.from(dataUrl.split(",")[1], "base64"));
  return p;
};

const server = await serve();
const BASE = `http://localhost:${server.address().port}`;
const browser = await launch();
const report = {};

async function harness(viewport = { width: 1400, height: 900 }) {
  const page = await browser.newPage({ viewport });
  await page.goto(`${BASE}/__hero_harness.html`);
  await page.waitForFunction(() => window.ready === true);
  return page;
}

// ---------------------------------------------------------------- sheets
if (TASKS.has("sheets")) {
  const page = await harness();
  const sheet = (kind, times, cols, scale) =>
    page.evaluate(({ kind, W, Hh, times, cols, scale }) => {
      const { c, ctx, scene } = window.mk(W, Hh, 1);
      const boxes = window.labelBoxes(scene);
      const cw = W * scale, ch = Hh * scale, capH = 18;
      const rows = Math.ceil(times.length / cols);
      const S = document.createElement("canvas");
      S.width = cols * cw + (cols + 1) * 6;
      S.height = rows * (ch + capH) + (rows + 1) * 6;
      const g = S.getContext("2d");
      g.fillStyle = "#05070d"; g.fillRect(0, 0, S.width, S.height);
      times.forEach((t, k) => {
        window.H.frame(ctx, scene, t, -1);
        // label text where the DOM puts it, so collisions are visible
        ctx.save();
        ctx.font = "bold 11.52px 'Courier New'";
        ctx.textBaseline = "top";
        boxes.forEach((b, i) => {
          ctx.fillStyle = scene.anchors[i].live ? "rgba(55,230,255,0.95)" : "rgba(107,117,144,0.95)";
          let x = b.x0;
          for (const ch of b.text) { ctx.fillText(ch, x, b.y0); x += ctx.measureText(ch).width + 2; }
        });
        ctx.restore();
        const x = 6 + (k % cols) * (cw + 6), y = 6 + Math.floor(k / cols) * (ch + capH + 6);
        g.fillStyle = "#0a0d16"; g.fillRect(x, y, cw, ch);
        g.drawImage(c, x, y, cw, ch);
        g.fillStyle = "#a7b0c8"; g.font = "12px 'Courier New'";
        g.fillText(`t=${t.toFixed(2)}s`, x + 4, y + ch + 13);
      });
      return S.toDataURL("image/png");
    }, { kind, W: SIZES[kind][0], Hh: SIZES[kind][1], times, cols, scale });

  const { ENTRANCE, LOOP } = await page.evaluate(() => ({ ENTRANCE: window.H.ENTRANCE, LOOP: window.H.LOOP }));
  const idle = Array.from({ length: 24 }, (_, k) => ENTRANCE + (k * LOOP) / 24);
  const entrance = Array.from({ length: 12 }, (_, k) => (k * ENTRANCE) / 11);
  const every2s = Array.from({ length: LOOP / 2 + 1 }, (_, k) => ENTRANCE + 2 * k);
  report.sheets = [
    savePng("contact_idle_wide.png", await sheet("wide", idle, 4, 0.5)),
    savePng("contact_idle_mid_800.png", await sheet("mid_800", idle, 4, 0.6)),
    savePng("contact_idle_tall.png", await sheet("tall", idle, 8, 0.6)),
    savePng("contact_entrance_wide.png", await sheet("wide", entrance, 3, 0.5)),
    savePng("contact_rest_every2s_wide.png", await sheet("wide", every2s, 1, 1)),
  ];

  // Where every node goes over one idle loop: its path drawn over the
  // resting frame, at 2x, so the size of the wander is measurable by eye.
  report.sheets.push(savePng("idle_paths_wide.png", await page.evaluate(({ W, Hh }) => {
    const Z = 2;
    const { ENTRANCE: E, LOOP: L, frame, positions } = window.H;
    const { c: base, ctx: bx, scene: s1 } = window.mk(W, Hh, Z);
    frame(bx, s1, E, -1);
    const c2 = document.createElement("canvas"); c2.width = W * Z; c2.height = Hh * Z;
    const g = c2.getContext("2d");
    g.fillStyle = "#0a0d16"; g.fillRect(0, 0, c2.width, c2.height);
    g.globalAlpha = 0.45; g.drawImage(base, 0, 0); g.globalAlpha = 1;
    const paths = s1.nodes.map(() => []);
    for (let t = E; t <= E + L + 1e-9; t += 1 / 30) positions(s1, t).forEach((p, i) => paths[i].push(p));
    g.strokeStyle = "rgba(255,213,74,0.9)"; g.lineWidth = 1.2;
    let maxDisp = 0, sum = 0;
    paths.forEach((pts, i) => {
      g.beginPath();
      pts.forEach(([x, y], k) => {
        k ? g.lineTo(x * Z, y * Z) : g.moveTo(x * Z, y * Z);
        const d = Math.hypot(x - s1.nodes[i].x, y - s1.nodes[i].y);
        if (d > maxDisp) maxDisp = d;
      });
      g.stroke();
      sum += Math.max(...pts.map(([x, y]) => Math.hypot(x - s1.nodes[i].x, y - s1.nodes[i].y)));
    });
    g.fillStyle = "#e8ecf5"; g.font = "22px 'Courier New'";
    g.fillText(`node paths over one ${L}s loop, ${Z}x; max excursion ${maxDisp.toFixed(1)}px, mean ${(sum / paths.length).toFixed(1)}px`, 16, 30);
    return c2.toDataURL("image/png");
  }, { W: SIZES.wide[0], Hh: SIZES.wide[1] })));

  // The idle loop as a GIF (dev-only ffmpeg; skipped if it isn't installed).
  const ff = spawnSync("ffmpeg", ["-version"]);
  if (!ff.error && ff.status === 0) {
    const dir = join(OUT, "_gif_frames");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const FPS = 15, SCALE = 0.75;
    for (let k = 0; k < LOOP * FPS; k++) {
      const url = await page.evaluate(({ W, Hh, t, SCALE }) => {
        window.__gif = window.__gif || window.mk(Math.round(W), Math.round(Hh), SCALE);
        const { c, ctx, scene } = window.__gif;
        window.H.frame(ctx, scene, t, -1);
        const o = document.createElement("canvas"); o.width = c.width; o.height = c.height;
        const g = o.getContext("2d"); g.fillStyle = "#0a0d16"; g.fillRect(0, 0, o.width, o.height); g.drawImage(c, 0, 0);
        return o.toDataURL("image/png");
      }, { W: SIZES.wide[0], Hh: SIZES.wide[1], t: ENTRANCE + k / FPS, SCALE });
      writeFileSync(join(dir, `f${String(k).padStart(4, "0")}.png`), Buffer.from(url.split(",")[1], "base64"));
    }
    const gif = join(OUT, "idle_loop_wide.gif");
    const r = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "f%04d.png"),
      "-filter_complex", "[0]split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", "-loop", "0", gif]);
    rmSync(dir, { recursive: true, force: true });
    if (r.status === 0) report.sheets.push(gif);
    else report.gifError = String(r.stderr);
  }
  await page.close();
}

// ---------------------------------------------------------------- checks
if (TASKS.has("checks")) {
  const page = await harness();
  report.checks = await page.evaluate((SIZES) => {
    const out = {};
    for (const [name, [W, Hh]] of Object.entries(SIZES)) {
      const { c, ctx, scene } = window.mk(W, Hh, 1);
      const { ENTRANCE: E, LOOP: L, frame, positions } = window.H;
      // compare what a viewer sees: the frame over the opaque page background
      // (raw getImageData is un-premultiplied, so a pixel going from alpha 0
      // to 1/255 would count as a full-colour jump)
      const flat = document.createElement("canvas");
      flat.width = c.width; flat.height = c.height;
      const fx = flat.getContext("2d");
      const grab = (t) => {
        frame(ctx, scene, t, -1);
        fx.fillStyle = "#0a0d16"; fx.fillRect(0, 0, flat.width, flat.height);
        fx.drawImage(c, 0, 0);
        return fx.getImageData(0, 0, flat.width, flat.height).data;
      };
      const diff = (a, b) => {
        let sum = 0, max = 0;
        for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); sum += d; if (d > max) max = d; }
        return { mean: sum / a.length, max };
      };
      const r = {};
      r.seam_frameE_vs_frameEplusL = diff(grab(E), grab(E + L));
      r.determinism_same_t_twice = diff(grab(E + 3.7), grab(E + 3.7));
      // frame-to-frame change at 60fps across entrance + one full loop
      const dt = 1 / 60;
      const steps = [];
      let prev = grab(0);
      for (let t = dt; t <= E + L + 1e-9; t += dt) {
        const cur = grab(t);
        steps.push({ t: +t.toFixed(3), mean: diff(prev, cur).mean });
        prev = cur;
      }
      const idleSteps = steps.filter((s) => s.t > E + dt);
      const med = (a) => { const s = a.map((x) => x.mean).sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
      const worst = (a) => a.reduce((m, s) => (s.mean > m.mean ? s : m), { mean: -1 });
      // a pop: a visible step (mean > 1/255) over 3x the steps around it
      const pops = [];
      for (let k = 3; k < steps.length - 3; k++) {
        const around = Math.max(steps[k - 3].mean, steps[k - 2].mean, steps[k + 2].mean, steps[k + 3].mean);
        if (steps[k].mean > 1 && steps[k].mean > 3 * around) pops.push({ t: steps[k].t, mean: +steps[k].mean.toFixed(3), around: +around.toFixed(3) });
      }
      r.popping = {
        pops,
        idleMedianStep: +med(idleSteps).toFixed(4),
        idleWorstStep: worst(idleSteps),
        entranceWorstStep: worst(steps.filter((s) => s.t <= E)),
        joinStep_EminusDt_to_E: steps.find((s) => Math.abs(s.t - E) < dt / 2),
        loopWrapStep: diff(grab(E + L - dt), grab(E)).mean,
      };
      // nodes leaving the canvas, and nodes under a label at rest
      const boxes = window.labelBoxes(scene);
      let off = 0, offWorst = null, underLabel = 0;
      const under = new Map();
      for (let t = 0; t <= E + L; t += 1 / 30) {
        const P = positions(scene, t);
        P.forEach(([x, y], i) => {
          const rr = scene.nodes[i].r;
          if (x - rr < 0 || y - rr < 0 || x + rr > W || y + rr > Hh) { off++; offWorst = offWorst || { t: +t.toFixed(2), i, x, y }; }
          if (t >= E) {
            boxes.forEach((b, k) => {
              if (x + rr > b.x0 && x - rr < b.x1 && y + rr > b.y0 && y - rr < b.y1) {
                underLabel++;
                under.set(`${b.text}`, (under.get(`${b.text}`) || 0) + 1);
              }
            });
          }
        });
      }
      r.offCanvas = { nodeFrames: off, first: offWorst };
      r.nodesUnderLabelsDuringIdle = { nodeFrames: underLabel, byLabel: Object.fromEntries(under) };
      r.labelsInsideCanvas = boxes.every((b) => b.x0 >= 0 && b.x1 <= W && b.y0 >= 0 && b.y1 <= Hh);
      let overlap = 0;
      for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
        const A = boxes[a], B = boxes[b];
        if (A.x0 < B.x1 && B.x0 < A.x1 && A.y0 < B.y1 && B.y0 < A.y1) overlap++;
      }
      r.labelLabelOverlaps = overlap;
      r.nodeCount = { ambient: scene.nodes.length, weeks: scene.anchors.length, restingEdges: scene.edges.filter((e) => e.rest).length, allEdges: scene.edges.length };
      out[name] = { size: [W, Hh], variant: scene.kind, ...r };
    }
    return out;
  }, SIZES);

  // Geometry at every stage the CSS can produce (no pixels): label overlaps,
  // labels outside the stage, nodes under labels or off the stage at any
  // moment of the entrance or the idle loop (sampled at 20 fps).
  report.checks.sweep = await page.evaluate((STAGES) => {
    const { ENTRANCE: E, LOOP: L, positions } = window.H;
    const fails = [];
    const byVariant = {};
    for (const [W, Hh] of STAGES) {
      const { scene } = window.mk(W, Hh, 1);
      byVariant[scene.kind] = byVariant[scene.kind] || [W, W];
      byVariant[scene.kind] = [Math.min(byVariant[scene.kind][0], W), Math.max(byVariant[scene.kind][1], W)];
      const boxes = window.labelBoxes(scene);
      const bad = { under: 0, off: 0, overlap: 0, labelOut: 0 };
      for (let a = 0; a < boxes.length; a++) {
        const A = boxes[a];
        if (A.x0 < 0 || A.x1 > W || A.y0 < 0 || A.y1 > Hh) bad.labelOut++;
        for (let b = a + 1; b < boxes.length; b++) {
          const B = boxes[b];
          if (A.x0 < B.x1 && B.x0 < A.x1 && A.y0 < B.y1 && B.y0 < A.y1) bad.overlap++;
        }
      }
      for (let t = 0; t <= E + L; t += 1 / 20) {
        positions(scene, t).forEach(([x, y], i) => {
          const rr = scene.nodes[i].r;
          if (x - rr < 0 || y - rr < 0 || x + rr > W || y + rr > Hh) bad.off++;
          if (t >= E) for (const b of boxes) if (x + rr > b.x0 && x - rr < b.x1 && y + rr > b.y0 && y - rr < b.y1) bad.under++;
        });
      }
      if (bad.under || bad.off || bad.overlap || bad.labelOut) fails.push({ W, Hh, variant: scene.kind, ...bad });
    }
    return { stages: STAGES.length, widthRangeByVariant: byVariant, fails };
  }, STAGES);
  await page.close();
}

// ---------------------------------------------------------------- perf
// Two numbers: the script cost of frame() (no forced GPU readback, which
// would measure the readback, not the frame), and the real frame cadence of
// index.html in a headed browser on this machine's display — blank page vs
// entrance vs idle, at several device-pixel ratios and CPU throttles — plus
// whether the loop really stops off screen and in a hidden tab.
if (TASKS.has("perf")) {
  const page = await harness();
  const cdp = await page.context().newCDPSession(page);
  const time = (kind, dpr) => page.evaluate(({ W, Hh, dpr }) => {
    const { ctx, scene } = window.mk(W, Hh, dpr);
    const { ENTRANCE: E, frame } = window.H;
    for (let i = 0; i < 60; i++) frame(ctx, scene, i / 60, -1); // warm up
    const ms = [];
    for (let i = 0; i < 900; i++) {
      const t0 = performance.now();
      frame(ctx, scene, i / 60, i % 300 > 240 ? 2 : -1); // entrance, idle, some hover
      ms.push(performance.now() - t0);
    }
    ms.sort((a, b) => a - b);
    const avg = ms.reduce((s, v) => s + v, 0) / ms.length;
    return { avg: +avg.toFixed(3), p95: +ms[Math.floor(ms.length * 0.95)].toFixed(3), max: +ms[ms.length - 1].toFixed(3) };
  }, { W: SIZES[kind][0], Hh: SIZES[kind][1], dpr });
  report.perf = { frameScriptMs: {} };
  for (const rate of [1, 4, 6]) {
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    report.perf.frameScriptMs[`cpu_x${rate}`] = { wide_dpr2: await time("wide", 2), mid800_dpr2: await time("mid_800", 2), tall_dpr2: await time("tall", 2) };
  }
  await page.close();

  const headed = await launch(false); // a real window: rAF follows the display
  const cadence = {};
  const stats = (g) => {
    const s = [...g].sort((x, y) => x - y);
    return { frames: g.length, medianMs: +s[s.length >> 1].toFixed(1), p95Ms: +s[Math.floor(s.length * 0.95)].toFixed(1), slowOver20ms: g.filter((v) => v > 20).length };
  };
  for (const [dpr, rate, vw = 1280] of [[1, 1], [1.5, 1], [2, 1], [2, 1, 800], [1.5, 4], [2, 6]]) {
    const ctx = await headed.newContext({ viewport: { width: vw, height: 900 }, deviceScaleFactor: dpr });
    await ctx.addInitScript(() => {
      window.__g = []; let last = 0;
      const raf = window.requestAnimationFrame.bind(window);
      window.__raf = 0;
      window.requestAnimationFrame = (cb) => { window.__raf++; return raf(cb); };
      const tick = (now) => { if (last) window.__g.push(now - last); last = now; raf(tick); };
      raf(tick);
      let hidden = false;
      Object.defineProperty(Document.prototype, "hidden", { get: () => hidden, configurable: true });
      window.__setHidden = (h) => { hidden = h; document.dispatchEvent(new Event("visibilitychange")); };
    });
    const p = await ctx.newPage();
    const pc = await ctx.newCDPSession(p);
    await pc.send("Emulation.setCPUThrottlingRate", { rate });
    await p.goto(`${BASE}/__hero_harness.html`);
    await p.evaluate(() => { window.__g = []; });
    await p.waitForTimeout(1500);
    const blank = stats(await p.evaluate(() => window.__g));
    await p.goto(`${BASE}/index.html`);
    await p.waitForSelector(".hero-net.is-ready");
    await p.evaluate(() => { window.__g = []; });
    await p.waitForTimeout(2600);
    const entrance = stats(await p.evaluate(() => window.__g));
    await p.evaluate(() => { window.__g = []; });
    await p.waitForTimeout(5000);
    const idle = stats(await p.evaluate(() => window.__g));
    cadence[`vw${vw}_dpr${dpr}_cpu_x${rate}`] = { blankPage: blank, entrance, idle };
    if (dpr === 1.5 && rate === 1) {
      const heroRafPerSec = async (ms) => {
        const a = await p.evaluate(() => window.__raf);
        await p.waitForTimeout(ms);
        return +((((await p.evaluate(() => window.__raf)) - a) / (ms / 1000)).toFixed(1));
      };
      const onScreen = await heroRafPerSec(1500);
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await p.waitForTimeout(300);
      const scrolledAway = await heroRafPerSec(1500);
      await p.evaluate(() => window.scrollTo(0, 0));
      await p.waitForTimeout(300);
      await p.evaluate(() => window.__setHidden(true));
      await p.waitForTimeout(200);
      const tabHidden = await heroRafPerSec(1500);
      await p.evaluate(() => window.__setHidden(false));
      await p.waitForTimeout(300);
      const back = await heroRafPerSec(1500);
      report.perf.heroRafCallsPerSecond = { onScreen, scrolledAway, tabHidden, backOnScreen: back };
    }
    await ctx.close();
  }
  report.perf.liveCadence = cadence;
  await headed.close();
}

// ---------------------------------------------------------------- poster
if (TASKS.has("poster")) {
  const page = await harness();
  const url = await page.evaluate(({ W, Hh }) => {
    const { c, ctx, scene } = window.mk(W, Hh, 2);
    const g = document.createElement("canvas");
    g.width = c.width; g.height = c.height;
    window.H.frame(ctx, scene, window.H.REST_T, -1);
    const gx = g.getContext("2d");
    gx.fillStyle = "#0a0d16"; gx.fillRect(0, 0, g.width, g.height);
    gx.drawImage(c, 0, 0);
    return g.toDataURL("image/png");
  }, { W: SIZES.wide[0], Hh: SIZES.wide[1] });
  report.poster = savePng("poster_rest.png", url);
  await page.close();
}

// ---------------------------------------------------------------- page
if (TASKS.has("page")) {
  const shots = [];
  const shoot = async (page, name, sel = ".hub-hero") => {
    const p = join(OUT, name);
    await page.locator(sel).screenshot({ path: p });
    shots.push(p);
  };
  // Virtual clock so the entrance can be captured at exact moments.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5 });
  const page = await ctx.newPage();
  // a paused virtual clock: no animation frame runs until runFor(), so the
  // hero's t = 0 is exactly the first frame we step to
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.goto(`${BASE}/index.html`);
  await page.waitForSelector(".hero-net.is-ready");
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300); // real time: layout, observers (the clock stays paused)
  await page.clock.runFor(17); // first animation frame: t = 0
  let at = 0;
  for (const t of [0.5, 1.4, 2.05]) {
    await page.clock.runFor(Math.round((t - at) * 1000)); at = t;
    await shoot(page, `page_entrance_${String(t).replace(".", "_")}s.png`);
  }
  await page.clock.runFor(Math.round((6 - at) * 1000)); at = 6;
  await shoot(page, "page_rest.png");
  await page.hover(".hero-week.is-live >> nth=2");
  await page.clock.runFor(200);
  await shoot(page, "page_hover_live.png");
  await page.hover(".hero-week.is-coming >> nth=0");
  await page.clock.runFor(200);
  await shoot(page, "page_hover_coming.png");
  await page.mouse.move(5, 5);
  // keyboard: Tab from the top of the page through the hero
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  const order = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    order.push(await page.evaluate(() => {
      const a = document.activeElement;
      return a.classList.contains("hero-week") ? a.getAttribute("href") : `${a.tagName.toLowerCase()}.${a.className}`;
    }));
    if (order[order.length - 1] === "weeks/week4.html") {
      await page.clock.runFor(200);
      await shoot(page, "page_focus_keyboard.png");
    }
  }
  report.tabOrder = order;
  await ctx.close();

  // 390px portrait
  const m = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const mp = await m.newPage();
  await mp.clock.install({ time: 0 });
  await mp.clock.pauseAt(1000);
  await mp.goto(`${BASE}/index.html`);
  await mp.waitForSelector(".hero-net.is-ready");
  await mp.evaluate(() => document.fonts.ready);
  await mp.waitForTimeout(300);
  await mp.clock.runFor(17);
  await mp.clock.runFor(2050);
  await shoot(mp, "page_390_entrance_2_05s.png");
  await mp.clock.runFor(5000);
  await shoot(mp, "page_390_rest.png");
  await mp.locator(".hero-week.is-live >> nth=5").focus();
  await mp.clock.runFor(200);
  await shoot(mp, "page_390_focus_week6.png");
  report.mobileNoHorizontalScroll = await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await m.close();

  // half-screen laptop windows: 800 and 1000px
  report.halfWindows = {};
  for (const vw of [800, 1000]) {
    const hc = await browser.newContext({ viewport: { width: vw, height: 900 }, deviceScaleFactor: 1.5 });
    const hp = await hc.newPage();
    await hp.clock.install({ time: 0 });
    await hp.clock.pauseAt(1000);
    await hp.goto(`${BASE}/index.html`);
    await hp.waitForSelector(".hero-net.is-ready");
    await hp.evaluate(() => document.fonts.ready);
    await hp.waitForTimeout(300);
    await hp.clock.runFor(17);
    await hp.clock.runFor(1400);
    await shoot(hp, `page_${vw}_entrance_1_4s.png`);
    await hp.clock.runFor(4600);
    await shoot(hp, `page_${vw}_rest.png`);
    await hp.clock.runFor(2000);
    await shoot(hp, `page_${vw}_rest_plus2s.png`);
    await hp.hover(".hero-week.is-live >> nth=1");
    await hp.clock.runFor(200);
    await shoot(hp, `page_${vw}_hover_week2.png`);
    await hp.mouse.move(2, 2);
    // the labels as the browser lays them out: inside the hero, not touching
    report.halfWindows[vw] = await hp.evaluate(() => {
      const root = document.querySelector(".hero-net").getBoundingClientRect();
      const r = [...document.querySelectorAll(".hero-week-num")].map((e) => e.getBoundingClientRect());
      let overlaps = 0;
      for (let a = 0; a < r.length; a++) for (let b = a + 1; b < r.length; b++)
        if (r[a].left < r[b].right && r[b].left < r[a].right && r[a].top < r[b].bottom && r[b].top < r[a].bottom) overlaps++;
      return {
        stage: [Math.round(root.width), Math.round(root.height)],
        labelOverlaps: overlaps,
        labelsInsideHero: r.every((q) => q.left >= root.left && q.right <= root.right && q.top >= root.top && q.bottom <= root.bottom),
        noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth,
      };
    });
    await hc.close();
  }

  // reduced motion: one still frame, no loop
  const r = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5, reducedMotion: "reduce" });
  await r.addInitScript(() => {
    window.__raf = 0;
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => { window.__raf++; return raf(cb); };
  });
  const rp = await r.newPage();
  await rp.goto(`${BASE}/index.html`);
  await rp.waitForSelector(".hero-net.is-ready");
  await rp.waitForTimeout(800);
  await shoot(rp, "page_reduced_motion.png");
  const a = await rp.locator("canvas").screenshot();
  await rp.waitForTimeout(1500);
  const b = await rp.locator("canvas").screenshot();
  report.reducedMotion = {
    bodyClass: await rp.evaluate(() => document.body.classList.contains("reduced-motion")),
    rafCalls: await rp.evaluate(() => window.__raf),
    canvasUnchangedOver1_5s: a.equals(b),
  };
  await rp.hover(".hero-week.is-live >> nth=0");
  await rp.waitForTimeout(100);
  await shoot(rp, "page_reduced_motion_hover.png");
  await r.close();

  // JavaScript off: plain hero + noscript list
  const n = await browser.newContext({ viewport: { width: 1280, height: 900 }, javaScriptEnabled: false });
  const np = await n.newPage();
  await np.goto(`${BASE}/index.html`);
  await np.screenshot({ path: join(OUT, "page_no_js.png"), fullPage: true });
  shots.push(join(OUT, "page_no_js.png"));
  report.noJs = {
    heroNetVisible: await np.locator(".hero-net").isVisible(),
    // with JS off, the noscript list is real DOM
    noscriptLinks: await np.evaluate(() => [...document.querySelectorAll("#weeks ul a")].map((a) => a.getAttribute("href"))),
  };
  await n.close();
  report.shots = shots;
}

await browser.close();
server.close();
writeFileSync(join(OUT, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
