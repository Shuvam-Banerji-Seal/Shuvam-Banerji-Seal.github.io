/* ================================================================
   HTML (the editor's content) -> Word .docx (Office Open XML).
   Handles headings, paragraphs, alignment, indents, bold, italic,
   underline, strike, super/subscript, colours, highlight, font and
   size, links, bulleted and numbered lists (nested), tables, images
   (data URLs, and same-origin URLs when they can be fetched),
   block quotes, code blocks, horizontal rules and page breaks.
   ================================================================ */

import { zipBytes } from "./zip.js";

const W_NS =
  'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

const EMU_PER_PX = 9525;
const TWIP_PER_PX = 15;

export function xmlEscape(s) {
  return String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** "rgb(255, 0, 0)", "#f00", "#ff0000", "red" (a few names) -> "FF0000" or null. */
export function toHex(c) {
  if (!c) return null;
  c = String(c).trim().toLowerCase();
  const names = { black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", grey: "808080", orange: "FFA500", purple: "800080" };
  if (names[c]) return names[c];
  let m = /^#([0-9a-f]{3})$/.exec(c);
  if (m) return m[1].split("").map((x) => x + x).join("").toUpperCase();
  m = /^#([0-9a-f]{6})$/.exec(c);
  if (m) return m[1].toUpperCase();
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(c);
  if (m) {
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return null; // transparent
    return [m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)).toString(16).padStart(2, "0")).join("").toUpperCase();
  }
  return null;
}

const KEYWORD_PT = { "xx-small": 7, "x-small": 7.5, small: 10, medium: 12, large: 13.5, "x-large": 18, "xx-large": 24, "xxx-large": 36 };

/** CSS font-size -> points, or null. */
export function toPt(size) {
  if (!size) return null;
  size = String(size).trim().toLowerCase();
  if (KEYWORD_PT[size]) return KEYWORD_PT[size];
  const m = /^([\d.]+)(pt|px|em|rem)?$/.exec(size);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (m[2] === "px") return n * 0.75;
  if (m[2] === "em" || m[2] === "rem") return n * 11;
  return n;
}

/** Word highlight names for the common marker colours; other colours use shading. */
const HIGHLIGHTS = {
  FFFF00: "yellow", "00FF00": "green", "00FFFF": "cyan", FF00FF: "magenta", "0000FF": "blue", FF0000: "red",
  "000080": "darkBlue", "008080": "darkCyan", "008000": "darkGreen", "800080": "darkMagenta", "800000": "darkRed",
  "808000": "darkYellow", "808080": "darkGray", C0C0C0: "lightGray", "000000": "black",
};

function firstFont(family) {
  if (!family) return null;
  const f = family.split(",")[0].trim().replace(/^["']|["']$/g, "");
  if (!f || /^(serif|sans-serif|monospace|system-ui|ui-[a-z-]+|inherit|initial)$/i.test(f)) {
    if (/monospace/i.test(family)) return "Courier New";
    if (/^serif/i.test(f)) return "Times New Roman";
    return null;
  }
  return f;
}

function runProps(fmt) {
  const p = [];
  if (fmt.style) p.push(`<w:rStyle w:val="${fmt.style}"/>`);
  if (fmt.font) p.push(`<w:rFonts w:ascii="${xmlEscape(fmt.font)}" w:hAnsi="${xmlEscape(fmt.font)}" w:cs="${xmlEscape(fmt.font)}"/>`);
  if (fmt.b) p.push("<w:b/><w:bCs/>");
  if (fmt.i) p.push("<w:i/><w:iCs/>");
  if (fmt.strike) p.push("<w:strike/>");
  if (fmt.color) p.push(`<w:color w:val="${fmt.color}"/>`);
  if (fmt.size) p.push(`<w:sz w:val="${Math.round(fmt.size * 2)}"/><w:szCs w:val="${Math.round(fmt.size * 2)}"/>`);
  if (fmt.highlight) p.push(`<w:highlight w:val="${fmt.highlight}"/>`);
  if (fmt.u) p.push('<w:u w:val="single"/>');
  if (fmt.shade) p.push(`<w:shd w:val="clear" w:color="auto" w:fill="${fmt.shade}"/>`);
  if (fmt.vert) p.push(`<w:vertAlign w:val="${fmt.vert}"/>`);
  return p.length ? `<w:rPr>${p.join("")}</w:rPr>` : "";
}

const BLOCK_TAGS = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "UL", "OL", "LI", "TABLE", "BLOCKQUOTE", "PRE", "HR", "FIGURE", "SECTION", "ARTICLE", "HEADER", "FOOTER", "ASIDE", "NAV", "ADDRESS", "DL", "DT", "DD", "FIGCAPTION", "THEAD", "TBODY", "TFOOT", "TR"]);

function isBlock(n) {
  return n.nodeType === 1 && (BLOCK_TAGS.has(n.tagName) || n.classList?.contains("wp-pagebreak"));
}

function hasBlockChild(n) {
  for (const c of n.childNodes) if (isBlock(c)) return true;
  return false;
}

function styleOf(n, prop) {
  return n.style ? n.style.getPropertyValue(prop) : "";
}

function dataUrlBytes(url) {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const mime = m[1] || "application/octet-stream";
  let bytes;
  if (m[2]) {
    const bin = atob(m[3]);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } else bytes = new TextEncoder().encode(decodeURIComponent(m[3]));
  return { mime, bytes };
}

const IMG_EXT = { "image/png": "png", "image/jpeg": "jpeg", "image/jpg": "jpeg", "image/gif": "gif", "image/bmp": "bmp" };

/** Convert an image Word cannot read (webp, svg) to PNG through a canvas. */
async function toPng(img) {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth || img.width || 300;
  c.height = img.naturalHeight || img.height || 150;
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  return { mime: "image/png", bytes: new Uint8Array(await blob.arrayBuffer()) };
}

/**
 * Build a .docx from a DOM element.
 * opts: { title, author, pageSize: "a4" | "letter", margins: twips (default 1440 = 1 inch) }
 * Returns a Blob.
 */
export async function htmlToDocx(root, opts = {}) {
  const { title = "Document", author = "", pageSize = "a4", margin = 1440 } = opts;
  const rels = []; // { id, type, target, external }
  const media = []; // { name, bytes }
  const nums = []; // { id, abstract, start }
  let relSeq = 1;
  let imgSeq = 1;
  let docPrId = 1;

  const addRel = (type, target, external) => {
    const id = `rId${100 + relSeq++}`;
    rels.push({ id, type, target, external });
    return id;
  };
  const newNum = (ordered) => {
    const id = nums.length + 1;
    nums.push({ id, abstract: ordered ? 1 : 0 });
    return id;
  };

  // Images are gathered first because fetching them is async.
  const imgData = new Map();
  for (const img of root.querySelectorAll("img")) {
    const src = img.getAttribute("src") || "";
    try {
      let d = src.startsWith("data:") ? dataUrlBytes(src) : null;
      if (!d && src) {
        const res = await fetch(src);
        if (res.ok) d = { mime: (res.headers.get("content-type") || "").split(";")[0], bytes: new Uint8Array(await res.arrayBuffer()) };
      }
      if (d && !IMG_EXT[d.mime]) d = await toPng(img);
      if (d) imgData.set(img, d);
    } catch {
      /* left out: drawn as its alt text */
    }
  }

  const maxWidthPx = ((pageSize === "letter" ? 12240 : 11906) - 2 * margin) / TWIP_PER_PX;

  function imageRun(img) {
    const d = imgData.get(img);
    if (!d) return textRuns(`[${img.getAttribute("alt") || "image"}]`, {});
    const ext = IMG_EXT[d.mime] || "png";
    const name = `image${imgSeq++}.${ext}`;
    media.push({ name, bytes: d.bytes });
    const rid = addRel("http://schemas.openxmlformats.org/officeDocument/2006/relationships/image", `media/${name}`);
    const sw = styleOf(img, "width");
    let w = /%$/.test(sw) ? (maxWidthPx * parseFloat(sw)) / 100 : parseFloat(img.getAttribute("width")) || parseFloat(sw) || img.naturalWidth || img.width || 300;
    let h = parseFloat(img.getAttribute("height")) || parseFloat(styleOf(img, "height")) || 0;
    if (!h || /%$/.test(sw)) {
      const ratio = img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : 0.75;
      h = w * ratio;
    }
    if (w > maxWidthPx) {
      h = (h * maxWidthPx) / w;
      w = maxWidthPx;
    }
    const cx = Math.round(w * EMU_PER_PX);
    const cy = Math.round(h * EMU_PER_PX);
    const id = docPrId++;
    const alt = xmlEscape(img.getAttribute("alt") || "");
    return (
      `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
      `<wp:docPr id="${id}" name="Picture ${id}" descr="${alt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
      `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
      `<pic:nvPicPr><pic:cNvPr id="${id}" name="${name}" descr="${alt}"/><pic:cNvPicPr/></pic:nvPicPr>` +
      `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
      `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
    );
  }

  function textRuns(text, fmt, keepNewlines = false) {
    if (!text) return "";
    const rp = runProps(fmt);
    const pieces = keepNewlines ? text.split("\n") : [text.replace(/[\r\n\t]+/g, " ")];
    return pieces
      .map((t, i) => {
        const br = i ? "<w:br/>" : "";
        const tabs = t.split("\t");
        const body = tabs.map((x, j) => (j ? "<w:tab/>" : "") + (x ? `<w:t xml:space="preserve">${xmlEscape(x)}</w:t>` : "")).join("");
        return `<w:r>${rp}${br}${body}</w:r>`;
      })
      .join("");
  }

  /** Inline content of a node as runs. */
  function inline(node, fmt, pre = false) {
    let out = "";
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        let t = c.nodeValue;
        if (!pre) t = t.replace(/\s+/g, " ");
        out += textRuns(t, fmt, pre);
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName;
      if (tag === "BR") {
        out += `<w:r>${runProps(fmt)}<w:br/></w:r>`;
        continue;
      }
      if (tag === "IMG") {
        out += imageRun(c);
        continue;
      }
      if (tag === "SCRIPT" || tag === "STYLE") continue;
      const f = { ...fmt };
      if (tag === "B" || tag === "STRONG") f.b = true;
      if (tag === "I" || tag === "EM" || tag === "CITE") f.i = true;
      if (tag === "U" || tag === "INS") f.u = true;
      if (tag === "S" || tag === "STRIKE" || tag === "DEL") f.strike = true;
      if (tag === "SUP") f.vert = "superscript";
      if (tag === "SUB") f.vert = "subscript";
      if (tag === "CODE" || tag === "KBD" || tag === "SAMP" || tag === "TT") f.font = "Courier New";
      if (tag === "MARK") f.highlight = "yellow";
      if (tag === "FONT") {
        if (c.getAttribute("color")) f.color = toHex(c.getAttribute("color")) || f.color;
        if (c.getAttribute("face")) f.font = firstFont(c.getAttribute("face")) || f.font;
      }
      if (c.style) {
        const fw = styleOf(c, "font-weight");
        if (fw === "bold" || fw === "bolder" || Number(fw) >= 600) f.b = true;
        else if (fw === "normal" || (fw && Number(fw) < 600)) f.b = false;
        const fs = styleOf(c, "font-style");
        if (fs === "italic" || fs === "oblique") f.i = true;
        else if (fs === "normal") f.i = false;
        const td = styleOf(c, "text-decoration-line") || styleOf(c, "text-decoration");
        if (/underline/.test(td)) f.u = true;
        if (/line-through/.test(td)) f.strike = true;
        const col = toHex(styleOf(c, "color"));
        if (col) f.color = col;
        const bg = toHex(styleOf(c, "background-color"));
        if (bg) {
          if (HIGHLIGHTS[bg]) {
            f.highlight = HIGHLIGHTS[bg];
            f.shade = null;
          } else {
            f.shade = bg;
            f.highlight = null;
          }
        }
        const size = toPt(styleOf(c, "font-size"));
        if (size) f.size = size;
        const ff = firstFont(styleOf(c, "font-family"));
        if (ff) f.font = ff;
        const va = styleOf(c, "vertical-align");
        if (va === "super") f.vert = "superscript";
        if (va === "sub") f.vert = "subscript";
      }
      if (tag === "A" && c.getAttribute("href")) {
        const href = c.getAttribute("href");
        if (href.startsWith("#")) {
          out += inline(c, { ...f, style: "Hyperlink" }, pre);
        } else {
          const rid = addRel("http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink", href, true);
          out += `<w:hyperlink r:id="${rid}" w:history="1">${inline(c, { ...f, style: "Hyperlink" }, pre)}</w:hyperlink>`;
        }
        continue;
      }
      out += inline(c, f, pre || tag === "PRE");
    }
    return out;
  }

  function paraProps(n, extra = {}) {
    const p = [];
    if (extra.style) p.push(`<w:pStyle w:val="${extra.style}"/>`);
    if (extra.keepNext) p.push("<w:keepNext/>");
    if (extra.pageBreakBefore) p.push("<w:pageBreakBefore/>");
    if (extra.num) p.push(`<w:numPr><w:ilvl w:val="${extra.num.level}"/><w:numId w:val="${extra.num.id}"/></w:numPr>`);
    if (extra.border) p.push('<w:pBdr><w:bottom w:val="single" w:sz="8" w:space="1" w:color="auto"/></w:pBdr>');
    // Child order matters to Word: spacing, then ind, then jc.
    const lh = parseFloat(styleOf(n, "line-height"));
    if (lh && lh < 5) p.push(`<w:spacing w:line="${Math.round(lh * 240)}" w:lineRule="auto"/>`);
    const indPx = (parseFloat(styleOf(n, "margin-left")) || parseFloat(styleOf(n, "padding-left")) || 0) + (extra.indentPx || 0);
    const textIndent = parseFloat(styleOf(n, "text-indent")) || 0;
    if ((indPx || textIndent) && !extra.num) {
      p.push(`<w:ind w:left="${Math.round(indPx * TWIP_PER_PX)}"${textIndent ? ` w:firstLine="${Math.round(textIndent * TWIP_PER_PX)}"` : ""}/>`);
    }
    const align = (styleOf(n, "text-align") || n.getAttribute?.("align") || extra.align || "").toLowerCase();
    const jc = { center: "center", right: "right", end: "right", justify: "both", left: "left", start: "left" }[align];
    if (jc && jc !== "left") p.push(`<w:jc w:val="${jc}"/>`);
    return p.length ? `<w:pPr>${p.join("")}</w:pPr>` : "";
  }

  function para(n, extra = {}, fmt = {}) {
    const pre = n.tagName === "PRE";
    return `<w:p>${paraProps(n, extra)}${inline(n, fmt, pre)}</w:p>`;
  }

  /** Inline runs between block children are gathered into their own paragraphs. */
  function mixed(n, ctx) {
    let out = "";
    let buf = document.createElement("span");
    const flush = () => {
      if (buf.childNodes.length && (buf.textContent.trim() || buf.querySelector("img,br"))) out += para(buf, { ...ctx.para, align: ctx.align || styleOf(n, "text-align") }, ctx.fmt);
      buf = document.createElement("span");
    };
    for (const c of [...n.childNodes]) {
      if (isBlock(c)) {
        flush();
        out += block(c, ctx);
      } else buf.append(c.cloneNode(true));
    }
    flush();
    return out;
  }

  function list(n, ctx, level) {
    const ordered = n.tagName === "OL";
    const id = newNum(ordered);
    const start = parseInt(n.getAttribute("start"), 10);
    if (ordered && start > 1) nums[id - 1].start = start;
    let out = "";
    for (const li of n.children) {
      if (li.tagName !== "LI") {
        out += block(li, ctx);
        continue;
      }
      // The item's own text, then any nested lists.
      let buf = document.createElement("span");
      let first = true;
      const flush = () => {
        if (!buf.childNodes.length) return;
        if (!buf.textContent.trim() && !buf.querySelector("img")) {
          buf = document.createElement("span");
          return;
        }
        out += para(buf, { style: "ListParagraph", num: first ? { id, level } : null, indentPx: first ? 0 : 48 * (level + 1), align: styleOf(li, "text-align") }, ctx.fmt);
        first = false;
        buf = document.createElement("span");
      };
      for (const c of [...li.childNodes]) {
        if (c.nodeType === 1 && (c.tagName === "UL" || c.tagName === "OL")) {
          flush();
          out += list(c, ctx, Math.min(level + 1, 8));
        } else if (c.nodeType === 1 && (c.tagName === "P" || c.tagName === "DIV") && !hasBlockChild(c)) {
          if (buf.childNodes.length) flush();
          for (const k of c.childNodes) buf.append(k.cloneNode(true));
          flush();
        } else buf.append(c.cloneNode(true));
      }
      flush();
      if (first) out += `<w:p>${paraProps(li, { style: "ListParagraph", num: { id, level } })}</w:p>`;
    }
    return out;
  }

  function table(t, ctx) {
    const rows = [...t.querySelectorAll(":scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr")];
    let cols = 0;
    for (const r of rows) {
      let c = 0;
      for (const cell of r.children) c += parseInt(cell.getAttribute("colspan"), 10) || 1;
      cols = Math.max(cols, c);
    }
    if (!rows.length || !cols) return "";
    const total = Math.round(maxWidthPx * TWIP_PER_PX);
    const colW = Math.floor(total / cols);
    let out =
      '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/>' +
      '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:left w:val="single" w:sz="4" w:space="0" w:color="808080"/>' +
      '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:right w:val="single" w:sz="4" w:space="0" w:color="808080"/>' +
      '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="808080"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="808080"/></w:tblBorders>' +
      '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>';
    for (let i = 0; i < cols; i++) out += `<w:gridCol w:w="${colW}"/>`;
    out += "</w:tblGrid>";
    for (const r of rows) {
      const header = r.parentElement?.tagName === "THEAD";
      out += `<w:tr>${header ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}`;
      let used = 0;
      for (const cell of r.children) {
        if (cell.tagName !== "TD" && cell.tagName !== "TH") continue;
        const span = parseInt(cell.getAttribute("colspan"), 10) || 1;
        used += span;
        const bg = toHex(styleOf(cell, "background-color"));
        const tcPr =
          `<w:tcPr><w:tcW w:w="${colW * span}" w:type="dxa"/>` +
          (span > 1 ? `<w:gridSpan w:val="${span}"/>` : "") +
          (bg ? `<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>` : "") +
          "</w:tcPr>";
        const cellFmt = cell.tagName === "TH" ? { ...ctx.fmt, b: true } : ctx.fmt;
        let body = hasBlockChild(cell) ? mixed(cell, { ...ctx, fmt: cellFmt }) : para(cell, {}, cellFmt);
        if (!body.includes("<w:p>") && !body.includes("<w:p ")) body += "<w:p/>";
        // A cell must end with a paragraph.
        if (body.endsWith("</w:tbl>")) body += "<w:p/>";
        out += `<w:tc>${tcPr}${body}</w:tc>`;
      }
      // Pad short rows so Word does not reject the table.
      for (; used < cols; used++) out += `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`;
      out += "</w:tr>";
    }
    return out + "</w:tbl>";
  }

  function block(n, ctx = { fmt: {}, para: {} }) {
    if (n.nodeType === 3) {
      return n.nodeValue.trim() ? `<w:p>${textRuns(n.nodeValue.replace(/\s+/g, " "), ctx.fmt)}</w:p>` : "";
    }
    if (n.nodeType !== 1) return "";
    const tag = n.tagName;
    if (n.classList.contains("wp-pagebreak")) return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    if (/^H[1-6]$/.test(tag)) return para(n, { ...ctx.para, style: `Heading${tag[1]}`, keepNext: true }, ctx.fmt);
    if (tag === "UL" || tag === "OL") return list(n, ctx, 0);
    if (tag === "TABLE") return table(n, ctx);
    if (tag === "HR") return `<w:p>${paraProps(n, { border: true })}</w:p>`;
    if (tag === "PRE") return para(n, { style: "Code" }, ctx.fmt);
    if (tag === "BLOCKQUOTE") {
      const inner = { ...ctx, para: { ...ctx.para, style: "Quote" } };
      return hasBlockChild(n) ? mixed(n, inner) : para(n, inner.para, ctx.fmt);
    }
    if (tag === "FIGURE" || tag === "FIGCAPTION") return hasBlockChild(n) ? mixed(n, ctx) : para(n, { ...ctx.para, align: "center", style: tag === "FIGCAPTION" ? "Caption" : ctx.para.style }, ctx.fmt);
    if (hasBlockChild(n)) return mixed(n, { ...ctx, align: styleOf(n, "text-align") || ctx.align });
    if (tag === "THEAD" || tag === "TBODY" || tag === "TR") return "";
    return para(n, { ...ctx.para, align: ctx.align }, ctx.fmt);
  }

  let body = "";
  for (const c of root.childNodes) body += block(c);
  if (!body) body = "<w:p/>";

  const pg = pageSize === "letter" ? { w: 12240, h: 15840 } : { w: 11906, h: 16838 };
  const sect = `<w:sectPr><w:pgSz w:w="${pg.w}" w:h="${pg.h}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`;
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${W_NS}><w:body>${body}${sect}</w:body></w:document>`;

  const docRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>' +
    rels
      .map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${xmlEscape(r.target)}"${r.external ? ' TargetMode="External"' : ""}/>`)
      .join("") +
    "</Relationships>";

  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const files = [
    { name: "[Content_Types].xml", data: contentTypes(media) },
    {
      name: "_rels/.rels",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
        "</Relationships>",
    },
    {
      name: "docProps/core.xml",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
        `<dc:title>${xmlEscape(title)}</dc:title><dc:creator>${xmlEscape(author)}</dc:creator>` +
        `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
        "</cp:coreProperties>",
    },
    {
      name: "docProps/app.xml",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>SBS Word processor</Application></Properties>',
    },
    { name: "word/document.xml", data: documentXml },
    { name: "word/styles.xml", data: STYLES_XML },
    { name: "word/numbering.xml", data: numberingXml(nums) },
    {
      name: "word/settings.xml",
      data:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>',
    },
    { name: "word/_rels/document.xml.rels", data: docRels },
    ...media.map((m) => ({ name: `word/media/${m.name}`, data: m.bytes })),
  ];
  return new Blob([zipBytes(files)], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

function contentTypes(media) {
  const exts = new Set(media.map((m) => m.name.split(".").pop()));
  const mime = { png: "image/png", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp" };
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    [...exts].map((e) => `<Default Extension="${e}" ContentType="${mime[e]}"/>`).join("") +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
    '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
    '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    "</Types>"
  );
}

function numberingXml(nums) {
  const bullets = ["•", "◦", "▪"];
  const fmts = ["decimal", "lowerLetter", "lowerRoman"];
  const lvl = (i, ordered) => {
    const ind = 720 * (i + 1);
    if (ordered) {
      return `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${fmts[i % 3]}"/><w:lvlText w:val="%${i + 1}."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${ind}" w:hanging="360"/></w:pPr></w:lvl>`;
    }
    const ch = bullets[i % 3];
    const font = ch === "•" ? "Symbol" : "Courier New";
    return (
      `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${ch === "•" ? "" : ch}"/><w:lvlJc w:val="left"/>` +
      `<w:pPr><w:ind w:left="${ind}" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:hint="default"/></w:rPr></w:lvl>`
    );
  };
  let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">';
  for (const [id, ordered] of [
    [0, false],
    [1, true],
  ]) {
    x += `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>`;
    for (let i = 0; i < 9; i++) x += lvl(i, ordered);
    x += "</w:abstractNum>";
  }
  for (const n of nums) {
    x += `<w:num w:numId="${n.id}"><w:abstractNumId w:val="${n.abstract}"/>`;
    // Every numbered list starts again from its own first number.
    if (n.abstract === 1) {
      for (let i = 0; i < 9; i++) x += `<w:lvlOverride w:ilvl="${i}"><w:startOverride w:val="${i === 0 && n.start ? n.start : 1}"/></w:lvlOverride>`;
    }
    x += "</w:num>";
  }
  return x + "</w:numbering>";
}

const heading = (n, size, extra = "") =>
  `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
  `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${n === 1 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr>` +
  `<w:rPr><w:rFonts w:asciiTheme="majorHAnsi" w:hAnsiTheme="majorHAnsi"/><w:b/><w:bCs/>${extra}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;

const STYLES_XML =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
  '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault>' +
  '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  heading(1, 40) +
  heading(2, 32) +
  heading(3, 28) +
  heading(4, 24) +
  heading(5, 22, "<w:i/>") +
  heading(6, 22, '<w:color w:val="595959"/>') +
  '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="52"/><w:szCs w:val="52"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="BFBFBF"/></w:pBdr><w:ind w:left="567"/></w:pPr><w:rPr><w:i/><w:color w:val="404040"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:sz w:val="20"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:rPr><w:i/><w:sz w:val="18"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="60"/><w:ind w:left="720"/><w:contextualSpacing/></w:pPr></w:style>' +
  '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1155CC"/><w:u w:val="single"/></w:rPr></w:style>' +
  '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
  '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>' +
  "</w:styles>";
