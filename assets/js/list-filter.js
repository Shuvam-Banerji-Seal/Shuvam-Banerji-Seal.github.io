/**
 * list-filter.js: search, facet filters, optional sorting and URL state for a
 * static list of rows (research entries, projects, blog posts).
 *
 * The rows are real HTML, so the page reads fine without JavaScript; this
 * module only hides and reorders them. Hiding uses the `hidden` attribute.
 *
 *   import { listFilter } from "/assets/js/list-filter.js";
 *   listFilter({
 *     items: document.querySelectorAll("#list > li"),
 *     search: input,                       // <input type="search">
 *     facets: [{ el: select, attr: "year", param: "year" }],
 *     groupSelector: "section",            // hidden when none of its rows match
 *     status: element,                     // role="status" text
 *     noun: ["project", "projects"],
 *     clear: button,                       // "Clear filters", shown when filtering
 *     empty: element,                      // "nothing matches" message
 *     sort: { el: select, param: "sort", by: { stars: (a, b) => ... } },
 *   });
 *
 * A facet matches when its select is empty or the row's data-<attr> (a space
 * separated list, or one exact value with `exact: true`) contains the value. Search words are AND-ed and compared
 * without case or accents against the row text plus data-extra.
 */
import { flip } from "./motion-kit.js";

const fold = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export function listFilter(opts) {
  const {
    items,
    search,
    facets = [],
    groupSelector,
    status,
    noun = ["item", "items"],
    clear,
    empty,
    sort,
    onChange,
  } = opts;

  const rows = Array.from(items, (el, i) => ({
    el,
    i,
    parent: el.parentElement,
    text: fold(el.textContent + " " + (el.dataset.extra || "")),
    group: groupSelector ? el.closest(groupSelector) : null,
  }));
  const total = rows.length;
  const groups = groupSelector ? [...new Set(rows.map((r) => r.group).filter(Boolean))] : [];

  function writeUrl() {
    const p = new URLSearchParams();
    if (search && search.value.trim()) p.set("q", search.value.trim());
    for (const f of facets) if (f.el.value) p.set(f.param || f.attr, f.el.value);
    if (sort && sort.el.value && sort.el.value !== sort.default) p.set(sort.param || "sort", sort.el.value);
    const s = p.toString();
    try {
      history.replaceState(null, "", location.pathname + (s ? "?" + s : "") + location.hash);
    } catch (e) {
      /* file:// or sandboxed frames */
    }
  }

  function matches(r, words) {
    for (const f of facets) {
      const v = f.el.value;
      if (!v) continue;
      const have = r.el.dataset[f.attr] || "";
      // exact: the attribute holds one value that may contain spaces ("Jupyter Notebook")
      if (!(f.exact ? have === v : have.split(/\s+/).includes(v))) return false;
    }
    return words.every((w) => r.text.includes(w));
  }

  function apply(save = true) {
    // Rows slide to where the filter or sort puts them; the first pass, which
    // restores the state in the address, does not move anything.
    if (save) flip(rows.map((r) => r.el), () => update(save), { duration: 380 });
    else update(save);
  }

  function update(save) {
    const words = search ? fold(search.value).split(/\s+/).filter(Boolean) : [];
    if (sort) {
      // Unknown or default sort keeps the order the HTML came in.
      const cmp = sort.by[sort.el.value] || (() => 0);
      const byParent = new Map();
      for (const r of rows) (byParent.get(r.parent) || byParent.set(r.parent, []).get(r.parent)).push(r);
      for (const [parent, list] of byParent) {
        // A parent holding one row (a whole section) is left where it is.
        if (list.length < 2) continue;
        list.sort((a, b) => cmp(a.el, b.el) || a.i - b.i);
        parent.append(...list.map((r) => r.el));
      }
    }
    let shown = 0;
    for (const r of rows) {
      const ok = matches(r, words);
      r.el.hidden = !ok;
      if (ok) shown++;
    }
    for (const g of groups) g.hidden = !rows.some((r) => r.group === g && !r.el.hidden);
    const filtered = words.length > 0 || facets.some((f) => f.el.value);
    if (status) {
      status.textContent = !filtered
        ? `${total} ${total === 1 ? noun[0] : noun[1]}`
        : shown === 0
          ? `No ${noun[1]} match these filters`
          : `${shown} of ${total} ${total === 1 ? noun[0] : noun[1]}`;
    }
    if (clear) clear.hidden = !filtered;
    if (empty) empty.hidden = shown !== 0;
    if (save) writeUrl();
    if (onChange) onChange({ shown, total, filtered });
  }

  // Restore state from the address.
  const params = new URLSearchParams(location.search);
  if (search) search.value = params.get("q") || "";
  for (const f of facets) {
    const want = (params.get(f.param || f.attr) || "").toLowerCase();
    const opt = Array.from(f.el.options).find((o) => o.value.toLowerCase() === want);
    f.el.value = opt ? opt.value : "";
  }
  if (sort) {
    const want = params.get(sort.param || "sort");
    sort.default = sort.default || sort.el.value;
    sort.el.value = want && sort.by[want] ? want : sort.default;
  }

  if (search) search.addEventListener("input", () => apply());
  for (const f of facets) f.el.addEventListener("change", () => apply());
  if (sort) sort.el.addEventListener("change", () => apply());
  if (search && search.form) search.form.addEventListener("submit", (e) => e.preventDefault());
  if (clear) {
    clear.addEventListener("click", () => {
      if (search) search.value = "";
      for (const f of facets) f.el.value = "";
      apply();
      if (search) search.focus();
    });
  }
  // Escape empties the box. ("/" is left to the site search in the navbar.)
  if (search) {
    search.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && search.value) {
        search.value = "";
        apply();
      }
    });
  }

  apply(false);
  return { apply, rows };
}

/** Copy text to the clipboard, with a fallback for non-secure contexts. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (err) {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

/** Flash a short confirmation on a button, then restore its label. */
export function flash(btn, text = "Copied", ms = 1600) {
  const old = btn.dataset.label || btn.textContent;
  btn.dataset.label = old;
  btn.textContent = text;
  clearTimeout(btn._t);
  btn._t = setTimeout(() => {
    btn.textContent = old;
  }, ms);
}
