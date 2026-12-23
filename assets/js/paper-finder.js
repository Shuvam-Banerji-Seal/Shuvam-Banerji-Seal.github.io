/**
 * Research paper finder (pages/tools/paper-finder.html).
 *
 * Eight public scholarly APIs are queried straight from the browser. Records
 * are normalised, merged when they describe the same work, ranked with
 * reciprocal rank fusion, filtered and sorted on the client, and can be saved
 * to a local reading list or exported as BibTeX, RIS, CSV and JSON. From any
 * paper with a DOI or arXiv id, its citations and references can be followed
 * ("cites:<id>" and "refs:<id>" in the search box do the same).
 *
 * Everything is built with DOM APIs and textContent, never innerHTML, so API
 * text cannot inject markup. Optional API keys live in localStorage only.
 */

import { enter, flash, flip, roll, shake } from "./motion-kit.js";

const $ = (id) => document.getElementById(id);

const OWNER_EMAIL = "sbs22ms076@iiserkol.ac.in"; // polite-pool contact for OpenAlex and Crossref
const ARXIV_OPENALEX_SOURCE = "S4306400194"; // OpenAlex source id for arXiv
const MAX_PAGES = 10;
const LIB_KEY = "pf-library-v1";
const RECENT_KEY = "pf-recent-v1";
const KEYS_KEY = "pf-keys-v1";

const LABELS = {
  semantic: "Semantic Scholar",
  arxiv: "arXiv",
  openalex: "OpenAlex",
  crossref: "Crossref",
  pubmed: "Europe PMC",
  inspire: "INSPIRE-HEP",
  doaj: "DOAJ",
  datacite: "DataCite",
};
const ALL_SOURCES = Object.keys(LABELS);
const TYPE_LABELS = {
  article: "Article",
  inproceedings: "Conference paper",
  incollection: "Book chapter",
  book: "Book",
  thesis: "Thesis",
  preprint: "Preprint",
  report: "Report",
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                      */
/* ------------------------------------------------------------------ */

function store(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(key));
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return value === undefined ? null : false;
  }
}

const domParser = new DOMParser();

/** Plain text from API strings that may carry HTML, JATS or entities. */
function cleanText(s) {
  if (s == null) return "";
  let t = String(s);
  if (/[<&]/.test(t)) {
    t = t.replace(/<\/(?:jats:)?(?:p|title|sec)>|<br\s*\/?>/gi, " ");
    t = domParser.parseFromString(t, "text/html").body.textContent || "";
  }
  return t.replace(/\s+/g, " ").trim();
}

const cleanTitle = (s) => cleanText(s).replace(/([^.])\.$/, "$1");

function cleanAbstract(s) {
  let t = cleanText(s).replace(/^abstract\b[\s:.\-]*/i, "");
  if (t.length > 8000) t = t.slice(0, 8000) + "…";
  return /^(no abstract available\.?|n\/a)$/i.test(t) ? "" : t;
}

function safeUrl(u) {
  if (!u || !/^https?:\/\//i.test(String(u).trim())) return "";
  try {
    return new URL(String(u).trim()).href;
  } catch {
    return "";
  }
}

function toYear(y) {
  const n = parseInt(y, 10);
  return n >= 1000 && n <= 2200 ? n : null;
}

function normDoi(d) {
  if (!d) return "";
  const t = String(d)
    .trim()
    .replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:\s*/i, "")
    .replace(/[.,;]+$/, "");
  return /^10\.\d{4,9}\/\S+$/.test(t) ? t : "";
}

function normArxiv(s) {
  if (!s) return "";
  const t = String(s)
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?arxiv\.org\/(?:abs|pdf)\//i, "")
    .replace(/^arxiv:\s*/i, "")
    .replace(/\.pdf$/i, "")
    .replace(/v\d+$/i, "");
  return /^\d{4}\.\d{4,5}$/.test(t) || /^[a-z-]+(?:\.[A-Za-z]{2})?\/\d{7}$/i.test(t) ? t : "";
}

const isArxivDoi = (d) => /^10\.48550\/arxiv\./i.test(d || "");
const titleKey = (t) =>
  String(t || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]/g, "");
// Records are compared by title on every render, so remember each one's key.
const keyCache = new WeakMap();
function keyOf(p) {
  let k = keyCache.get(p);
  if (!k || k.title !== p.title) keyCache.set(p, (k = { title: p.title, key: titleKey(p.title) }));
  return k.key;
}
const encPath = (s) => s.split("/").map(encodeURIComponent).join("/");
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;

function normType(t) {
  const s = String(t || "")
    .toLowerCase()
    .replace(/[_\s]+/g, "-");
  if (/proceedings|conference/.test(s)) return "inproceedings";
  if (/chapter|incollection|inbook|section/.test(s)) return "incollection";
  if (/^book$|monograph|book-set|edited-book|^books?-/.test(s)) return "book";
  if (/thesis|dissertation/.test(s)) return "thesis";
  if (/preprint|posted-content|unpublished/.test(s)) return "preprint";
  if (/article|journal|review/.test(s)) return "article";
  if (/report/.test(s)) return "report";
  return "misc";
}

const isGraph = (l) => !!l && (l.kind === "cites" || l.kind === "refs");

/** Detects a bare DOI or arXiv id typed into the search box, or cites:<id> and refs:<id>. */
function detectLookup(q) {
  const t = q.trim();
  const walk = t.match(/^(cites|refs):\s*(\S+)$/i);
  if (walk) {
    const of = /^W\d+$/i.test(walk[2]) ? { kind: "openalex", value: walk[2].toUpperCase() } : detectLookup(walk[2]);
    return of && !isGraph(of) ? { kind: walk[1].toLowerCase(), value: of.value, of: of.kind } : null;
  }
  const doi = t.match(/^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i);
  if (doi && normDoi(doi[1])) return { kind: "doi", value: normDoi(doi[1]) };
  const ax = t.match(
    /^(?:arxiv:\s*|https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|pdf)\/)?(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Za-z]{2})?\/\d{7})(?:v\d+)?(?:\.pdf)?$/i,
  );
  if (ax && normArxiv(ax[1])) return { kind: "arxiv", value: normArxiv(ax[1]) };
  return null;
}

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "dataset") Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, v);
    }
  }
  for (const kid of kids.flat(2)) if (kid != null && kid !== false) el.append(kid);
  return el;
}

function toast(msg) {
  const el = $("pf-toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2600);
}

function announce(msg) {
  $("pf-live").textContent = "";
  setTimeout(() => ($("pf-live").textContent = msg), 50);
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h("textarea", { style: "position:fixed;opacity:0;top:0;left:0" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {}
    ta.remove();
    if (!ok) return toast("Copy failed. Select the text and copy it by hand.");
  }
  toast(okMsg);
}

/* ------------------------------------------------------------------ */
/* Records                                                            */
/* ------------------------------------------------------------------ */

function mk(o) {
  const doi = normDoi(o.doi);
  const arxivId =
    normArxiv(o.arxivId) || (isArxivDoi(doi) ? normArxiv(doi.replace(/^10\.48550\/arxiv\./i, "")) : "");
  const p = {
    id: 0,
    title: cleanTitle(o.title) || "Untitled",
    authors: (o.authors || []).map(cleanText).filter(Boolean),
    year: toYear(o.year),
    abstract: cleanAbstract(o.abstract),
    citations: Number.isFinite(o.citations) ? o.citations : null,
    url: safeUrl(o.url),
    pdfUrl: safeUrl(o.pdfUrl),
    doi,
    arxivId,
    venue: cleanText(o.venue),
    type: o.type || "misc",
    oa: o.oa === true ? true : o.oa === false ? false : null,
    sources: o.source ? [o.source] : [],
    ranks: o.source ? { [o.source]: o.rank ?? 0 } : {},
  };
  if (arxivId && !p.pdfUrl) p.pdfUrl = `https://arxiv.org/pdf/${arxivId}`;
  if (p.pdfUrl && p.oa == null) p.oa = true;
  return p;
}

function linkOf(p) {
  if (p.doi && !isArxivDoi(p.doi)) return `https://doi.org/${encPath(p.doi)}`;
  if (p.arxivId) return `https://arxiv.org/abs/${p.arxivId}`;
  return p.url || (p.doi ? `https://doi.org/${encPath(p.doi)}` : "");
}

function sameWork(a, b) {
  if (a.doi && b.doi && a.doi.toLowerCase() === b.doi.toLowerCase()) return true;
  if (a.arxivId && b.arxivId && a.arxivId === b.arxivId) return true;
  if (a.doi && b.doi && !isArxivDoi(a.doi) && !isArxivDoi(b.doi)) return false;
  const ta = keyOf(a);
  if (ta.length < 12 || ta !== keyOf(b)) return false;
  return !(a.year && b.year && Math.abs(a.year - b.year) > 3);
}

function mergeInto(a, b) {
  for (const s of b.sources) if (!a.sources.includes(s)) a.sources.push(s);
  for (const [s, r] of Object.entries(b.ranks)) a.ranks[s] = Math.min(a.ranks[s] ?? r, r);
  if (b.abstract.length > a.abstract.length) a.abstract = b.abstract;
  if (a.title === "Untitled" && b.title) a.title = b.title;
  if (b.authors.length > a.authors.length) a.authors = b.authors;
  if ((b.citations ?? -1) > (a.citations ?? -1)) a.citations = b.citations;
  if (!a.pdfUrl && b.pdfUrl) a.pdfUrl = b.pdfUrl;
  if (b.oa === true) a.oa = true;
  else if (a.oa == null) a.oa = b.oa;
  if (b.doi && (!a.doi || (isArxivDoi(a.doi) && !isArxivDoi(b.doi)))) a.doi = b.doi;
  if (!a.arxivId && b.arxivId) a.arxivId = b.arxivId;
  if (a.type === "preprint" && b.type !== "preprint" && b.type !== "misc") {
    a.type = b.type;
    if (b.year) a.year = b.year;
    if (b.venue) a.venue = b.venue;
  } else if (a.type === "misc" && b.type !== "misc") a.type = b.type;
  if (!a.year && b.year) a.year = b.year;
  if (!a.venue && b.venue) a.venue = b.venue;
  if (!a.url && b.url) a.url = b.url;
}

const score = (p) => Object.values(p.ranks).reduce((s, r) => s + 1 / (60 + r), 0);

/* ------------------------------------------------------------------ */
/* HTTP                                                               */
/* ------------------------------------------------------------------ */

class HttpError extends Error {
  constructor(status) {
    super(
      status === 429
        ? "rate limited (HTTP 429)"
        : status >= 500
          ? `the service had an error (HTTP ${status})`
          : status === 400
            ? "the service could not parse the query (HTTP 400)"
            : `HTTP ${status}`,
    );
    this.status = status;
  }
}

function linkedSignal(parent, ms) {
  const c = new AbortController();
  const out = { signal: c.signal, timedOut: false };
  const t = setTimeout(() => {
    out.timedOut = true;
    c.abort();
  }, ms);
  const onAbort = () => c.abort();
  if (parent?.aborted) c.abort();
  else parent?.addEventListener("abort", onAbort, { once: true });
  out.done = () => {
    clearTimeout(t);
    parent?.removeEventListener("abort", onAbort);
  };
  return out;
}

async function fetchData(url, { signal, headers, timeout = 15000, allow404 = false, text = false } = {}) {
  const ls = linkedSignal(signal, timeout);
  try {
    const res = await fetch(url, { signal: ls.signal, headers });
    if (res.status === 404 && allow404) return null;
    if (!res.ok) throw new HttpError(res.status);
    return text ? await res.text() : await res.json();
  } catch (e) {
    if (signal?.aborted) throw e;
    if (ls.timedOut) throw new Error(`no answer after ${timeout / 1000} s`);
    if (e instanceof HttpError) throw e;
    if (e instanceof SyntaxError) throw new Error("unexpected response");
    throw new Error("the request was blocked, offline or rate limited");
  } finally {
    ls.done();
  }
}

const getKey = (name) => (store(KEYS_KEY) || {})[name] || "";

/* ------------------------------------------------------------------ */
/* Sources. Each returns { items, total } for one page.               */
/* ------------------------------------------------------------------ */

const yearRange = (from, to) => (from && to ? `${from}-${to}` : from ? `${from}-` : to ? `-${to}` : "");

const S2_FIELDS =
  "title,authors,year,abstract,citationCount,url,openAccessPdf,externalIds,venue,publicationTypes,isOpenAccess";

async function s2Fetch(url, ctx) {
  const key = getKey("s2");
  const headers = key ? { "x-api-key": key } : undefined;
  try {
    return await fetchData(url, { signal: ctx.signal, headers, allow404: true });
  } catch (e) {
    if (ctx.signal.aborted) throw e;
    if (!key) {
      try {
        const viaProxy = await fetchData(`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`, {
          signal: ctx.signal,
          timeout: 9000,
          allow404: true,
        });
        ctx.viaProxy = true;
        return viaProxy;
      } catch (e2) {
        if (ctx.signal.aborted) throw e2;
      }
    }
    throw new Error(
      key
        ? `${e.message}. Check the Semantic Scholar key under Optional API keys.`
        : "Semantic Scholar refuses anonymous requests when it is busy. Retry in a minute or add a free API key under Optional API keys.",
    );
  }
}

const s2Paper = (d, rank) =>
  mk({
    source: "semantic",
    rank,
    title: d.title,
    authors: (d.authors || []).map((a) => a.name),
    year: d.year,
    abstract: d.abstract,
    citations: d.citationCount,
    url: d.url,
    pdfUrl: d.openAccessPdf?.url,
    doi: d.externalIds?.DOI,
    arxivId: d.externalIds?.ArXiv,
    venue: d.venue,
    type: normType((d.publicationTypes || [])[0]),
    oa: d.isOpenAccess,
  });

async function searchSemantic(ctx) {
  const base = "https://api.semanticscholar.org/graph/v1/paper";
  if (isGraph(ctx.lookup)) {
    const { kind, value, of } = ctx.lookup;
    if (of === "openalex") return { items: [], total: 0 };
    const side = kind === "cites" ? ["citations", "citingPaper"] : ["references", "citedPaper"];
    const p = new URLSearchParams({ fields: S2_FIELDS, offset: ctx.page * ctx.size, limit: ctx.size });
    const d = await s2Fetch(`${base}/${of === "doi" ? "DOI" : "ARXIV"}:${encPath(value)}/${side[0]}?${p}`, ctx);
    const inRange = (y) => (!ctx.from || y >= +ctx.from) && (!ctx.to || y <= +ctx.to);
    const items = (d?.data || [])
      .map((x) => x[side[1]])
      .filter((x) => x?.title && inRange(x.year))
      .map((x, i) => s2Paper(x, ctx.page * ctx.size + i));
    return { items, total: d ? null : 0, more: d?.next != null };
  }
  const p = new URLSearchParams({
    query: ctx.q,
    limit: ctx.size,
    offset: ctx.page * ctx.size,
    fields: S2_FIELDS,
  });
  const yr = yearRange(ctx.from, ctx.to);
  if (yr) p.set("year", yr);
  const d = await s2Fetch(`${base}/search?${p}`, ctx);
  if (!d || !Array.isArray(d.data)) {
    if (d && d.total === 0) return { items: [], total: 0 };
    throw new Error("unexpected response");
  }
  return { items: d.data.map((x, i) => s2Paper(x, ctx.page * ctx.size + i)), total: d.total ?? null };
}

const OA_SELECT =
  "id,display_name,authorships,publication_year,abstract_inverted_index,cited_by_count,doi,primary_location,best_oa_location,open_access,type,ids";

function abstractFromInverted(inv) {
  if (!inv) return "";
  const words = [];
  for (const [word, positions] of Object.entries(inv)) for (const pos of positions) words[pos] = word;
  return words.filter(Boolean).join(" ");
}

function openAlexPaper(w, rank, source) {
  const doi = normDoi(w.doi);
  const type = normType(w.type);
  return mk({
    source,
    rank,
    title: w.display_name,
    authors: (w.authorships || []).map((a) => a.author?.display_name),
    year: w.publication_year,
    abstract: abstractFromInverted(w.abstract_inverted_index),
    citations: w.cited_by_count,
    url: w.primary_location?.landing_page_url || (doi ? `https://doi.org/${doi}` : ""),
    pdfUrl: w.best_oa_location?.pdf_url || w.primary_location?.pdf_url || w.open_access?.oa_url,
    doi,
    arxivId: w.ids?.arxiv,
    venue: w.primary_location?.source?.display_name,
    type: isArxivDoi(doi) ? "preprint" : type,
    oa: w.open_access?.is_oa,
  });
}

// The key goes in a header, not the address, so it stays out of logs and history.
async function oaFetch(path, params, ctx) {
  const key = getKey("openalex");
  try {
    return await fetchData(`https://api.openalex.org/${path}?${new URLSearchParams({ ...params, mailto: OWNER_EMAIL })}`, {
      signal: ctx.signal,
      headers: key ? { Authorization: `Bearer ${key}` } : undefined,
      allow404: true,
    });
  } catch (e) {
    if (e.status === 429)
      throw new Error(
        key
          ? "OpenAlex says the limit for this key is used up for now (HTTP 429)"
          : "the free allowance for this network is used up for now (HTTP 429). A free OpenAlex key, under Optional API keys, gives you your own",
      );
    if (key && (e.status === 401 || e.status === 403)) throw new Error("OpenAlex rejected the key under Optional API keys");
    throw e;
  }
}

const doiOf = (l) => (l.of || l.kind) === "doi" ? l.value : `10.48550/arxiv.${l.value}`;
const oaIds = new Map(); // DOI -> { id, title }, so "load more" does not look it up again

async function openAlexId(ctx) {
  const l = ctx.lookup;
  const at = l.of === "openalex" ? l.value : `doi:${encPath(doiOf(l))}`;
  if (!oaIds.has(at)) {
    const w = await oaFetch(`works/${at}`, { select: "id,display_name" }, ctx);
    if (!w?.id) return null;
    oaIds.set(at, { id: w.id.split("/").pop(), title: cleanTitle(w.display_name) });
  }
  return oaIds.get(at);
}

async function searchOpenAlex(ctx, onlyArxiv = false) {
  const source = onlyArxiv ? "arxiv" : "openalex";
  const common = { select: OA_SELECT };
  if (ctx.lookup && !isGraph(ctx.lookup)) {
    const w = await oaFetch(`works/doi:${encPath(doiOf(ctx.lookup))}`, common, ctx);
    return w && w.display_name ? { items: [openAlexPaper(w, 0, source)], total: 1 } : { items: [], total: 0 };
  }
  const filters = [];
  if (ctx.from) filters.push(`from_publication_date:${ctx.from}-01-01`);
  if (ctx.to) filters.push(`to_publication_date:${ctx.to}-12-31`);
  if (onlyArxiv) filters.push(`locations.source.id:${ARXIV_OPENALEX_SOURCE}`);
  const p = { ...common, per_page: ctx.size, page: ctx.page + 1 };
  if (isGraph(ctx.lookup)) {
    const seed = await openAlexId(ctx);
    if (!seed) return { items: [], total: 0 };
    ctx.seedTitle = seed.title;
    // "cites" are later papers that cite the seed, "cited_by" is its own reference list.
    filters.push(`${ctx.lookup.kind === "cites" ? "cites" : "cited_by"}:${seed.id}`);
    p.sort = "cited_by_count:desc";
  } else p.search = ctx.q;
  if (filters.length) p.filter = filters.join(",");
  const d = await oaFetch("works", p, ctx);
  const results = d?.results || [];
  return {
    items: results.map((w, i) => openAlexPaper(w, ctx.page * ctx.size + i, source)),
    total: d?.meta?.count ?? null,
  };
}

const searchArxiv = (ctx) => searchOpenAlex(ctx, true);

function crossrefPaper(w, rank) {
  return mk({
    source: "crossref",
    rank,
    title: (w.title || [])[0],
    authors: (w.author || []).map((a) => [a.given, a.family].filter(Boolean).join(" ") || a.name),
    year: w.issued?.["date-parts"]?.[0]?.[0],
    abstract: w.abstract,
    citations: w["is-referenced-by-count"],
    url: w.URL,
    doi: w.DOI,
    venue: (w["container-title"] || [])[0],
    type: normType(w.type),
  });
}

async function searchCrossref(ctx) {
  const base = "https://api.crossref.org/works";
  if (ctx.lookup) {
    const d = await fetchData(`${base}/${encPath(ctx.lookup.value)}?mailto=${encodeURIComponent(OWNER_EMAIL)}`, {
      signal: ctx.signal,
      allow404: true,
    });
    return d?.message ? { items: [crossrefPaper(d.message, 0)], total: 1 } : { items: [], total: 0 };
  }
  const filters = [];
  if (ctx.from) filters.push(`from-pub-date:${ctx.from}-01-01`);
  if (ctx.to) filters.push(`until-pub-date:${ctx.to}-12-31`);
  const p = new URLSearchParams({
    query: ctx.q,
    rows: ctx.size,
    offset: ctx.page * ctx.size,
    select: "DOI,title,author,issued,abstract,URL,is-referenced-by-count,container-title,type",
    mailto: OWNER_EMAIL,
  });
  if (filters.length) p.set("filter", filters.join(","));
  const d = await fetchData(`${base}?${p}`, { signal: ctx.signal });
  const items = d.message?.items || [];
  return {
    items: items.map((w, i) => crossrefPaper(w, ctx.page * ctx.size + i)),
    total: d.message?.["total-results"] ?? null,
  };
}

function europePmcPaper(r, rank) {
  const authors = (r.authorList?.author || [])
    .map((a) => (a.firstName && a.lastName ? `${a.firstName} ${a.lastName}` : a.fullName))
    .filter(Boolean);
  const urls = r.fullTextUrlList?.fullTextUrl || [];
  const freePdf = urls.find((u) => u.documentStyle === "pdf" && /^(OA|F)$/.test(u.availabilityCode || ""));
  const isOa = r.isOpenAccess === "Y";
  return mk({
    source: "pubmed",
    rank,
    title: r.title,
    authors: authors.length ? authors : (r.authorString || "").replace(/\.$/, "").split(/,\s*/),
    year: r.pubYear,
    abstract: r.abstractText,
    citations: Number.isFinite(r.citedByCount) ? r.citedByCount : parseInt(r.citedByCount, 10),
    url: r.doi ? `https://doi.org/${r.doi}` : `https://europepmc.org/article/${r.source}/${r.id}`,
    pdfUrl: freePdf?.url || (isOa && r.pmcid ? `https://europepmc.org/articles/${r.pmcid}?pdf=render` : ""),
    doi: r.doi,
    venue: r.journalInfo?.journal?.title || r.journalTitle || "",
    type: r.source === "PPR" ? "preprint" : normType((r.pubTypeList?.pubType || [])[0] || "article"),
    oa: isOa ? true : r.isOpenAccess === "N" ? false : null,
  });
}

async function searchEuropePmc(ctx) {
  let q = ctx.q;
  if (ctx.from || ctx.to) q += ` AND PUB_YEAR:[${ctx.from || 1000} TO ${ctx.to || 3000}]`;
  const p = new URLSearchParams({
    query: q,
    format: "json",
    resultType: "core",
    pageSize: ctx.size,
    page: ctx.page + 1,
  });
  const d = await fetchData(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${p}`, {
    signal: ctx.signal,
    timeout: 40000,
  });
  const rows = d.resultList?.result || [];
  return {
    items: rows.map((r, i) => europePmcPaper(r, ctx.page * ctx.size + i)),
    total: d.hitCount ?? null,
  };
}

const flipName = (n) => {
  const s = String(n || "").trim();
  const i = s.indexOf(",");
  return i > 0 ? `${s.slice(i + 1).trim()} ${s.slice(0, i).trim()}`.trim() : s;
};

function inspirePaper(hit, rank) {
  const m = hit.metadata || {};
  const doi = (m.dois || [])[0]?.value;
  const ax = (m.arxiv_eprints || [])[0]?.value;
  const pub = (m.publication_info || []).find((x) => x.journal_title) || {};
  const abstract = (m.abstracts || []).find((a) => a.value)?.value;
  return mk({
    source: "inspire",
    rank,
    title: (m.titles || [])[0]?.title,
    authors: (m.authors || []).slice(0, 100).map((a) => flipName(a.full_name)),
    year: (m.earliest_date || "").slice(0, 4),
    abstract,
    citations: m.citation_count,
    url: `https://inspirehep.net/literature/${m.control_number || hit.id}`,
    doi,
    arxivId: ax,
    venue: [pub.journal_title, pub.journal_volume].filter(Boolean).join(" "),
    type: normType((m.document_type || [])[0]),
  });
}

async function searchInspire(ctx) {
  let q = ctx.q;
  if (ctx.from) q += ` and date >= ${ctx.from}`;
  if (ctx.to) q += ` and date <= ${ctx.to}`;
  const p = new URLSearchParams({
    q,
    size: ctx.size,
    page: ctx.page + 1,
    sort: "bestmatch",
    fields:
      "titles,authors.full_name,abstracts,arxiv_eprints,dois,citation_count,earliest_date,control_number,publication_info,document_type",
  });
  const d = await fetchData(`https://inspirehep.net/api/literature?${p}`, { signal: ctx.signal });
  const hits = d.hits?.hits || [];
  return {
    items: hits.map((x, i) => inspirePaper(x, ctx.page * ctx.size + i)),
    total: d.hits?.total ?? null,
  };
}

function doajPaper(r, rank) {
  const b = r.bibjson || {};
  const ids = b.identifier || [];
  const doi = ids.find((i) => i.type === "doi")?.id;
  const links = b.link || [];
  const full = links.find((l) => l.type === "fulltext");
  const pdf = links.find((l) => /pdf/i.test(l.content_type || "") || /\.pdf($|\?)/i.test(l.url || ""));
  return mk({
    source: "doaj",
    rank,
    title: b.title,
    authors: (b.author || []).map((a) => a.name),
    year: b.year,
    abstract: b.abstract,
    url: full?.url,
    pdfUrl: pdf?.url,
    doi,
    venue: b.journal?.title,
    type: "article",
    oa: true,
  });
}

async function searchDoaj(ctx) {
  let q = ctx.q;
  if (ctx.from || ctx.to) q += ` AND bibjson.year:[${ctx.from || 1000} TO ${ctx.to || 3000}]`;
  // DOAJ takes the query in the URL path, so slashes and question marks would break routing.
  q = q.replace(/[/?#\\]+/g, " ");
  const url = `https://doaj.org/api/search/articles/${encodeURIComponent(q)}?pageSize=${ctx.size}&page=${ctx.page + 1}`;
  const d = await fetchData(url, { signal: ctx.signal });
  const rows = d.results || [];
  return { items: rows.map((r, i) => doajPaper(r, ctx.page * ctx.size + i)), total: d.total ?? null };
}

function dataCitePaper(a, rank) {
  const creators = (a.creators || []).map((c) =>
    c.givenName && c.familyName ? `${c.givenName} ${c.familyName}` : flipName(c.name),
  );
  const abstract =
    (a.descriptions || []).find((x) => /abstract/i.test(x.descriptionType || ""))?.description ||
    (a.descriptions || [])[0]?.description;
  const rights = a.rightsList || [];
  const open = rights.some((r) => /creativecommons|openaccess|^cc[0-9-]|public domain/i.test(`${r.rightsUri} ${r.rightsIdentifier}`));
  const related = a.relatedIdentifiers || [];
  const pdf = related.find((r) => r.relatedIdentifierType === "URL" && /\.pdf($|\?)/i.test(r.relatedIdentifier || ""));
  const doi = a.doi;
  return mk({
    source: "datacite",
    rank,
    title: (a.titles || [])[0]?.title,
    authors: creators,
    year: a.publicationYear,
    abstract,
    citations: a.citationCount,
    url: a.url,
    pdfUrl: pdf?.relatedIdentifier,
    doi,
    venue: a.container?.title || a.publisher,
    type: isArxivDoi(doi) ? "preprint" : normType(a.types?.bibtex || a.types?.resourceTypeGeneral),
    oa: open ? true : null,
  });
}

async function searchDataCite(ctx) {
  const base = "https://api.datacite.org/dois";
  if (ctx.lookup) {
    const doi = ctx.lookup.kind === "doi" ? ctx.lookup.value : `10.48550/arXiv.${ctx.lookup.value}`;
    const d = await fetchData(`${base}/${encPath(doi.toLowerCase())}`, { signal: ctx.signal, allow404: true });
    return d?.data?.attributes ? { items: [dataCitePaper(d.data.attributes, 0)], total: 1 } : { items: [], total: 0 };
  }
  let q = ctx.q;
  if (ctx.from || ctx.to) q += ` AND publicationYear:[${ctx.from || 1000} TO ${ctx.to || 3000}]`;
  const p = new URLSearchParams({
    query: q,
    "resource-type-id": "text",
    "page[size]": ctx.size,
    "page[number]": ctx.page + 1,
  });
  const d = await fetchData(`${base}?${p}`, { signal: ctx.signal });
  const rows = d.data || [];
  return {
    items: rows.map((r, i) => dataCitePaper(r.attributes || {}, ctx.page * ctx.size + i)),
    total: d.meta?.total ?? null,
  };
}

const RUNNERS = {
  semantic: searchSemantic,
  arxiv: searchArxiv,
  openalex: searchOpenAlex,
  crossref: searchCrossref,
  pubmed: searchEuropePmc,
  inspire: searchInspire,
  doaj: searchDoaj,
  datacite: searchDataCite,
};

const LOOKUP_SOURCES = {
  doi: ["crossref", "openalex", "datacite"],
  arxiv: ["arxiv", "datacite"],
  cites: ["openalex", "semantic"],
  refs: ["openalex", "semantic"],
};

/* ------------------------------------------------------------------ */
/* State                                                              */
/* ------------------------------------------------------------------ */

const S = {
  q: "",
  src: "all",
  from: "",
  to: "",
  size: 10,
  lookup: null,
  sources: [],
  per: {},
  papers: [],
  idc: 1,
  searched: false,
  controller: null,
  run: { controller: new AbortController(), inflight: 0, stopped: false },
  tab: "results",
  sort: "relevance",
  filters: { oa: false, abs: false, cit: 0, text: "", off: new Set() },
  selected: new Set(),
  expanded: new Set(),
  lib: [],
  libIds: 1, // saved papers count separately: the results restart at 1 on every search
  back: [], // result lists to return to after following citations
  seedTitle: "",
  exportScope: "shown",
  announceOnDone: false,
};

let idx = { doi: new Map(), arxiv: new Map(), title: new Map() };

function indexPaper(p) {
  if (p.doi) idx.doi.set(p.doi.toLowerCase(), p);
  if (p.arxivId) idx.arxiv.set(p.arxivId, p);
  const tk = keyOf(p);
  if (tk.length >= 12) {
    if (!idx.title.has(tk)) idx.title.set(tk, []);
    if (!idx.title.get(tk).includes(p)) idx.title.get(tk).push(p);
  }
}

function addPaper(p) {
  const cands = [
    p.doi && idx.doi.get(p.doi.toLowerCase()),
    p.arxivId && idx.arxiv.get(p.arxivId),
    ...(idx.title.get(keyOf(p)) || []),
  ].filter((c) => c && !c.gone && sameWork(c, p));
  const hit = cands[0];
  if (hit) {
    mergeInto(hit, p);
    // The new record can tie two listed ones together (one had only the DOI,
    // the other only the arXiv id). Fold them, whatever order they came in.
    for (const c of new Set(cands)) {
      if (c === hit || !sameWork(hit, c)) continue;
      mergeInto(hit, c);
      c.gone = true;
      S.papers = S.papers.filter((q) => q !== c);
      if (S.selected.delete(c.id)) S.selected.add(hit.id);
      for (const m of [idx.doi, idx.arxiv]) for (const [k, v] of m) if (v === c) m.set(k, hit);
    }
    indexPaper(hit);
    return;
  }
  p.id = S.idc++;
  S.papers.push(p);
  indexPaper(p);
}

function findSaved(p) {
  return S.lib.find((q) => q === p || sameWork(q, p));
}

/* ------------------------------------------------------------------ */
/* Search                                                             */
/* ------------------------------------------------------------------ */

function readForm() {
  return {
    q: $("search-query").value.trim(),
    src: $("source").value,
    from: $("year-from").value.trim(),
    to: $("year-to").value.trim(),
  };
}

function showFormError(msg) {
  const el = $("pf-form-error");
  el.textContent = msg || "";
  el.hidden = !msg;
}

function validate(f) {
  if (!f.q) return "Type a topic, title, author, DOI or arXiv id to search.";
  const y1 = f.from ? parseInt(f.from, 10) : null;
  const y2 = f.to ? parseInt(f.to, 10) : null;
  if ((f.from && !(y1 >= 1500 && y1 <= 2100)) || (f.to && !(y2 >= 1500 && y2 <= 2100)))
    return "Years must be between 1500 and 2100.";
  if (y1 && y2 && y1 > y2) return "Year from must not be later than year to.";
  return "";
}

function startSearch(f) {
  const err = validate(f);
  showFormError(err);
  if (err) {
    const el = $(f.q ? "year-from" : "search-query");
    el.focus();
    shake(el);
    return;
  }
  S.run.controller.abort();
  S.run = { controller: new AbortController(), inflight: 0, stopped: false };
  Object.assign(S, { q: f.q, src: f.src, from: f.from, to: f.to, searched: true });
  S.lookup = detectLookup(f.q);
  if (!isGraph(S.lookup)) S.back = [];
  S.seedTitle = f.title || "";
  S.sources = S.lookup ? LOOKUP_SOURCES[S.lookup.kind] : f.src === "all" ? ALL_SOURCES : [f.src];
  S.size = !S.lookup && f.src === "all" ? 10 : 25;
  S.per = {};
  for (const k of S.sources) S.per[k] = { status: "idle", count: 0, total: null, next: 0, hasMore: false, error: "", viaProxy: false };
  S.papers = [];
  S.idc = 1;
  idx = { doi: new Map(), arxiv: new Map(), title: new Map() };
  S.selected.clear();
  S.expanded = new Set();
  S.filters.off.clear();
  S.announceOnDone = true;
  S.tab = "results";
  rememberSearch(f);
  writeUrl();
  for (const k of S.sources) runSource(k, 0);
  rows.clear();
  render();
  // On a phone the results start below the screen, so go to them.
  const top = $("results-container").getBoundingClientRect().top;
  if (f.user && top > innerHeight * 0.6) {
    document.activeElement?.blur?.();
    $("results-container").scrollIntoView({ block: "start" });
  }
}

/* Follow a paper's citations, keeping the current results to come back to. */
function followGraph(p, kind) {
  const id = p.doi || (p.arxivId ? `arXiv:${p.arxivId}` : "");
  if (!id) return;
  const { q, src, from, to, size, lookup, sources, per, papers, idc, expanded, tab, seedTitle } = S;
  for (const k of sources) if (per[k].status === "loading") per[k].status = "cancelled";
  const back = [
    ...S.back,
    { q, src, from, to, size, lookup, sources, per, papers, idc, expanded, tab, seedTitle, searched: S.searched, idx, off: new Set(S.filters.off), at: p.id },
  ];
  const f = { q: `${kind}:${id}`, src: "all", from: "", to: "", title: p.title };
  history.pushState({ depth: back.length }, "", location.href);
  fillForm(f);
  startSearch(f);
  S.back = back;
  render();
  const bar = $("pf-trail");
  bar.focus({ preventScroll: true });
  if (bar.getBoundingClientRect().top < 72 || bar.getBoundingClientRect().top > innerHeight * 0.6)
    $("results-container").scrollIntoView({ block: "start" });
}

function goBack() {
  const { idx: i, off, at, ...was } = S.back.pop();
  S.run.controller.abort();
  S.run = { controller: new AbortController(), inflight: 0, stopped: false };
  Object.assign(S, was);
  idx = i;
  S.filters.off = off;
  S.selected.clear();
  S.exportScope = S.tab === "saved" ? "saved" : "shown";
  S.announceOnDone = false;
  fillForm(S);
  writeUrl();
  rows.clear();
  render();
  enter($("results-list").children, { y: 0, x: -14, stagger: 14 });
  const row = $("results-list").querySelector(`[data-id="${at}"]`);
  row?.scrollIntoView({ block: "center" });
  row?.querySelector("a, button")?.focus({ preventScroll: true });
  announce(`Back to ${plural(baseList().length, "paper")}.`);
}

async function runSource(key, page) {
  if (S.run.stopped) S.run = { controller: new AbortController(), inflight: 0, stopped: false };
  const run = S.run;
  const st = S.per[key];
  st.status = "loading";
  st.error = "";
  run.inflight++;
  scheduleRender();
  const ctx = {
    q: S.q,
    from: S.from,
    to: S.to,
    page,
    size: S.size,
    signal: run.controller.signal,
    lookup: S.lookup,
    viaProxy: false,
  };
  try {
    const { items, total, more } = await RUNNERS[key](ctx);
    if (run !== S.run || run.stopped) return;
    items.forEach(addPaper);
    st.count += items.length;
    st.total = total;
    st.next = page + 1;
    st.viaProxy = st.viaProxy || ctx.viaProxy;
    if (ctx.seedTitle && !S.seedTitle) S.seedTitle = ctx.seedTitle;
    st.hasMore =
      (!S.lookup || isGraph(S.lookup)) &&
      (more ?? items.length >= S.size) &&
      (total == null || st.next * S.size < total) &&
      st.next < MAX_PAGES;
    st.status = "ok";
  } catch (e) {
    if (run !== S.run || run.stopped) return;
    st.status = "error";
    st.error = e.message || "failed";
  }
  run.inflight--;
  if (run.inflight === 0) finishRun();
  scheduleRender();
}

function finishRun() {
  if (!S.announceOnDone) return;
  S.announceOnDone = false;
  const ok = S.sources.filter((k) => S.per[k].status === "ok").length;
  const bad = S.sources.filter((k) => S.per[k].status === "error").length;
  let msg = `${plural(S.papers.length, "paper")} from ${plural(ok, "source")}.`;
  if (bad) msg += ` ${plural(bad, "source")} failed.`;
  announce(msg);
}

const busy = () => S.run.inflight > 0;

function loadMore() {
  if (busy()) return;
  S.run.more = true;
  S.announceOnDone = true;
  for (const k of S.sources) if (S.per[k].hasMore && S.per[k].status === "ok") runSource(k, S.per[k].next);
}

function retrySource(key) {
  S.announceOnDone = true;
  S.run.more = false;
  runSource(key, S.per[key].next);
}

function stopSearch() {
  const run = S.run;
  run.controller.abort();
  run.stopped = true;
  run.inflight = 0;
  for (const k of S.sources) if (S.per[k].status === "loading") S.per[k].status = "cancelled";
  S.announceOnDone = false;
  announce("Search stopped.");
  render();
}

function writeUrl() {
  const u = new URL(location.href);
  u.search = "";
  if (S.searched) {
    u.searchParams.set("q", S.q);
    if (S.src !== "all") u.searchParams.set("src", S.src);
    if (S.from) u.searchParams.set("from", S.from);
    if (S.to) u.searchParams.set("to", S.to);
  }
  if (S.sort !== "relevance") u.searchParams.set("sort", S.sort);
  history.replaceState(history.state, "", u);
}

/* ------------------------------------------------------------------ */
/* Recent searches and library                                        */
/* ------------------------------------------------------------------ */

function rememberSearch(f) {
  const list = (store(RECENT_KEY) || []).filter(
    (r) => !(r.q === f.q && r.src === f.src && r.from === f.from && r.to === f.to),
  );
  list.unshift({ q: f.q, src: f.src, from: f.from, to: f.to, title: f.title || undefined });
  store(RECENT_KEY, list.slice(0, 8));
  renderRecent();
}

function renderRecent() {
  const list = store(RECENT_KEY) || [];
  const box = $("pf-recent-list");
  box.replaceChildren(
    ...list.map((r) =>
      h(
        "button",
        {
          type: "button",
          class: "pf-chip",
          title: `${r.q}${r.src !== "all" ? ` (${LABELS[r.src] || r.src})` : ""}${r.from || r.to ? ` ${r.from || ""}-${r.to || ""}` : ""}`,
          dataset: { recent: JSON.stringify(r) },
        },
        r.title && isGraph(detectLookup(r.q)) ? `${/^cites/i.test(r.q) ? "Cites" : "References of"}: ${r.title}` : r.q,
      ),
    ),
  );
  $("pf-recent").hidden = list.length === 0;
}

function revive(r) {
  if (!r || typeof r !== "object" || !r.title) return null;
  const p = mk({ ...r, source: "", citations: r.citations ?? NaN });
  p.sources = Array.isArray(r.sources) ? r.sources.filter((s) => LABELS[s]) : [];
  p.savedAt = Number.isFinite(r.savedAt) ? r.savedAt : Date.now();
  p.type = r.type && (TYPE_LABELS[r.type] || r.type === "misc") ? r.type : "misc";
  p.id = `lib${S.libIds++}`;
  return p;
}

function persistLib() {
  const slim = S.lib.map(({ id, ranks, ...rest }) => rest);
  if (!store(LIB_KEY, slim)) toast("Could not save the list: browser storage is full or blocked.");
}

function toggleSave(p) {
  const existing = findSaved(p);
  if (existing) {
    S.lib = S.lib.filter((q) => q !== existing);
    toast("Removed from saved list");
  } else {
    const copy = revive({ ...p, savedAt: Date.now(), citations: p.citations ?? NaN });
    S.lib.unshift(copy);
    toast("Saved to your list");
  }
  persistLib();
}

const readLib = () => (store(LIB_KEY) || []).map(revive).filter(Boolean);

/* ------------------------------------------------------------------ */
/* Filtering, sorting                                                 */
/* ------------------------------------------------------------------ */

const splitTerms = (s) =>
  String(s || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

function filterList(base) {
  const f = S.filters;
  const terms = splitTerms(f.text);
  return base.filter((p) => {
    if (S.tab === "results" && f.off.size && p.sources.every((s) => f.off.has(s))) return false;
    if (f.oa && !(p.oa === true || p.pdfUrl)) return false;
    if (f.abs && !p.abstract) return false;
    if (f.cit > 0 && (p.citations ?? 0) < f.cit) return false;
    if (terms.length) {
      const hay = `${p.title} ${p.authors.join(" ")} ${p.venue} ${p.abstract}`.toLowerCase();
      if (!terms.every((t) => hay.includes(t))) return false;
    }
    return true;
  });
}

function sortList(list) {
  const out = [...list];
  switch (S.sort) {
    case "year-desc":
      out.sort((a, b) => (b.year ?? -1) - (a.year ?? -1) || score(b) - score(a));
      break;
    case "year-asc":
      out.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999) || score(b) - score(a));
      break;
    case "citations":
      out.sort((a, b) => (b.citations ?? -1) - (a.citations ?? -1) || score(b) - score(a));
      break;
    case "title":
      out.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
      break;
    default:
      if (S.tab === "saved") out.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
      else out.sort((a, b) => score(b) - score(a) || (b.citations ?? -1) - (a.citations ?? -1));
  }
  return out;
}

const baseList = () => (S.tab === "saved" ? S.lib : S.papers);
const shownList = () => sortList(filterList(baseList()));
const filtersActive = () => {
  const f = S.filters;
  return f.oa || f.abs || f.cit > 0 || f.text.trim() !== "" || (S.tab === "results" && f.off.size > 0);
};

/* ------------------------------------------------------------------ */
/* Citation formats                                                   */
/* ------------------------------------------------------------------ */

const PARTICLES = new Set(["van", "von", "de", "der", "den", "del", "della", "di", "da", "dos", "du", "la", "le", "ter", "bin", "al"]);

function familyGiven(name) {
  const s = String(name || "").trim();
  if (!s) return { family: "", given: "" };
  if (s.includes(",")) {
    const [family, ...rest] = s.split(",");
    return { family: family.trim(), given: rest.join(",").trim() };
  }
  const parts = s.split(/\s+/);
  if (parts.length === 1) return { family: s, given: "" };
  let i = parts.length - 1;
  while (i > 1 && PARTICLES.has(parts[i - 1].toLowerCase())) i--;
  return { family: parts.slice(i).join(" "), given: parts.slice(0, i).join(" ") };
}

const initials = (given) =>
  given
    .split(/[\s.]+/)
    .filter(Boolean)
    .map((g) => (g.includes("-") ? g.split("-").map((x) => x[0]?.toUpperCase() + ".").join("-") : g[0].toUpperCase() + "."))
    .join(" ");

const ascii = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");

const STOP_TITLE = new Set(["a", "an", "the", "on", "of", "for", "and", "in", "to", "with", "from", "by", "at", "is", "are"]);

function bibKey(p, used) {
  const fam = ascii(familyGiven(p.authors[0] || "").family)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
  const word = ascii(p.title)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .find((w) => w && !STOP_TITLE.has(w));
  let base = `${fam || "paper"}${p.year || ""}${word || ""}`;
  let key = base;
  for (let n = 0; used.has(key); n++) key = base + String.fromCharCode(97 + (n % 26)) + (n >= 26 ? n : "");
  used.add(key);
  return key;
}

const balanced = (s) => {
  let d = 0;
  for (const c of s) {
    if (c === "{") d++;
    else if (c === "}" && --d < 0) return false;
  }
  return d === 0;
};

function bibEscape(s) {
  let t = String(s);
  if (!balanced(t)) t = t.replace(/[{}]/g, "");
  return t.replace(/\\?([&%#_])/g, (m, c) => (m[0] === "\\" ? m : `\\${c}`));
}

function toBibtex(list) {
  const used = new Set();
  return (
    list
      .map((p) => {
        const type =
          {
            article: "article",
            inproceedings: "inproceedings",
            incollection: "incollection",
            book: "book",
            thesis: "phdthesis",
            report: "techreport",
          }[p.type] || "misc";
        const f = [];
        const add = (k, v, raw) => v && f.push(`  ${k} = {${raw ? v : bibEscape(v)}}`);
        add("title", `{${bibEscape(p.title)}}`, true);
        add(
          "author",
          p.authors
            .map((a) => {
              const n = familyGiven(a);
              return n.given ? `${n.family}, ${n.given}` : n.family;
            })
            .join(" and "),
        );
        add("year", p.year && String(p.year), true);
        if (p.venue) {
          if (type === "article") add("journal", p.venue);
          else if (type === "inproceedings" || type === "incollection") add("booktitle", p.venue);
          else if (type === "phdthesis") add("school", p.venue);
          else if (type === "techreport") add("institution", p.venue);
          else add("howpublished", p.venue);
        }
        if (p.arxivId) {
          add("eprint", p.arxivId, true);
          add("archiveprefix", "arXiv", true);
        }
        add("doi", p.doi, true);
        if (!p.doi) add("url", linkOf(p), true);
        add("abstract", p.abstract);
        return `@${type}{${bibKey(p, used)},\n${f.join(",\n")}\n}`;
      })
      .join("\n\n") + "\n"
  );
}

function toRis(list) {
  const ty = { article: "JOUR", inproceedings: "CPAPER", incollection: "CHAP", book: "BOOK", thesis: "THES", preprint: "UNPB", report: "RPRT" };
  return (
    list
      .map((p) => {
        const L = [];
        const add = (k, v) => v && L.push(`${k}  - ${v}`);
        add("TY", ty[p.type] || "GEN");
        add("TI", p.title);
        for (const a of p.authors) {
          const n = familyGiven(a);
          add("AU", n.given ? `${n.family}, ${n.given}` : n.family);
        }
        add("PY", p.year && String(p.year));
        add(p.type === "article" ? "JO" : "T2", p.venue);
        add("AB", p.abstract);
        add("DO", p.doi);
        add("UR", linkOf(p));
        add("L1", p.pdfUrl);
        L.push("ER  - ");
        return L.join("\r\n");
      })
      .join("\r\n\r\n") + "\r\n"
  );
}

function toCsv(list) {
  const cols = ["title", "authors", "year", "venue", "type", "citations", "doi", "arxiv_id", "url", "pdf_url", "open_access", "sources", "abstract"];
  const q = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = list.map((p) =>
    [
      p.title,
      p.authors.join("; "),
      p.year,
      p.venue,
      p.type,
      p.citations,
      p.doi,
      p.arxivId,
      linkOf(p),
      p.pdfUrl,
      p.oa === true ? "yes" : p.oa === false ? "no" : "",
      p.sources.map((s) => LABELS[s]).join("; "),
      p.abstract,
    ]
      .map(q)
      .join(","),
  );
  return "﻿" + [cols.join(","), ...rows].join("\r\n") + "\r\n";
}

function toJson(list) {
  return JSON.stringify(
    list.map((p) => ({
      title: p.title,
      authors: p.authors,
      year: p.year,
      venue: p.venue,
      type: p.type,
      citations: p.citations,
      doi: p.doi,
      arxivId: p.arxivId,
      url: linkOf(p),
      pdfUrl: p.pdfUrl,
      openAccess: p.oa,
      sources: p.sources,
      abstract: p.abstract,
    })),
    null,
    2,
  );
}

function plainCitation(p) {
  const names = p.authors.map((a) => {
    const n = familyGiven(a);
    return n.given ? `${n.family}, ${initials(n.given)}` : n.family;
  });
  let who = "";
  if (names.length === 1) who = names[0];
  else if (names.length > 1 && names.length <= 20) who = `${names.slice(0, -1).join(", ")}, & ${names[names.length - 1]}`;
  else if (names.length > 20) who = `${names.slice(0, 19).join(", ")}, ... ${names[names.length - 1]}`;
  const parts = [];
  if (who) parts.push(who);
  parts.push(`(${p.year || "n.d."}).`);
  parts.push(/[.?!]$/.test(p.title) ? p.title : `${p.title}.`);
  if (p.venue) parts.push(`${p.venue}.`);
  const link = p.doi ? `https://doi.org/${p.doi}` : p.arxivId ? `https://arxiv.org/abs/${p.arxivId}` : linkOf(p);
  if (link) parts.push(link);
  return parts.join(" ");
}

const FORMATS = {
  bibtex: { build: toBibtex, mime: "application/x-bibtex", ext: "bib" },
  ris: { build: toRis, mime: "application/x-research-info-systems", ext: "ris" },
  csv: { build: toCsv, mime: "text/csv", ext: "csv" },
  json: { build: toJson, mime: "application/json", ext: "json" },
};

function exportList() {
  const scope = $("export-scope").value;
  if (scope === "selected") return sortList(baseList().filter((p) => S.selected.has(p.id)));
  if (scope === "saved") return S.lib;
  return shownList();
}

function downloadExport() {
  const list = exportList();
  if (!list.length) return toast("Nothing to export in that selection.");
  const fmt = FORMATS[$("export-format").value];
  const slug = (S.q || "papers")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const a = h("a", {
    href: URL.createObjectURL(new Blob([fmt.build(list)], { type: `${fmt.mime};charset=utf-8` })),
    download: `papers-${slug || "list"}.${fmt.ext}`,
  });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast(`Downloaded ${plural(list.length, "paper")}`);
}

function copyExport() {
  const list = exportList();
  if (!list.length) return toast("Nothing to copy in that selection.");
  copyText(FORMATS[$("export-format").value].build(list), `Copied ${plural(list.length, "paper")}`);
}

/* ------------------------------------------------------------------ */
/* Rendering                                                          */
/* ------------------------------------------------------------------ */

let raf = 0;
function scheduleRender() {
  if (!raf)
    raf = requestAnimationFrame(() => {
      raf = 0;
      renderStatus();
      renderBar();
      arrive();
    });
}

function render() {
  renderStatus();
  renderBar();
  renderList();
}

/** Re-sort or re-filter: the papers travel to their new places. */
const travel = () => flip(() => $("results-list").children, render);

/** Results came in: new papers arrive, merged ones are marked, and the paper being read stays put. */
function arrive() {
  const list = $("results-list");
  const from = new Map([...rows].map(([id, r]) => [id, r.sources]));
  const reading = list.getBoundingClientRect().top < 0 ? [...list.children].find((el) => el.getBoundingClientRect().bottom > 90) : null;
  const was = reading?.getBoundingClientRect().top;
  flip(
    () => list.children,
    () => {
      renderList();
      if (reading?.isConnected) scrollBy({ top: reading.getBoundingClientRect().top - was, behavior: "instant" });
    },
  );
  flash([...rows].filter(([id, r]) => r.sources > (from.get(id) ?? Infinity)).map(([, r]) => r.node.querySelector(".pf-tags")));
}

/**
 * Put `items` ({ key, sig, make }) into `parent`, keeping every node whose
 * content has not changed, so focus, selection and scroll position survive.
 */
function reconcile(parent, items, cache) {
  const keep = new Set();
  const active = document.activeElement;
  const inside = active && active !== document.body && parent.contains(active) ? active : null;
  const spot = inside && [inside.closest("[data-key]")?.dataset.key, inside.dataset.act || inside.dataset.src || inside.getAttribute("href")];
  let at = parent.firstChild;
  for (const it of items) {
    keep.add(it.key);
    let c = cache.get(it.key);
    if (!c || c.sig !== it.sig) {
      const node = it.make();
      node.dataset.key = it.key;
      if (c?.node.parentNode === parent) {
        if (at === c.node) at = node;
        c.node.replaceWith(node);
      }
      cache.set(it.key, (c = { node, sig: it.sig }));
    }
    Object.assign(c, it.extra);
    if (c.node === at) at = at.nextSibling;
    else parent.insertBefore(c.node, at);
  }
  while (at) {
    const next = at.nextSibling;
    at.remove();
    at = next;
  }
  for (const k of [...cache.keys()]) if (!keep.has(k)) cache.delete(k);
  if (inside && document.activeElement !== inside) {
    const row = inside.isConnected ? null : cache.get(spot[0])?.node;
    const back = inside.isConnected
      ? inside
      : row && [...row.querySelectorAll("a, button, input")].find((e) => [e.dataset.act, e.dataset.src, e.getAttribute("href")].includes(spot[1]));
    back?.focus({ preventScroll: true });
  }
}

const rows = new Map(); // paper key -> { node, sig, sources }
const chips = new Map(); // source key -> { node, sig }

const STAR =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>';

function renderStatus() {
  const box = $("pf-sources");
  const show = S.searched && S.tab === "results";
  box.hidden = !show;
  if (!show) return;
  const kids = [];
  const fails = [];
  const answered = [];
  for (const k of S.sources) {
    const st = S.per[k];
    const name = LABELS[k];
    const add = (to, sig, make) => {
      if (chips.has(k) && chips.get(k).sig !== sig && !sig.startsWith("wait")) answered.push(k);
      to.push({ key: k, sig, make });
    };
    if (st.status === "error" || st.status === "cancelled") {
      add(fails, `fail|${st.status}|${st.error}`, () =>
        h(
          "p",
          { class: "pf-fail" },
          st.status === "cancelled" ? `${name}: stopped.` : `${name} failed: ${st.error.replace(/\.$/, "")}.`,
          h("button", { type: "button", class: "pf-link", dataset: { retry: k, act: "retry" }, "aria-label": `Retry ${name}` }, "Retry"),
        ),
      );
    } else if (st.status === "loading" || st.status === "idle") {
      add(kids, "wait", () => h("span", { class: "pf-src is-wait" }, `${name}: searching`));
    } else {
      const n = st.total != null && st.total > st.count ? `${st.count} of ${st.total.toLocaleString()}` : String(st.count);
      add(kids, `ok|${n}|${st.viaProxy}`, () =>
        h(
          "label",
          { class: "pf-src", title: k === "arxiv" ? "Results come from OpenAlex's copy of arXiv" : st.viaProxy ? "Retried through a public CORS proxy" : null },
          h("input", { type: "checkbox", checked: !S.filters.off.has(k), dataset: { src: k } }),
          name,
          h("span", { class: "pf-n" }, n),
        ),
      );
    }
  }
  reconcile(box, [...kids, ...fails], chips);
  for (const cb of box.querySelectorAll("[data-src]")) cb.checked = !S.filters.off.has(cb.dataset.src);
  enter(answered.map((k) => chips.get(k).node), { y: 6, duration: 280 });
}

function renderTrail() {
  const box = $("pf-trail");
  const show = S.searched && S.tab === "results" && isGraph(S.lookup);
  box.hidden = !show;
  if (!show) return;
  const { kind, value, of } = S.lookup;
  const seed = S.seedTitle || (of === "arxiv" ? `arXiv ${value}` : value);
  const link = of === "doi" ? `https://doi.org/${encPath(value)}` : of === "arxiv" ? `https://arxiv.org/abs/${value}` : `https://openalex.org/${value}`;
  const last = S.back[S.back.length - 1];
  const from = last && (last.tab === "saved" ? "your saved list" : isGraph(last.lookup) ? "the previous list" : last.q ? `results for ${last.q}` : "the previous list");
  const sig = `${S.lookup.kind}|${value}|${seed}|${from || ""}`;
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  box.replaceChildren(
    h("p", null, kind === "cites" ? "Papers that cite " : "References of ", h("a", { href: link, target: "_blank", rel: "noopener noreferrer" }, seed)),
    from ? h("button", { type: "button", class: "pf-link", id: "pf-back" }, `Back to ${from}`) : "",
  );
}

function renderBar() {
  const saved = S.tab === "saved";
  $("tab-results").setAttribute("aria-selected", String(!saved));
  $("tab-saved").setAttribute("aria-selected", String(saved));
  $("tab-results").tabIndex = saved ? -1 : 0;
  $("tab-saved").tabIndex = saved ? 0 : -1;
  $("results-list").setAttribute("aria-labelledby", saved ? "tab-saved" : "tab-results");
  renderTrail();
  roll($("count-results"), S.papers.length);
  roll($("count-saved"), S.lib.length);
  $("sort-by").options[0].textContent = saved ? "Recently saved" : "Relevance";
  $("sort-by").closest(".pf-sort").hidden = !saved && !S.searched;
  if ($("sort-by").value !== S.sort) $("sort-by").value = S.sort;

  const base = baseList();
  const shown = filterList(base);
  const hasAny = base.length > 0;
  $("pf-filters").hidden = !hasAny;
  $("pf-tools").hidden = !(hasAny || (!saved && busy()));
  $("pf-saved-tools").hidden = !saved;
  $("f-clear").hidden = !filtersActive();

  const parts = [];
  if (!saved && !S.searched) parts.push("No search yet");
  else if (!saved && busy() && !base.length) {
    const done = S.sources.filter((k) => S.per[k].status !== "loading" && S.per[k].status !== "idle").length;
    parts.push(`Searching, ${done} of ${S.sources.length} sources answered`);
  } else {
    parts.push(
      shown.length === base.length ? plural(base.length, "paper") : `${shown.length} of ${plural(base.length, "paper")} match the filters`,
    );
    if (!saved && S.run.inflight) parts.push("still searching");
  }
  if (S.selected.size) parts.push(`${S.selected.size} selected`);
  $("results-count").textContent = parts.join(", ");

  const scope = $("export-scope");
  if (S.selected.size && !S.prevSelected) S.exportScope = "selected";
  if (!S.selected.size && S.exportScope === "selected") S.exportScope = saved ? "saved" : "shown";
  S.prevSelected = S.selected.size;
  scope.options[0].textContent = `All shown (${shown.length})`;
  scope.options[1].textContent = `Selected (${S.selected.size})`;
  scope.options[1].disabled = S.selected.size === 0;
  scope.options[2].textContent = `Saved list (${S.lib.length})`;
  scope.value = S.exportScope;

  const sa = $("select-all");
  const selectedShown = shown.filter((p) => S.selected.has(p.id)).length;
  sa.checked = shown.length > 0 && selectedShown === shown.length;
  sa.indeterminate = selectedShown > 0 && selectedShown < shown.length;
  sa.disabled = shown.length === 0;

  const more = !saved && !busy() && S.sources.some((k) => S.per[k].hasMore && S.per[k].status === "ok");
  $("pf-more").hidden = !more;
  const loading = $("loading");
  if (!saved && S.run.inflight) {
    loading.style.display = "flex";
    $("loading-text").textContent = S.run.more ? "Loading more results" : "Searching papers";
  } else loading.style.display = "none";
}

function highlightFragment(text, re) {
  if (!re) return text;
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) frag.append(text.slice(last, m.index));
    frag.append(h("mark", null, m[0]));
    last = m.index + m[0].length;
  }
  if (last === 0) return text;
  if (last < text.length) frag.append(text.slice(last));
  return frag;
}

function termRegex() {
  const words = [...(S.lookup || S.tab === "saved" ? [] : splitTerms(S.q)), ...splitTerms(S.filters.text)]
    .map((w) => w.replace(/^["'(]+|["')]+$/g, ""))
    .filter((w) => w.length >= 3 && !/^(and|the|for|with|not|from)$/.test(w))
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return words.length ? new RegExp(`(?:${[...new Set(words)].join("|")})`, "gi") : null;
}

function paperRow(p, re) {
  const saved = !!findSaved(p);
  const url = linkOf(p);
  const expanded = S.expanded.has(p.id);
  const absId = `abs-${p.id}`;

  const names = p.authors.slice(0, 8).join(", ");
  const authors = p.authors.length
    ? h("p", { class: "pf-authors" }, names + (p.authors.length > 8 ? ` and ${p.authors.length - 8} more` : ""))
    : h("p", { class: "pf-authors is-unknown" }, "Authors not listed");

  const meta = h("p", { class: "pf-meta" });
  if (p.year) meta.append(h("span", null, String(p.year)));
  if (p.venue) meta.append(h("span", { class: "pf-venue" }, p.venue));
  if (p.citations != null)
    meta.append(h("span", { title: "Highest count reported by the sources that found this paper" }, `${p.citations.toLocaleString()} ${p.citations === 1 ? "citation" : "citations"}`));
  if (p.doi) meta.append(h("a", { href: `https://doi.org/${encPath(p.doi)}`, target: "_blank", rel: "noopener noreferrer" }, `DOI ${p.doi}`));
  if (p.arxivId)
    meta.append(h("a", { href: `https://arxiv.org/abs/${p.arxivId}`, target: "_blank", rel: "noopener noreferrer" }, `arXiv ${p.arxivId}`));

  const tags = h("p", { class: "pf-tags" });
  if (TYPE_LABELS[p.type] && p.type !== "article") tags.append(h("span", { class: "tag" }, TYPE_LABELS[p.type]));
  if (p.oa === true) tags.append(h("span", { class: "tag" }, "Open access"));
  if (p.sources.length) tags.append(h("span", null, `Found in ${p.sources.map((s) => LABELS[s]).join(", ")}`));

  const abstract = p.abstract
    ? h("p", { class: `pf-abstract${expanded ? "" : " is-clamped"}`, id: absId }, highlightFragment(p.abstract, re))
    : h("p", { class: "pf-abstract is-missing", id: absId }, "No abstract available from the sources that found this paper.");
  const toggle = p.abstract
    ? h(
        "button",
        {
          type: "button",
          class: "pf-link pf-toggle",
          "aria-expanded": String(expanded),
          "aria-controls": absId,
          hidden: !expanded,
          dataset: { act: "expand" },
        },
        expanded ? "Show less" : "Show full abstract",
      )
    : null;

  const save = h(
    "button",
    { type: "button", class: `pf-link pf-save${saved ? " is-saved" : ""}`, dataset: { act: "save" } },
    h("span", { class: "pf-save-label" }, saved ? "Saved" : "Save"),
  );
  save.insertAdjacentHTML("afterbegin", STAR);

  return h(
    "article",
    { class: "pf-paper", dataset: { id: p.id } },
    h(
      "label",
      { class: "pf-pick" },
      h("input", {
        type: "checkbox",
        checked: S.selected.has(p.id),
        "aria-label": `Select for export: ${p.title.slice(0, 90)}`,
        dataset: { act: "pick" },
      }),
    ),
    h(
      "div",
      { class: "pf-body" },
      h(
        "h3",
        { class: "pf-title" },
        url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, highlightFragment(p.title, re)) : highlightFragment(p.title, re),
      ),
      authors,
      meta,
      abstract,
      toggle,
      tags,
      h(
        "div",
        { class: "pf-actions" },
        save,
        p.pdfUrl && h("a", { class: "pf-link", href: p.pdfUrl, target: "_blank", rel: "noopener noreferrer" }, "Open PDF"),
        (p.doi || p.arxivId) && [
          h("button", { type: "button", class: "pf-link", title: "List the papers that cite this one", dataset: { act: "cites" } }, "Cited by"),
          h("button", { type: "button", class: "pf-link", title: "List the papers this one cites", dataset: { act: "refs" } }, "References"),
        ],
        h("button", { type: "button", class: "pf-link", dataset: { act: "bib" } }, "Copy BibTeX"),
        h("button", { type: "button", class: "pf-link", dataset: { act: "cite" } }, "Copy citation"),
      ),
    ),
  );
}

function examples() {
  return h(
    "div",
    { class: "pf-examples" },
    ...["graph neural networks", "density functional theory", "10.1038/nature14539", "1706.03762"].map((q) =>
      h("button", { type: "button", class: "pf-chip", dataset: { example: q } }, q),
    ),
  );
}

function renderList() {
  const list = $("results-list");
  const saved = S.tab === "saved";
  const base = baseList();
  const shown = sortList(filterList(base));
  const re = termRegex();
  if (!shown.length) rows.clear(); // a message takes the place of the rows

  if (saved && base.length === 0) {
    list.replaceChildren(
      h(
        "div",
        { class: "pf-empty" },
        h("h3", null, "No saved papers yet"),
        h("p", null, "Use Save on any result to keep it here. The list stays in this browser, and you can export it as BibTeX, RIS, CSV or JSON."),
      ),
    );
    return;
  }
  if (!saved && !S.searched) {
    list.replaceChildren(
      h(
        "div",
        { class: "pf-empty" },
        h("h3", null, "Search to see papers"),
        h("p", null, "Type a topic, a title, an author, a DOI or an arXiv id. Results from every source are merged, and papers found by several sources are listed once."),
        h("p", null, "Try one of these:"),
        examples(),
      ),
    );
    return;
  }
  if (!saved && base.length === 0) {
    if (S.run.inflight) return list.replaceChildren();
    list.replaceChildren(noResults());
    return;
  }
  if (shown.length === 0) {
    list.replaceChildren(
      h(
        "div",
        { class: "pf-problem" },
        h("p", null, `No papers match the current filters (${plural(base.length, "paper")} are hidden).`),
        h("button", { type: "button", class: "pf-link", dataset: { act: "clear-filters" } }, "Clear filters"),
      ),
    );
    return;
  }
  if (!rows.size) list.replaceChildren(); // a message was showing
  reconcile(
    list,
    shown.map((p) => ({
      key: String(p.id),
      // Everything the row shows. A row is rebuilt only when one of these changes.
      sig: JSON.stringify([p.title, p.authors.length, p.year, p.venue, p.citations, p.doi, p.arxivId, p.type, p.oa, p.pdfUrl, p.abstract.length, p.sources, !!findSaved(p), S.selected.has(p.id), String(re)]),
      make: () => paperRow(p, re),
      extra: { sources: p.sources.length },
    })),
    rows,
  );
  fitToggles();
}

/** Offer "Show full abstract" only where the abstract is cut. Done before the
    next paint, or the rows would jump when the buttons appear. */
function fitToggles() {
  const cut = [...$("results-list").querySelectorAll(".pf-abstract.is-clamped")].map((a) => [a.nextElementSibling, a.scrollHeight <= a.clientHeight + 1]);
  for (const [btn, fits] of cut) if (btn?.classList.contains("pf-toggle")) btn.hidden = fits;
}

function noResults() {
  const failed = S.sources.filter((k) => S.per[k].status === "error");
  const allFailed = failed.length === S.sources.length;
  const box = h("div", { class: "pf-problem" });
  if (allFailed) {
    box.append(
      h("p", null, "None of the sources answered, so there is nothing to show. Check your connection, then retry."),
      h("button", { type: "button", class: "pf-link", dataset: { act: "retry-all" } }, "Retry all sources"),
    );
  } else if (isGraph(S.lookup)) {
    box.append(
      h("p", null, S.lookup.kind === "cites" ? "No papers that cite this one were found." : "No reference list was found for this paper."),
      h("p", null, "OpenAlex and Semantic Scholar hold these links. New papers, preprints and books are often missing from them."),
    );
  } else if (S.lookup) {
    box.append(
      h("p", null, `No record found for the ${S.lookup.kind === "doi" ? "DOI" : "arXiv id"} ${S.lookup.value}.`),
      h("button", { type: "button", class: "pf-link", dataset: { act: "as-text" } }, "Search for it as plain text instead"),
    );
  } else {
    box.append(h("p", null, `No papers found for "${S.q}"${S.from || S.to ? " in that year range" : ""}.`));
    box.append(h("ul", null, h("li", null, "Try fewer or broader words."), h("li", null, "Widen or clear the year range."), h("li", null, "Switch the source to All sources.")));
  }
  if (failed.length && !allFailed) box.append(h("p", null, `${failed.map((k) => LABELS[k]).join(" and ")} did not answer, so papers may be missing. Retry ${failed.length === 1 ? "it" : "them"} above.`));
  return box;
}

/* ------------------------------------------------------------------ */
/* Events                                                             */
/* ------------------------------------------------------------------ */

function paperById(id) {
  return [...S.papers, ...S.lib].find((p) => String(p.id) === String(id));
}

function setTab(tab) {
  if (S.tab === tab) return;
  S.tab = tab;
  S.selected.clear();
  S.exportScope = tab === "saved" ? "saved" : "shown";
  render();
  enter($("results-list").children, { y: 0, x: tab === "saved" ? 14 : -14, stagger: 14, duration: 300 });
}

function applyFilterInputs(e) {
  const f = S.filters;
  f.oa = $("f-oa").checked;
  f.abs = $("f-abs").checked;
  f.cit = Math.max(0, parseInt($("f-cit").value, 10) || 0);
  f.text = $("f-text").value;
  // Typing filters at once; a ticked box or a clear shows where the papers go.
  if (e?.type === "input") render();
  else travel();
}

function clearFilters() {
  $("f-oa").checked = false;
  $("f-abs").checked = false;
  $("f-cit").value = "";
  $("f-text").value = "";
  S.filters.off.clear();
  applyFilterInputs();
}

function importList(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(String(reader.result));
      const rows = Array.isArray(data) ? data : [];
      let added = 0;
      for (const r of rows) {
        const p = revive({ ...r, arxivId: r.arxivId, pdfUrl: r.pdfUrl, oa: r.oa ?? r.openAccess, citations: r.citations ?? NaN });
        if (p && !findSaved(p)) {
          S.lib.push(p);
          added++;
        }
      }
      persistLib();
      travel();
      toast(added ? `Imported ${plural(added, "paper")}` : "No new papers in that file");
    } catch {
      toast("That file is not a JSON list exported from this page.");
    }
  };
  reader.readAsText(file);
}

function wire() {
  $("pf-form").addEventListener("submit", (e) => {
    e.preventDefault();
    window.searchPapers();
  });
  $("search-query").addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (e.target.value) {
      e.target.value = "";
      showFormError("");
    } else e.target.blur();
  });
  document.addEventListener("keydown", (e) => {
    if (e.altKey && e.code === "KeyS" && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      $("search-query").focus();
      $("search-query").select();
    }
  });
  $("f-text").addEventListener("keydown", (e) => {
    if (e.key === "Escape" && e.target.value) {
      e.target.value = "";
      applyFilterInputs();
    }
  });
  $("sort-by").addEventListener("change", () => window.sortResults());
  for (const id of ["f-oa", "f-abs"]) $(id).addEventListener("change", applyFilterInputs);
  for (const id of ["f-cit", "f-text"]) $(id).addEventListener("input", applyFilterInputs);
  $("f-clear").addEventListener("click", clearFilters);

  $("tab-results").addEventListener("click", () => setTab("results"));
  $("tab-saved").addEventListener("click", () => setTab("saved"));
  $("tab-results").parentElement.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const next = e.key === "ArrowLeft" || e.key === "Home" ? "results" : "saved";
    setTab(next);
    $(`tab-${next}`).focus();
  });

  $("select-all").addEventListener("change", (e) => {
    const shown = shownList();
    if (e.target.checked) shown.forEach((p) => S.selected.add(p.id));
    else shown.forEach((p) => S.selected.delete(p.id));
    render();
  });
  $("export-scope").addEventListener("change", (e) => (S.exportScope = e.target.value));
  $("export-dl").addEventListener("click", downloadExport);
  $("export-copy").addEventListener("click", copyExport);
  $("load-more").addEventListener("click", loadMore);
  $("stop-btn").addEventListener("click", stopSearch);
  $("copy-link").addEventListener("click", () => {
    writeUrl();
    copyText(location.href, "Link copied");
  });
  $("clear-saved").addEventListener("click", () => {
    if (!S.lib.length) return toast("The saved list is already empty.");
    if (!confirm(`Remove all ${S.lib.length} saved papers from this browser?`)) return;
    S.lib = [];
    persistLib();
    S.selected.clear();
    render();
  });
  $("pf-trail").addEventListener("click", (e) => e.target.id === "pf-back" && history.back());
  addEventListener("popstate", (e) => {
    const depth = e.state?.depth || 0;
    if (S.back.length <= depth) return openFromUrl();
    while (S.back.length > depth + 1) S.back.pop();
    goBack();
  });
  // Saved papers may be added in another tab: take them in, so that neither tab
  // writes over the other's list.
  addEventListener("storage", (e) => {
    if (e.key !== LIB_KEY && e.key !== null) return;
    S.lib = readLib();
    if (S.tab === "saved") S.selected.clear();
    render();
  });
  let width = innerWidth;
  addEventListener("resize", () => {
    if (innerWidth !== width) fitToggles();
    width = innerWidth;
  });
  $("import-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) importList(file);
    e.target.value = "";
  });

  $("pf-recent").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-recent]");
    if (chip) {
      const r = JSON.parse(chip.dataset.recent);
      fillForm(r);
      startSearch(r);
    } else if (e.target.id === "pf-recent-clear") {
      store(RECENT_KEY, []);
      renderRecent();
    }
  });

  for (const [id, name] of [["key-openalex", "openalex"], ["key-s2", "s2"]]) {
    const el = $(id);
    el.value = getKey(name);
    el.addEventListener("change", () => {
      const keys = store(KEYS_KEY) || {};
      keys[name] = el.value.trim();
      store(KEYS_KEY, keys);
      toast(el.value.trim() ? "Key saved in this browser" : "Key removed");
    });
  }

  $("pf-sources").addEventListener("click", (e) => {
    const r = e.target.closest("[data-retry]");
    if (r) retrySource(r.dataset.retry);
  });
  $("pf-sources").addEventListener("change", (e) => {
    const k = e.target.dataset.src;
    if (!k) return;
    if (e.target.checked) S.filters.off.delete(k);
    else S.filters.off.add(k);
    travel();
  });

  const list = $("results-list");
  list.addEventListener("change", (e) => {
    if (e.target.dataset.act !== "pick") return;
    const id = e.target.closest(".pf-paper").dataset.id;
    const p = paperById(id);
    if (!p) return;
    if (e.target.checked) S.selected.add(p.id);
    else S.selected.delete(p.id);
    renderBar();
  });
  list.addEventListener("click", (e) => {
    const ex = e.target.closest("[data-example]");
    if (ex) {
      const f = { q: ex.dataset.example, src: "all", from: "", to: "" };
      fillForm(f);
      return startSearch(f);
    }
    const btn = e.target.closest("[data-act]");
    if (!btn || btn.tagName === "INPUT") return;
    if (btn.dataset.act === "clear-filters") return clearFilters();
    if (btn.dataset.act === "retry-all") {
      S.announceOnDone = true;
      S.run.more = false;
      return S.sources.forEach((k) => runSource(k, S.per[k].next));
    }
    if (btn.dataset.act === "as-text") {
      S.lookup = null;
      const f = readForm();
      f.q = `"${f.q}"`;
      $("search-query").value = f.q;
      return startSearch(f);
    }
    const row = btn.closest(".pf-paper");
    const p = row && paperById(row.dataset.id);
    if (!p) return;
    switch (btn.dataset.act) {
      case "expand": {
        const open = btn.getAttribute("aria-expanded") !== "true";
        if (open) S.expanded.add(p.id);
        else S.expanded.delete(p.id);
        btn.setAttribute("aria-expanded", String(open));
        btn.textContent = open ? "Show less" : "Show full abstract";
        row.querySelector(".pf-abstract").classList.toggle("is-clamped", !open);
        break;
      }
      case "save": {
        toggleSave(p);
        if (S.tab === "saved") {
          travel();
          $("results-count").tabIndex = -1;
          $("results-count").focus();
        } else {
          const now = !!findSaved(p);
          btn.classList.toggle("is-saved", now);
          btn.classList.toggle("is-new", now);
          btn.querySelector(".pf-save-label").textContent = now ? "Saved" : "Save";
          renderBar();
        }
        break;
      }
      case "cites":
      case "refs":
        followGraph(p, btn.dataset.act);
        break;
      case "bib":
        copyText(toBibtex([p]), "BibTeX copied");
        break;
      case "cite":
        copyText(plainCitation(p), "Citation copied");
        break;
    }
  });
}

function fillForm(f) {
  $("search-query").value = f.q || "";
  $("source").value = f.src || "all";
  $("year-from").value = f.from || "";
  $("year-to").value = f.to || "";
}

/* Globals kept from the earlier version of the page. */
window.searchPapers = function searchPapers() {
  startSearch({ ...readForm(), user: true });
};
window.sortResults = function sortResults() {
  S.sort = $("sort-by").value;
  writeUrl();
  travel();
};

function boot() {
  S.lib = readLib();
  wire();
  renderRecent();
  openFromUrl();
}

function openFromUrl() {
  const params = new URLSearchParams(location.search);
  const sort = params.get("sort");
  if (["relevance", "year-desc", "year-asc", "citations", "title"].includes(sort)) {
    S.sort = sort;
    $("sort-by").value = sort;
  }
  const f = {
    q: (params.get("q") || "").trim(),
    src: ALL_SOURCES.includes(params.get("src")) ? params.get("src") : "all",
    from: /^\d{4}$/.test(params.get("from") || "") ? params.get("from") : "",
    to: /^\d{4}$/.test(params.get("to") || "") ? params.get("to") : "",
  };
  fillForm(f);
  render();
  if (f.q) startSearch(f);
}

boot();
