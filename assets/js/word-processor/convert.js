/* ================================================================
   Word processor conversions: clean pasted or imported HTML, and
   turn the document into Markdown or plain text. Uses only standard
   DOM calls, so it also runs under a test DOM.
   ================================================================ */

const ALLOWED_TAGS = new Set([
  "P", "DIV", "SPAN", "BR", "HR", "H1", "H2", "H3", "H4", "H5", "H6",
  "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "DEL", "INS", "SUB", "SUP", "MARK", "SMALL", "CODE", "KBD", "PRE", "BLOCKQUOTE",
  "UL", "OL", "LI", "A", "IMG", "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH", "CAPTION", "COLGROUP", "COL",
  "FIGURE", "FIGCAPTION", "FONT", "CITE", "Q", "ABBR", "DL", "DT", "DD", "SECTION", "ARTICLE", "HEADER", "FOOTER", "ASIDE",
]);

// Elements whose content is dropped along with them.
const DROP_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "NOSCRIPT", "TEMPLATE", "SVG", "MATH", "FORM", "INPUT", "BUTTON", "SELECT", "TEXTAREA", "LINK", "META", "TITLE", "HEAD", "BASE", "FRAME", "FRAMESET", "AUDIO", "VIDEO", "CANVAS"]);

const ALLOWED_ATTRS = {
  A: ["href", "title"],
  IMG: ["src", "alt", "width", "height", "title"],
  TD: ["colspan", "rowspan"],
  TH: ["colspan", "rowspan", "scope"],
  OL: ["start", "type"],
  FONT: ["color", "face"],
  COL: ["span"],
  "*": ["style", "class", "align"],
};

const ALLOWED_STYLES = [
  "color", "background-color", "font-size", "font-family", "font-weight", "font-style", "text-decoration",
  "text-decoration-line", "text-align", "margin-left", "padding-left", "text-indent", "vertical-align", "width",
  "height", "line-height", "border", "border-collapse",
];

const KEEP_CLASSES = new Set(["wp-pagebreak", "wp-check"]);

export function safeUrl(u, { image = false } = {}) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (/^(https?:|mailto:|tel:|#|\/|\.\.?\/)/i.test(s)) return s;
  if (image && /^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml);/i.test(s)) return s;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) return s; // relative
  return "";
}

function cleanStyle(el) {
  const st = el.getAttribute("style");
  if (!st) return;
  const keep = [];
  for (const decl of st.split(";")) {
    const i = decl.indexOf(":");
    if (i < 0) continue;
    const prop = decl.slice(0, i).trim().toLowerCase();
    const val = decl.slice(i + 1).trim();
    if (!ALLOWED_STYLES.includes(prop)) continue;
    if (/url\(|expression\(|javascript:/i.test(val)) continue;
    // Word's "windowtext" and friends mean the default colour.
    if ((prop === "color" || prop === "background-color") && /^(windowtext|initial|inherit|transparent|auto)$/i.test(val)) continue;
    keep.push(`${prop}: ${val}`);
  }
  if (keep.length) el.setAttribute("style", keep.join("; "));
  else el.removeAttribute("style");
}

function cleanNode(node, doc) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 8) {
      child.remove();
      continue;
    }
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toUpperCase();
    if (DROP_TAGS.has(tag) || /^O:|^W:|^V:|^ST1:/i.test(child.tagName)) {
      child.remove();
      continue;
    }
    cleanNode(child, doc);
    if (!ALLOWED_TAGS.has(tag)) {
      // Unknown wrapper: keep what is inside it.
      child.replaceWith(...child.childNodes);
      continue;
    }
    const allowed = new Set([...(ALLOWED_ATTRS[tag] || []), ...ALLOWED_ATTRS["*"]]);
    for (const a of [...child.attributes]) {
      if (!allowed.has(a.name.toLowerCase())) child.removeAttribute(a.name);
    }
    if (child.hasAttribute("class")) {
      const cls = child.getAttribute("class").split(/\s+/).filter((c) => KEEP_CLASSES.has(c));
      if (cls.length) child.setAttribute("class", cls.join(" "));
      else child.removeAttribute("class");
    }
    cleanStyle(child);
    // Google Docs wraps a whole paste in <b style="font-weight: normal">.
    if ((tag === "B" || tag === "STRONG") && /font-weight:\s*(normal|[1-5]00)/i.test(child.getAttribute("style") || "")) {
      child.replaceWith(...child.childNodes);
      continue;
    }
    if (tag === "A") {
      const href = safeUrl(child.getAttribute("href"));
      if (href) {
        child.setAttribute("href", href);
        child.setAttribute("rel", "noopener noreferrer");
        child.setAttribute("target", "_blank");
      } else child.removeAttribute("href");
    }
    if (tag === "IMG") {
      const src = safeUrl(child.getAttribute("src"), { image: true });
      if (!src) child.remove();
      else child.setAttribute("src", src);
    }
  }
}

/**
 * Keep the formatting a document needs and drop everything else (scripts,
 * event handlers, forms, unknown styles). Returns an HTML string.
 */
export function sanitizeHtml(html, doc = document) {
  const tpl = doc.createElement("template");
  // Parse inert: <template> content runs no scripts and loads no images.
  tpl.innerHTML = String(html ?? "");
  const root = tpl.content || tpl;
  cleanNode(root, doc);
  const box = doc.createElement("div");
  box.append(...root.childNodes);
  return box.innerHTML;
}

/** Plain text -> paragraphs, one per blank-line-separated block. */
export function textToHtml(text) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) => `<p>${esc(block).replace(/\n/g, "<br>") || "<br>"}</p>`)
    .join("");
}

/* ---------- Markdown out ---------- */

function mdEscape(s) {
  return s.replace(/([\\`*_[\]<>|])/g, "\\$1");
}

function inlineMd(node) {
  let out = "";
  for (const c of node.childNodes) {
    if (c.nodeType === 3) {
      out += mdEscape(c.nodeValue.replace(/\s+/g, " "));
      continue;
    }
    if (c.nodeType !== 1) continue;
    const tag = c.tagName.toUpperCase();
    const inner = () => inlineMd(c);
    const st = (p) => (c.style ? c.style.getPropertyValue(p) : "");
    const wrap = (mark, s) => {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
      return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : s;
    };
    switch (tag) {
      case "BR":
        out += "  \n";
        break;
      case "B":
      case "STRONG":
        out += wrap("**", inner());
        break;
      case "I":
      case "EM":
      case "CITE":
        out += wrap("*", inner());
        break;
      case "S":
      case "STRIKE":
      case "DEL":
        out += wrap("~~", inner());
        break;
      case "CODE":
      case "KBD": {
        const t = c.textContent;
        const fence = t.includes("`") ? "``" : "`";
        out += `${fence}${t}${fence}`;
        break;
      }
      case "A": {
        const href = c.getAttribute("href");
        out += href ? `[${inner()}](${href.replace(/\)/g, "%29").replace(/ /g, "%20")})` : inner();
        break;
      }
      case "IMG":
        out += `![${mdEscape(c.getAttribute("alt") || "")}](${(c.getAttribute("src") || "").replace(/\)/g, "%29")})`;
        break;
      case "SUP":
        out += `<sup>${inner()}</sup>`;
        break;
      case "SUB":
        out += `<sub>${inner()}</sub>`;
        break;
      case "U":
      case "INS":
        out += `<u>${inner()}</u>`;
        break;
      case "MARK":
        out += `<mark>${inner()}</mark>`;
        break;
      default: {
        let s = inner();
        const fw = st("font-weight");
        if (fw === "bold" || Number(fw) >= 600) s = wrap("**", s);
        if (st("font-style") === "italic") s = wrap("*", s);
        if (/line-through/.test(st("text-decoration") + st("text-decoration-line"))) s = wrap("~~", s);
        out += s;
      }
    }
  }
  return out;
}

const BLOCKS = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "TABLE", "BLOCKQUOTE", "PRE", "HR", "FIGURE", "FIGCAPTION", "SECTION", "ARTICLE", "HEADER", "FOOTER", "ASIDE", "DL", "DT", "DD"]);

function isBlockEl(n) {
  return n.nodeType === 1 && (BLOCKS.has(n.tagName.toUpperCase()) || n.classList?.contains("wp-pagebreak"));
}

function cellMd(cell) {
  return inlineMd(cell).replace(/\s*\n\s*/g, " ").trim() || " ";
}

function tableMd(t) {
  const rows = [...t.querySelectorAll("tr")].filter((r) => r.closest("table") === t);
  if (!rows.length) return "";
  const grid = rows.map((r) => {
    const cells = [];
    for (const c of r.children) {
      if (!/^(TD|TH)$/i.test(c.tagName)) continue;
      cells.push(cellMd(c));
      for (let k = 1; k < (parseInt(c.getAttribute("colspan"), 10) || 1); k++) cells.push(" ");
    }
    return cells;
  });
  const cols = Math.max(...grid.map((r) => r.length));
  const line = (r) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? " ").join(" | ")} |`;
  return [line(grid[0]), `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`, ...grid.slice(1).map(line)].join("\n");
}

function blocksMd(node, depth = 0) {
  const parts = [];
  let buf = "";
  const flush = () => {
    const t = buf.replace(/[ \t]+\n/g, (m) => (m.startsWith("  ") ? "  \n" : "\n")).trim();
    if (t) parts.push(t);
    buf = "";
  };
  for (const c of node.childNodes) {
    if (!isBlockEl(c)) {
      if (c.nodeType === 3) buf += mdEscape(c.nodeValue.replace(/\s+/g, " "));
      else if (c.nodeType === 1) {
        const holder = c.ownerDocument.createElement("span");
        holder.append(c.cloneNode(true));
        buf += inlineMd(holder);
      }
      continue;
    }
    flush();
    const tag = c.tagName.toUpperCase();
    if (c.classList?.contains("wp-pagebreak")) {
      parts.push("<div style=\"page-break-after: always\"></div>");
      continue;
    }
    if (/^H[1-6]$/.test(tag)) parts.push(`${"#".repeat(Number(tag[1]))} ${inlineMd(c).trim()}`);
    else if (tag === "HR") parts.push("---");
    else if (tag === "PRE") {
      const t = c.textContent.replace(/\n$/, "");
      const fence = t.includes("```") ? "~~~" : "```";
      parts.push(`${fence}\n${t}\n${fence}`);
    } else if (tag === "BLOCKQUOTE") {
      const inner = blocksMd(c, depth);
      parts.push(inner.split("\n").map((l) => (l ? `> ${l}` : ">")).join("\n"));
    } else if (tag === "UL" || tag === "OL") parts.push(listMd(c, 0));
    else if (tag === "TABLE") parts.push(tableMd(c));
    else if ([...c.childNodes].some(isBlockEl)) {
      const inner = blocksMd(c, depth);
      if (inner) parts.push(inner);
    } else {
      const t = inlineMd(c).trim();
      // Text that would read as a heading, quote or list item is escaped.
      if (t) parts.push(t.replace(/^(\d+)\. /, "$1\\. ").replace(/^([#>+-] )/, "\\$1"));
    }
  }
  flush();
  return parts.join("\n\n");
}

function listMd(list, level) {
  const ordered = list.tagName.toUpperCase() === "OL";
  let n = parseInt(list.getAttribute("start"), 10) || 1;
  const pad = "    ".repeat(level);
  const lines = [];
  for (const li of list.children) {
    if (li.tagName.toUpperCase() !== "LI") continue;
    const marker = ordered ? `${n++}.` : "-";
    const own = li.ownerDocument.createElement("div");
    const nested = [];
    for (const k of li.childNodes) {
      if (k.nodeType === 1 && /^(UL|OL)$/i.test(k.tagName)) nested.push(k);
      else own.append(k.cloneNode(true));
    }
    const text = blocksMd(own).replace(/\n\n/g, "\n").split("\n").join(`\n${pad}    `);
    lines.push(`${pad}${marker} ${text}`);
    for (const k of nested) lines.push(listMd(k, level + 1));
  }
  return lines.join("\n");
}

export function htmlToMarkdown(root) {
  return blocksMd(root).replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/** Plain text with paragraph breaks and list markers kept. */
export function htmlToText(root) {
  const out = [];
  const walk = (n, prefix = "") => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) {
        out.push(c.nodeValue.replace(/\s+/g, " "));
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName.toUpperCase();
      if (tag === "BR") out.push("\n");
      else if (tag === "PRE") out.push(`\n${c.textContent}\n`);
      else if (tag === "LI") {
        out.push(`\n${prefix}- `);
        walk(c, prefix + "  ");
      } else if (tag === "TD" || tag === "TH") {
        walk(c, prefix);
        out.push("\t");
      } else if (tag === "IMG") out.push(c.getAttribute("alt") ? `[${c.getAttribute("alt")}]` : "");
      else {
        const blk = isBlockEl(c) || tag === "TR";
        if (blk) out.push("\n");
        walk(c, prefix);
        if (blk) out.push("\n");
      }
    }
  };
  walk(root);
  return out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim() + "\n";
}

/** Word, LibreOffice and Google Docs paste extra wrappers and inline styles; tidy the common ones. */
export function tidyOfficeHtml(html) {
  return String(html ?? "")
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, "")
    .replace(/<o:p>\s*<\/o:p>/gi, "")
    .replace(/\sclass="?Mso[a-zA-Z]+"?/g, "");
}

/** Count words the way most editors do: runs of letters, digits and joiners. */
export function countWords(text) {
  const m = String(text ?? "").match(/[\p{L}\p{N}][\p{L}\p{N}'’\-_.]*/gu);
  return m ? m.length : 0;
}
