#!/usr/bin/env node
/**
 * generate-notes-index.mjs: writes public/notes-index.json, the file list that
 * pages/notes.html shows before (and when) the live GitHub request is
 * unavailable. The page refreshes it from the same API in the browser, so
 * this snapshot only has to be recent, not exact.
 *
 *   node scripts/generate-notes-index.mjs
 *
 * Uses GITHUB_TOKEN or GH_TOKEN when set (higher rate limit). Keep the file
 * filter in step with keepFile() in assets/js/notes.js.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const REPO = "Shuvam-Banerji-Seal/My-Notes";
const BRANCH = "main";

const DROP_EXT = new Set(["aux", "bcf", "log", "nav", "out", "snm", "toc", "blg", "bbl", "xml", "lock", "", "doc#"]);

function keepFile(path) {
  if (path === "README.md") return false;
  if (("/" + path).includes("/.")) return false; // dotfiles, .ipynb_checkpoints
  const base = path.split("/").pop();
  const ext = base.includes(".") ? base.split(".").pop().toLowerCase() : "";
  return !DROP_EXT.has(ext);
}

const headers = { Accept: "application/vnd.github+json", "User-Agent": "site-notes-index" };
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
if (token) headers.Authorization = `Bearer ${token}`;

const res = await fetch(`https://api.github.com/repos/${REPO}/git/trees/${BRANCH}?recursive=1`, { headers });
if (!res.ok) {
  console.error(`GitHub API returned ${res.status}; leaving public/notes-index.json as it is.`);
  process.exit(0);
}
const tree = await res.json();
if (tree.truncated) console.warn("The tree was truncated by GitHub; the list is incomplete.");

const files = tree.tree
  .filter((t) => t.type === "blob" && keepFile(t.path))
  .map((t) => [t.path, t.size ?? 0])
  .sort((a, b) => a[0].localeCompare(b[0]));

const out = { repo: REPO, branch: BRANCH, generated: new Date().toISOString().slice(0, 10), files };
writeFileSync(join(ROOT, "public", "notes-index.json"), JSON.stringify(out) + "\n");
console.log(`notes-index: ${files.length} files from ${REPO}@${BRANCH}`);
