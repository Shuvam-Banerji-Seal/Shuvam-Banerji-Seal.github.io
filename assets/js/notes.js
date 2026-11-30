/**
 * notes.js: the file browser on pages/notes.html.
 *
 * The notes live in one GitHub repository. This script shows its files grouped
 * by course, with search, a file-type filter and a semester filter.
 *
 * Data: /notes-index.json (a snapshot written by scripts/generate-notes-index.mjs)
 * is drawn first. When the snapshot is more than a few days old it is refreshed
 * from the GitHub trees API, if the browser can reach it. A good refresh is cached
 * for six hours, and a failed one (the unauthenticated limit is 60 requests an hour
 * per address) is remembered for fifteen minutes, so a reload never hammers the API
 * and a fresh snapshot costs no request at all.
 */

const REPO = "Shuvam-Banerji-Seal/My-Notes";
const BRANCH = "main";
const CACHE_KEY = "notes_tree_v1";
const CACHE_MS = 6 * 60 * 60 * 1000;
const FAIL_KEY = "notes_tree_fail_v1";
const FAIL_MS = 15 * 60 * 1000;
const FRESH_MS = 3 * 24 * 60 * 60 * 1000; // a snapshot younger than this is not refreshed
const API_TIMEOUT_MS = 8000;
const FIRST_ROWS = 40;

const $ = (sel, root = document) => root.querySelector(sel);

/* ---------- Files and courses ---------- */

// Keep in step with scripts/generate-notes-index.mjs.
const DROP_EXT = new Set(["aux", "bcf", "log", "nav", "out", "snm", "toc", "blg", "bbl", "xml", "lock", "", "doc#"]);
function keepFile(path) {
  if (path === "README.md") return false;
  if (("/" + path).includes("/.")) return false;
  const base = path.split("/").pop();
  const ext = base.includes(".") ? base.split(".").pop().toLowerCase() : "";
  return !DROP_EXT.has(ext);
}

const TYPES = [
  { id: "pdf", label: "PDF", ext: ["pdf"] },
  { id: "slides", label: "Slides", ext: ["ppt", "pptx"] },
  { id: "docs", label: "Documents", ext: ["doc", "docx", "md", "txt", "tex"] },
  { id: "code", label: "Code", ext: ["py", "c", "h", "ipynb", "js", "jsx", "css", "html"] },
  { id: "data", label: "Data", ext: ["csv", "asc", "dat", "xlsx", "json", "zip"] },
  { id: "images", label: "Images", ext: ["png", "jpg", "jpeg", "svg"] },
  { id: "video", label: "Video", ext: ["mp4"] },
];
const TYPE_BY_EXT = new Map(TYPES.flatMap((t) => t.ext.map((e) => [e, t])));
const OTHER = { id: "other", label: "Other" };

function fileInfo([path, size]) {
  const name = path.split("/").pop();
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  const type = TYPE_BY_EXT.get(ext) || OTHER;
  return { path, size, name, ext, type, hay: path.toLowerCase() };
}

const prettyTitle = (s) => s.replace(/_+/g, " ").trim();

// Folder names carry the course: CH4102__Advanced_Transition_Metal_Chemistry,
// sometimes under sem_7/ or sem_8/. The same code can appear in both places.
function groupCourses(files) {
  const courses = new Map();
  for (const f of files) {
    const parts = f.path.split("/");
    const sem = /^sem_(\d+)$/.exec(parts[0]);
    const folder = sem ? parts[1] : parts[0];
    if (!folder || parts.length < (sem ? 3 : 2)) continue; // loose root files
    const m = /^([A-Z]{2}\d{4})(?:__(.+))?$/.exec(folder);
    const key = m ? m[1] : folder;
    let c = courses.get(key);
    if (!c) {
      c = { key, code: m ? m[1] : "", title: "", semester: "", dirs: new Set(), files: [], size: 0 };
      courses.set(key, c);
    }
    if (m && m[2]) c.title = prettyTitle(m[2]);
    if (!m) c.title = prettyTitle(folder);
    if (sem) c.semester = sem[1];
    else if (!m) c.semester = "other";
    c.dirs.add(sem ? `${parts[0]}/${parts[1]}` : parts[0]);
    f.rest = parts.slice(sem ? 2 : 1).join("/");
    c.files.push(f);
    c.size += f.size;
  }
  for (const c of courses.values()) {
    c.files.sort((a, b) => a.rest.localeCompare(b.rest, undefined, { numeric: true }));
    c.hay = `${c.code} ${c.title}`.toLowerCase();
  }
  return [...courses.values()].sort((a, b) => semRank(b.semester) - semRank(a.semester) || a.key.localeCompare(b.key));
}

// Semester folders first (newest first), then courses outside them, then loose folders.
const semRank = (s) => (s === "other" ? -1 : Number(s || 0));

/* ---------- Loading ---------- */

async function loadSnapshot() {
  const res = await fetch("/notes-index.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(`snapshot ${res.status}`);
  const data = await res.json();
  return { files: data.files, label: `Snapshot from ${data.generated}.`, age: Date.now() - Date.parse(data.generated) };
}

function recentlyFailed() {
  try {
    const t = Number(sessionStorage.getItem(FAIL_KEY));
    return t > 0 && Date.now() - t < FAIL_MS;
  } catch (_) {
    return false;
  }
}

async function loadLive() {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (cached && Date.now() - cached.t < CACHE_MS) {
      return { files: cached.files, label: "Read from GitHub earlier today." };
    }
  } catch (_) {
    /* ignore a corrupt cache */
  }
  if (recentlyFailed()) throw new Error("github refresh failed recently");
  let tree;
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}/git/trees/${BRANCH}?recursive=1`, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`github ${res.status}`);
    tree = await res.json();
    if (tree.truncated) throw new Error("tree truncated");
  } catch (err) {
    try {
      sessionStorage.setItem(FAIL_KEY, String(Date.now()));
    } catch (_) {
      /* storage blocked: the next load will simply try again */
    }
    throw err;
  }
  const files = tree.tree
    .filter((t) => t.type === "blob" && keepFile(t.path))
    .map((t) => [t.path, t.size || 0]);
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), files }));
  } catch (_) {
    /* storage full or blocked: skip the cache */
  }
  return { files, label: "Read from GitHub just now." };
}

/* ---------- Formatting ---------- */

function fmtSize(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
const plural = (n, one, many = one + "s") => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const encPath = (p) => p.split("/").map(encodeURIComponent).join("/");
const blobUrl = (p) => `https://github.com/${REPO}/blob/${BRANCH}/${encPath(p)}`;
const rawUrl = (p) => `https://raw.githubusercontent.com/${REPO}/${BRANCH}/${encPath(p)}`;
const treeUrl = (p) => `https://github.com/${REPO}/tree/${BRANCH}/${encPath(p)}`;

/* ---------- Page ---------- */

const state = { courses: [], query: "", type: "all", semester: "all", label: "" };
const els = {};

function semesterLabel(s) {
  if (s === "other") return "Other folders";
  return s ? `Semester ${s}` : "Earlier courses";
}

function buildSemesterOptions() {
  const sems = [...new Set(state.courses.map((c) => c.semester))].sort((a, b) => semRank(b) - semRank(a));
  const prev = state.semester;
  els.semester.innerHTML =
    `<option value="all">All semesters</option>` +
    sems.map((s) => `<option value="${esc(s)}">${esc(semesterLabel(s))}</option>`).join("");
  els.semester.value = sems.includes(prev) || prev === "all" ? prev : "all";
  state.semester = els.semester.value;
}

function typeCounts() {
  const counts = new Map();
  for (const c of state.courses)
    if (state.semester === "all" || c.semester === state.semester)
      for (const f of c.files) counts.set(f.type.id, (counts.get(f.type.id) || 0) + 1);
  return counts;
}

function renderChips() {
  const counts = typeCounts();
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const chips = [{ id: "all", label: "All", n: total }, ...[...TYPES, OTHER].map((t) => ({ ...t, n: counts.get(t.id) || 0 }))];
  els.chips.innerHTML = chips
    .filter((c) => c.id === "all" || c.n > 0)
    .map(
      (c) =>
        `<button type="button" class="chip" data-type="${c.id}" aria-pressed="${state.type === c.id}">${esc(c.label)} <span class="chip-n">${c.n.toLocaleString()}</span></button>`,
    )
    .join("");
}

function matches(file, course, terms) {
  if (state.type !== "all" && file.type.id !== state.type) return false;
  return terms.every((t) => file.hay.includes(t) || course.hay.includes(t));
}

function fileRow(f) {
  const dir = f.rest.includes("/") ? f.rest.slice(0, f.rest.lastIndexOf("/") + 1) : "";
  return `<li class="file">
    <span class="tag file-type">${esc(f.type.label)}</span>
    <a class="file-name" href="${esc(blobUrl(f.path))}" target="_blank" rel="noopener">${dir ? `<span class="file-dir">${esc(dir)}</span>` : ""}${esc(f.name)}</a>
    <span class="file-size">${fmtSize(f.size)}</span>
    <a class="file-raw" href="${esc(rawUrl(f.path))}" target="_blank" rel="noopener" download="${esc(f.name)}" aria-label="Download ${esc(f.name)}">Download</a>
  </li>`;
}

function courseHtml(course, files, open) {
  const rows = files.slice(0, FIRST_ROWS).map(fileRow).join("");
  const more =
    files.length > FIRST_ROWS
      ? `<button type="button" class="show-all" data-course="${esc(course.key)}">Show all ${files.length.toLocaleString()} files</button>`
      : "";
  const size = files.reduce((a, f) => a + f.size, 0);
  const folders = [...course.dirs]
    .sort()
    .map((d) => `<a href="${esc(treeUrl(d))}" target="_blank" rel="noopener">${esc(d)}</a>`)
    .join(", ");
  return `<details class="course" id="course-${esc(course.key)}" data-course="${esc(course.key)}"${open ? " open" : ""}>
    <summary${course.code ? "" : ' class="no-code"'}>
      ${course.code ? `<span class="course-code">${esc(course.code)}</span>` : ""}
      <span class="course-title">${esc(course.title)}</span>
      <span class="course-meta">${plural(files.length, "file")}, ${fmtSize(size)}</span>
    </summary>
    <ul class="files">${rows}</ul>
    ${more}
    <p class="course-foot">Folder on GitHub: ${folders}</p>
  </details>`;
}

let visibleByCourse = new Map();

function render() {
  const terms = state.query.toLowerCase().split(/\s+/).filter(Boolean);
  const filtering = terms.length > 0 || state.type !== "all";
  visibleByCourse = new Map();
  let fileCount = 0;
  let html = "";
  let currentSem = null;
  let shownCourses = 0;
  const hashKey = decodeURIComponent(location.hash.replace(/^#course-/, ""));

  for (const course of state.courses) {
    if (state.semester !== "all" && course.semester !== state.semester) continue;
    const files = course.files.filter((f) => matches(f, course, terms));
    if (!files.length) continue;
    visibleByCourse.set(course.key, files);
    fileCount += files.length;
    shownCourses++;
    if (course.semester !== currentSem) {
      currentSem = course.semester;
      html += `<h2 class="sem-title">${esc(semesterLabel(currentSem))}</h2>`;
    }
    const open = (filtering && shownCourses <= 6) || course.key === hashKey;
    html += courseHtml(course, files, open);
  }

  els.list.innerHTML =
    html ||
    `<p class="empty">No files match${state.query ? ` "${esc(state.query.trim())}"` : ""}. Try fewer words, or pick All above.</p>`;

  const total = state.courses.reduce((n, c) => n + c.files.length, 0);
  const lead = filtering || state.semester !== "all"
    ? `${plural(fileCount, "file")} in ${plural(shownCourses, "course")} match.`
    : `${plural(total, "file")} in ${plural(state.courses.length, "course")}.`;
  els.status.textContent = `${lead} ${state.label}`.trim();
  renderChips();
}

function init() {
  els.search = $("#notes-search");
  els.chips = $("#notes-types");
  els.semester = $("#notes-semester");
  els.list = $("#notes-list");
  els.status = $("#notes-status");
  if (!els.list) return;

  let timer = 0;
  els.search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.query = els.search.value;
      sync();
      render();
    }, 100);
  });
  els.search.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && els.search.value) {
      els.search.value = "";
      state.query = "";
      sync();
      render();
    }
  });
  els.chips.addEventListener("click", (e) => {
    const b = e.target.closest("[data-type]");
    if (!b) return;
    state.type = b.dataset.type;
    sync();
    render();
    $(`[data-type="${state.type}"]`, els.chips)?.focus();
  });
  els.semester.addEventListener("change", () => {
    state.semester = els.semester.value;
    sync();
    render();
  });
  els.list.addEventListener("click", (e) => {
    const more = e.target.closest(".show-all");
    if (!more) return;
    const files = visibleByCourse.get(more.dataset.course) || [];
    $(".files", more.parentElement).innerHTML = files.map(fileRow).join("");
    more.remove();
  });

  // Share a search: ?q=spectroscopy&type=pdf&sem=8
  const url = new URL(location.href);
  state.query = url.searchParams.get("q") || "";
  state.type = url.searchParams.get("type") || "all";
  state.semester = url.searchParams.get("sem") || "all";
  els.search.value = state.query;
}

function sync() {
  const url = new URL(location.href);
  const set = (k, v, empty) => (v && v !== empty ? url.searchParams.set(k, v) : url.searchParams.delete(k));
  set("q", state.query.trim(), "");
  set("type", state.type, "all");
  set("sem", state.semester, "all");
  history.replaceState(null, "", url);
}

function setData({ files, label }) {
  state.courses = groupCourses(files.map(fileInfo));
  state.label = label;
  buildSemesterOptions();
  if (state.type !== "all" && !TYPES.concat(OTHER).some((t) => t.id === state.type)) state.type = "all";
  render();
}

async function main() {
  init();
  if (!els.list) return;
  els.list.setAttribute("aria-busy", "true");
  let snapshot = null;
  try {
    snapshot = await loadSnapshot();
    setData(snapshot);
    els.list.removeAttribute("aria-busy"); // the list is usable now; a refresh may follow
  } catch (_) {
    els.status.textContent = "Loading the file list from GitHub.";
  }
  try {
    // A recent snapshot is good enough: no request, no console noise, no rate limit.
    if (snapshot && snapshot.age < FRESH_MS) return;
    const live = await loadLive();
    if (!snapshot || live.files.length !== snapshot.files.length) setData(live);
    else {
      state.label = live.label;
      render();
    }
  } catch (_) {
    if (!snapshot) {
      els.list.innerHTML = `<p class="empty">The file list could not be loaded. Browse the files directly on <a href="https://github.com/${REPO}" target="_blank" rel="noopener">GitHub</a>.</p>`;
      els.status.textContent = "";
    }
  } finally {
    els.list.removeAttribute("aria-busy");
  }
}

main();
