/**
 * article.js: small reading aids for generated articles (scripts/build-blog.mjs).
 * Everything here is optional; the article reads the same without it.
 *
 *   - copy button on each code block
 *   - "Copy link" in the article header
 *   - the contents list marks the section being read (aria-current)
 *   - the contents list starts closed on narrow screens, where it sits above the text
 */
import { copyText, flash } from "/assets/js/list-filter.js";

// Code blocks
document.querySelectorAll(".prose pre").forEach((pre) => {
  const wrap = document.createElement("div");
  wrap.className = "code-block";
  pre.replaceWith(wrap);
  wrap.append(pre);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "code-copy";
  btn.textContent = "Copy";
  btn.setAttribute("aria-label", "Copy this code block");
  btn.addEventListener("click", async () => {
    const ok = await copyText(pre.innerText.replace(/\n$/, ""));
    flash(btn, ok ? "Copied" : "Copy failed");
  });
  wrap.append(btn);
});

// Copy link
const linkBtn = document.querySelector("[data-copy-link]");
if (linkBtn) {
  linkBtn.hidden = false;
  linkBtn.addEventListener("click", async () => {
    const url = (document.querySelector('link[rel="canonical"]') || {}).href || location.href.split("#")[0];
    flash(linkBtn, (await copyText(url)) ? "Copied" : "Copy failed");
  });
}

// Contents: closed by default when it is a block above the article
const toc = document.querySelector(".toc details");
if (toc && matchMedia("(max-width: 1100px)").matches) toc.open = false;

// Contents: highlight the section in view
const links = new Map(Array.from(document.querySelectorAll(".toc a[href^='#']"), (a) => [decodeURIComponent(a.hash.slice(1)), a]));
if (links.size) {
  const heads = [...links.keys()].map((id) => document.getElementById(id)).filter(Boolean);
  // A link in the contents scrolls its heading to scroll-padding-top + scroll-margin-top
  // from the top; the reading line has to sit below that, or the click would leave the
  // previous section marked.
  const pad = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  const mark = () => {
    // The last heading that has scrolled past the reading line is the current one.
    let current = null;
    for (const h of heads) {
      const line = Math.max(120, pad + (parseFloat(getComputedStyle(h).scrollMarginTop) || 0) + 8);
      if (h.getBoundingClientRect().top <= line) current = h;
      else break;
    }
    // At the very end the last sections cannot reach the reading line: take the
    // linked heading if it is on screen, else the last heading on screen.
    if (scrollY > 8 && innerHeight + scrollY >= document.documentElement.scrollHeight - 4) {
      const onScreen = heads.filter((h) => h.getBoundingClientRect().top < innerHeight);
      const linked = onScreen.find((h) => h.id === decodeURIComponent(location.hash.slice(1)));
      current = linked || onScreen[onScreen.length - 1] || current;
    }
    links.forEach((a, id) => {
      if (current && id === current.id) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    });
  };
  let queued = false;
  addEventListener(
    "scroll",
    () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        mark();
      });
    },
    { passive: true },
  );
  mark();
}
