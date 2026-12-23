/**
 * ranking-figure.js: the BM25 figure on the homepage.
 *
 * Ranks this site's own pages with the same index and scoring as the search
 * box (site-search.js), but with k1 and b on sliders and each score split by
 * the word that earned it. Rows travel when their rank changes.
 *
 * Colour follows the query word (first, second, then grey for the rest), and
 * every row also writes its numbers out, so nothing depends on colour.
 */
import { rank, loadIndex, K1, B } from "./site-search.js";
import { flip } from "./motion-kit.js";

const ROWS = 5;
const HUES = 2; // words with a colour of their own; later words share grey

const root = document.querySelector("[data-rank]");
if (root) {
  const io = new IntersectionObserver(
    ([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      init().catch(() => (root.querySelector("[data-rank-status]").textContent = "The search index could not be loaded."));
    },
    { rootMargin: "600px 0px" },
  );
  io.observe(root);
}

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

async function init() {
  const $ = (n) => root.querySelector(`[data-rank-${n}]`);
  const [q, k1, b, k1Out, bOut, reset, list, legend, note, status] = ["q", "k1", "b", "k1-out", "b-out", "reset", "list", "legend", "note", "status"].map($);
  await loadIndex();

  const rows = new Map(); // page address -> its row, so a row survives a re-rank
  let order = [];
  let seq = 0;

  function rowFor(doc) {
    const known = rows.get(doc.u);
    if (known) return known;
    const el = h("li", "rank-row");
    const head = h("p", "rank-title");
    const a = h("a", "", doc.t);
    a.href = doc.u;
    head.append(h("span", "rank-kind", doc.k || "Page"), a);
    const total = h("span", "rank-total");
    const bar = h("span", "rank-bar");
    bar.setAttribute("aria-hidden", "true");
    const parts = h("span", "rank-parts");
    el.append(head, total, bar, parts);
    const row = { el, total, bar, parts, segs: new Map() };
    rows.set(doc.u, row);
    return row;
  }

  const slot = (i) => (i < HUES ? String(i + 1) : "rest");

  function paint(row, r, words, max) {
    row.total.textContent = r.score.toFixed(2);
    row.bar.style.width = `${(r.score / max) * 100}%`;
    const live = new Set();
    r.parts.forEach((p) => {
      let s = row.segs.get(p.word);
      if (!s) {
        s = h("i");
        row.segs.set(p.word, s);
      }
      s.dataset.slot = slot(words.indexOf(p.word));
      s.style.order = words.indexOf(p.word);
      if (!s.isConnected) row.bar.append(s);
      s.style.flexGrow = p.score;
      live.add(p.word);
    });
    for (const [w, s] of row.segs)
      if (!live.has(w)) {
        s.remove();
        row.segs.delete(w);
      }
    row.parts.textContent = r.parts.map((p) => `${p.word} ${p.score.toFixed(2)}`).join(" + ");
  }

  const explain = (k, bb) => [
    k === 0
      ? "k₁ = 0: only whether a word is there counts, not how often."
      : k <= 1
        ? `k₁ = ${k}: a repeated word adds little after the first time.`
        : k < 2
          ? `k₁ = ${k}: repeats help, a bit less each time.`
          : `k₁ = ${k}: pages that repeat a word pull ahead.`,
    bb === 0
      ? "b = 0: page length is ignored."
      : bb < 0.5
        ? `b = ${bb}: long pages are marked down slightly.`
        : bb < 1
          ? `b = ${bb}: long pages are marked down.`
          : "b = 1: long pages are marked down in full.",
  ];

  async function run({ announce = true } = {}) {
    const my = ++seq;
    const k = Number(k1.value);
    const bb = Number(b.value);
    k1Out.textContent = k.toFixed(1);
    bOut.textContent = bb.toFixed(2);
    note.replaceChildren(...explain(k, bb).map((t) => h("span", "", t)));
    reset.hidden = k === K1 && bb === B;
    root.querySelectorAll("[data-rank-try]").forEach((c) => c.setAttribute("aria-pressed", String(c.textContent.trim() === q.value.trim())));

    const { words, results } = await rank(q.value, { k1: k, b: bb, limit: ROWS });
    if (my !== seq) return;
    legend.replaceChildren(
      ...words.map((w, i) => {
        const li = h("li");
        const key = h("i");
        key.dataset.slot = slot(i);
        li.append(key, w);
        return li;
      }),
    );
    const before = order;
    order = results.map((r) => r.doc.u);
    const max = results[0]?.score || 1;
    flip(
      () => list.children,
      () => {
        const els = results.map((r) => {
          const row = rowFor(r.doc);
          paint(row, r, words, max);
          return row.el;
        });
        list.replaceChildren(...els);
      },
    );
    list.hidden = !results.length;
    if (!results.length) {
      status.textContent = words.length ? "No page contains these words." : "Type a word or two to rank the site.";
      return;
    }
    const moved = before.length ? order.filter((u, i) => before[i] !== u).length : 0;
    status.textContent = announce ? `First: ${results[0].doc.t}. ${moved ? `${moved} of ${order.length} places changed.` : "The order is the same."}` : "";
  }

  let typing = 0;
  q.addEventListener("input", () => {
    clearTimeout(typing);
    typing = setTimeout(run, 140);
  });
  q.form.addEventListener("submit", (e) => e.preventDefault());
  // Sliders re-rank live; the result is only read out when they come to rest.
  for (const s of [k1, b]) {
    s.addEventListener("input", () => run({ announce: false }));
    s.addEventListener("change", () => run());
  }
  reset.addEventListener("click", () => {
    k1.value = K1;
    b.value = B;
    run();
    k1.focus();
  });
  root.querySelectorAll("[data-rank-try]").forEach((c) =>
    c.addEventListener("click", () => {
      q.value = c.textContent.trim();
      run();
    }),
  );
  await run({ announce: false });
}
