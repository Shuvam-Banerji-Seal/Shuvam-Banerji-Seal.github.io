// LLM chat app shared by pages/tools/llm-chat.html (mode "chat") and
// pages/tools/llm-studio.html (mode "studio": adds sampling controls and a
// side-by-side compare view). Client-side only: keys and conversations live in
// this browser's storage and requests go straight to the provider.

import {
  PROVIDERS,
  PRESETS,
  STARTERS,
  uid,
  estimateTokens,
  formatCount,
  ignoresSampling,
  runChat,
  listModels,
  messageWithAttachments,
  toMarkdown,
  toText,
  toJSON,
  parseImport,
  titleFrom,
  download,
  store,
} from "./llm-core.js";
import { renderMarkdown, finalize, liveMarkdown, ensureMarked } from "./llm-markdown.js";
import { enter, flip } from "./motion-kit.js";

const MAX_CONVS = 100;
const MAX_ATTACH = 300 * 1024;
const ATTACH_ACCEPT =
  ".txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.xml,.html,.css,.js,.mjs,.ts,.py,.ipynb,.r,.jl,.c,.h,.cpp,.hpp,.java,.rs,.go,.sh,.sql,.tex,.bib,.log,.toml,.ini,.cif,.xyz,.pdb,.fasta,.fa,text/*";

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of kids.flat()) if (c != null) n.append(c);
  return n;
}

const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function fmtDay(ts) {
  const d = new Date(ts);
  const t = new Date();
  const y = new Date(t);
  y.setDate(t.getDate() - 1);
  if (d.toDateString() === t.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === t.getFullYear() ? undefined : "numeric" });
}
// On a phone the return key has to add a line: there is no Shift+Enter.
const touchOnly = matchMedia("(hover: none) and (pointer: coarse)");
const secs = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`);

export async function mountLLM(root, cfg) {
  const mode = cfg.mode || "chat";
  const studio = mode === "studio";
  const prefix = cfg.prefix || "llm-chat";
  const KEYS = {
    settings: `${prefix}-settings`,
    convs: `${prefix}-convs-v1`,
    active: `${prefix}-active`,
    draft: `${prefix}-draft`,
    presets: `${prefix}-presets`,
    session: `${prefix}-session-keys`,
  };
  const providerIds = cfg.providers;
  if (cfg.presetUrl) await loadPresetKeys(cfg.presetUrl);

  // ------------------------------------------------------------- shell
  root.innerHTML = shellHtml(studio);
  const $ = (sel) => root.querySelector(sel);
  const $$ = (sel) => [...root.querySelectorAll(sel)];
  const app = $(".llm");

  const ui = {
    side: $("#llm-side"),
    convList: $("#conv-list"),
    convEmpty: $("#conv-empty"),
    convSearch: $("#conv-search"),
    title: $("#conv-title"),
    settingsBtn: $("#settings-toggle"),
    settings: $("#settings-panel"),
    summary: $("#model-summary"),
    provider: $("#provider"),
    model: $("#model"),
    modelCustom: $("#model-custom"),
    modelsNote: $("#models-note"),
    key: $("#api-key"),
    keyHint: $("#key-hint"),
    remember: $("#remember-key"),
    preset: $("#preset"),
    system: $("#system-prompt"),
    temp: $("#temperature"),
    tempVal: $("#temp-value"),
    tempHint: $("#temp-hint"),
    topP: $("#top-p"),
    topPVal: $("#top-p-value"),
    maxTokens: $("#max-tokens"),
    stop: $("#stop-seq"),
    stream: $("#stream-toggle"),
    thread: $("#chat-messages"),
    jump: $("#jump-btn"),
    input: $("#chat-input"),
    send: $("#send-btn"),
    stopBtn: $("#stop-btn"),
    status: $("#llm-status"),
    count: $("#char-count"),
    chips: $("#attach-list"),
    // Lives on <body>: <main> is its own stacking context below the footer.
    toast: el("div", { class: "llm-toast", id: "llm-toast", role: "status", hidden: true }),
  };
  document.body.append(ui.toast);

  // ------------------------------------------------------------- state
  const state = {
    conv: null, // active conversation (null = unsaved new chat)
    busy: false,
    abort: null,
    attachments: [],
    view: "chat",
    cmp: { busy: false, abort: null, last: null },
    stick: true,
    storageWarned: false,
  };
  let convs = [];
  let S = loadSettings();
  let customPresets = store.get(KEYS.presets, []);

  function loadSettings() {
    const d = {
      provider: providerIds.includes("modal") && PROVIDERS.modal.presetKey ? "modal" : cfg.defaultProvider,
      models: {},
      loaded: {},
      keys: {},
      remember: true,
      system: "",
      temperature: 0.7,
      topP: 1,
      maxTokens: null,
      stop: "",
      stream: true,
      cmp: { provider: "", model: "" },
    };
    const raw = store.get(KEYS.settings, null);
    if (!raw) return d;
    const s = { ...d, ...raw };
    // Older versions of these pages stored one flat object.
    if (raw.systemPrompt != null && raw.system == null) s.system = raw.systemPrompt;
    if (raw.temperature != null) s.temperature = Number(raw.temperature) || 0;
    if (raw.model && !raw.models) s.models = { [raw.provider || d.provider]: raw.model };
    if (raw.apiKey && !raw.keys) s.keys = { [raw.provider || d.provider]: raw.apiKey };
    if (raw.maxTokens != null) s.maxTokens = Number(raw.maxTokens) || null;
    s.keys = { ...(s.keys || {}), ...(store.getSession(KEYS.session, {}) || {}) };
    if (!providerIds.includes(s.provider)) s.provider = d.provider;
    // Do not keep an API key for a provider this site can no longer call.
    s.keys = Object.fromEntries(Object.entries(s.keys).filter(([id]) => PROVIDERS[id]));
    return s;
  }

  let saveTimer = 0;
  function persistSettings() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const { keys, ...rest } = S;
      store.set(KEYS.settings, { ...rest, keys: S.remember ? keys : {} });
      if (S.remember) {
        try {
          sessionStorage.removeItem(KEYS.session);
        } catch {}
      } else store.setSession(KEYS.session, keys);
    }, 150);
  }

  const provider = () => PROVIDERS[S.provider];
  const getKey = (id) => PROVIDERS[id].presetKey || S.keys[id] || "";
  function currentModel() {
    return S.models[S.provider] || provider().models[0];
  }
  function modelList(id) {
    const base = S.loaded[id] && S.loaded[id].length ? S.loaded[id] : PROVIDERS[id].models;
    const cur = S.models[id];
    return cur && !base.includes(cur) ? [cur, ...base] : base;
  }
  function paramsFor() {
    return {
      temperature: S.temperature,
      topP: S.topP,
      maxTokens: S.maxTokens,
      stop: S.stop
        .split("\n")
        .map((x) => x.replace(/\\n/g, "\n"))
        .filter((x) => x !== ""),
    };
  }

  // ------------------------------------------------------------ toasts
  let toastTimer = 0;
  function toast(msg, action) {
    clearTimeout(toastTimer);
    ui.toast.replaceChildren(el("span", { text: msg }));
    if (action) {
      ui.toast.append(
        el("button", {
          type: "button",
          class: "llm-toast-btn",
          text: action.label,
          onclick: () => {
            ui.toast.hidden = true;
            action.fn();
          },
        }),
      );
    }
    ui.toast.hidden = false;
    toastTimer = setTimeout(() => (ui.toast.hidden = true), action ? 7000 : 3200);
  }

  // ----------------------------------------------------- conversations
  function loadConvs() {
    convs = store.get(KEYS.convs, null);
    if (!convs) {
      convs = [];
      // Migrate the single-chat history that llm-chat.html used to keep.
      const old = store.get("llm-chat-history", null);
      if (prefix === "llm-chat" && old && Array.isArray(old.history) && old.history.length) {
        try {
          convs = parseImport(JSON.stringify(old));
          persistConvs();
          store.remove("llm-chat-history");
        } catch {}
      }
    }
    convs.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // The list is kept newest first, so the oldest go when there are too many.
  function persistConvs() {
    if (convs.length > MAX_CONVS) {
      convs.length = MAX_CONVS;
      if (!state.capWarned) toast(`Only the ${MAX_CONVS} most recent chats are kept, so the oldest was removed. Export chats you want to keep.`);
      state.capWarned = true;
    }
    if (!store.set(KEYS.convs, convs) && !state.storageWarned) {
      state.storageWarned = true;
      toast("Browser storage is full, so this chat is not being saved. Export the chats you want and delete old ones.");
    }
  }

  /** A chat was used: it goes to the top of the list. */
  function touch(conv) {
    conv.updatedAt = Date.now();
    const i = convs.indexOf(conv);
    if (i > 0) convs.unshift(...convs.splice(i, 1));
  }

  // The same page in another tab writes the same list. Take its changes in, so
  // that this tab does not write over them.
  window.addEventListener("storage", (e) => {
    if (e.key !== KEYS.convs) return;
    const mine = state.conv;
    loadConvs();
    if (mine) {
      const i = convs.findIndex((c) => c.id === mine.id);
      if (state.busy || (i >= 0 && convs[i].updatedAt <= mine.updatedAt)) {
        // Ours is as new, or a reply is on its way into it.
        if (i >= 0) convs[i] = mine;
        else convs.unshift(mine);
      } else {
        state.conv = convs[i] || null;
        renderThread();
      }
    }
    renderConvList();
  });

  function newConv() {
    return { id: uid(), title: "New chat", createdAt: Date.now(), updatedAt: Date.now(), system: "", messages: [] };
  }

  function ensureConv() {
    if (!state.conv) {
      state.conv = newConv();
      convs.unshift(state.conv);
    }
    return state.conv;
  }

  function closeSide() {
    app.classList.remove("side-open");
    $("#side-toggle").setAttribute("aria-expanded", "false");
  }

  function stopIfBusy() {
    if (state.busy && state.abort) state.abort.abort();
  }

  function openConv(id) {
    stopIfBusy();
    state.conv = convs.find((c) => c.id === id) || null;
    store.set(KEYS.active, state.conv ? state.conv.id : null);
    state.attachments = [];
    renderChips();
    renderThread();
    renderConvList();
    closeSide();
    setView("chat");
  }

  function startNewChat() {
    stopIfBusy();
    state.conv = null;
    store.set(KEYS.active, null);
    state.attachments = [];
    renderChips();
    renderThread();
    renderConvList();
    closeSide();
    setView("chat");
    ui.input.focus();
  }

  function deleteConv(id) {
    const i = convs.findIndex((c) => c.id === id);
    if (i < 0) return;
    stopIfBusy();
    const [gone] = convs.splice(i, 1);
    const wasActive = state.conv && state.conv.id === id;
    if (wasActive) {
      state.conv = null;
      store.set(KEYS.active, null);
    }
    persistConvs();
    renderConvList();
    if (wasActive) renderThread();
    toast(`Deleted "${gone.title}".`, {
      label: "Undo",
      fn: () => {
        convs.splice(Math.min(i, convs.length), 0, gone);
        persistConvs();
        openConv(gone.id);
      },
    });
  }

  function renderConvList(typing = false) {
    const q = ui.convSearch.value.trim().toLowerCase();
    const list = convs.filter(
      (c) => !q || c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q)),
    );
    const items = list.map((c) => {
        const active = state.conv && state.conv.id === c.id;
        return el(
          "li",
          { class: "conv" + (active ? " is-active" : ""), "data-conv": c.id },
          el(
            "button",
            { type: "button", class: "conv-open", "data-id": c.id, "aria-current": active ? "true" : null },
            el("span", { class: "conv-title", text: c.title }),
            el("span", { class: "conv-date", text: fmtDay(c.updatedAt) }),
          ),
          el("button", {
            type: "button",
            class: "conv-del",
            "data-del": c.id,
            "aria-label": `Delete chat: ${c.title}`,
            text: "Delete",
          }),
        );
      });
    const focused = ui.convList.contains(document.activeElement) && document.activeElement.closest("[data-conv]")?.dataset.conv;
    const update = () => ui.convList.replaceChildren(...items);
    if (typing) update();
    else flip(() => ui.convList.children, update, { key: (li) => li.dataset.conv });
    if (focused) items.find((li) => li.dataset.conv === focused)?.querySelector(".conv-open").focus({ preventScroll: true });
    ui.convEmpty.hidden = list.length > 0;
    ui.convEmpty.textContent = convs.length ? "No chats match that search." : "Chats you start are saved here, in this browser only.";
    ui.title.value = state.conv ? state.conv.title : "";
  }

  // --------------------------------------------------------- the thread
  function emptyState() {
    const hasKey = !!getKey(S.provider);
    const box = el("div", { class: "empty-chat" });
    box.append(
      el("h2", { class: "empty-title", text: "Start a conversation" }),
      el("p", {
        class: "empty-lead",
        text: hasKey
          ? `Using ${provider().name}, ${currentModel()}. Replies stream in as they are written.`
          : "Add an API key in the settings, pick a model, and type below. Your key stays in this browser, and messages go straight to the provider.",
      }),
    );
    if (!hasKey)
      box.append(
        el("button", { type: "button", class: "btn btn-primary", "data-act-open-settings": "1", text: "Open settings" }),
      );
    box.append(
      el("p", { class: "empty-sub", text: "Try one of these:" }),
      el(
        "ul",
        { class: "starters" },
        ...STARTERS.map((s) => el("li", {}, el("button", { type: "button", class: "starter", "data-starter": s, text: s }))),
      ),
    );
    return box;
  }

  function renderThread() {
    ui.thread.replaceChildren();
    const msgs = state.conv ? state.conv.messages : [];
    if (!msgs.length) {
      ui.thread.append(emptyState());
    } else {
      msgs.forEach((m, i) => ui.thread.append(buildMsg(m, i === msgs.length - 1)));
    }
    ui.thread.scrollTop = ui.thread.scrollHeight;
    state.stick = true;
    ui.jump.hidden = true;
    updateEstimate();
  }

  function metaLine(m) {
    const meta = m.meta;
    if (!meta) return "";
    const bits = [];
    if (meta.provider && PROVIDERS[meta.provider]) bits.push(PROVIDERS[meta.provider].name);
    if (meta.model) bits.push(meta.model);
    if (meta.ms) bits.push(secs(meta.ms));
    if (meta.usage && (meta.usage.input || meta.usage.output)) {
      bits.push(`${formatCount(meta.usage.input)} in, ${formatCount(meta.usage.output)} out tokens`);
      if (meta.ms && meta.usage.output) bits.push(`${Math.round(meta.usage.output / (meta.ms / 1000))} tokens/s`);
    } else bits.push(`about ${formatCount(estimateTokens(m.content))} tokens out`);
    return bits.join(" · ");
  }

  function finishNote(meta) {
    if (!meta) return "";
    if (meta.failed) return "The connection dropped before the reply finished.";
    if (meta.stopped) return "Stopped before the reply finished.";
    const f = String(meta.finish || "").toLowerCase();
    if (f === "length" || f === "max_tokens" || f === "max_output_tokens") return "Cut off at the output token limit. Raise it in the settings and regenerate, or press Continue.";
    if (f === "incomplete") return "The connection closed before the provider said it was finished, so this reply may be cut short.";
    if (f === "refusal" || f.startsWith("blocked") || f === "safety" || f === "content_filter") return `The provider declined or filtered this reply (${meta.finish}).`;
    return "";
  }

  const cutShort = (meta) => !!meta && (meta.stopped || /^(length|max_tokens|max_output_tokens|incomplete)$/i.test(meta.finish || ""));

  /** `md`: the element the reply was streamed into, kept so that nothing is drawn twice. */
  function buildMsg(m, isLast, md) {
    const art = el("article", { class: `msg msg-${m.role}`, "data-id": m.id });
    const who = m.role === "user" ? "You" : (m.meta && m.meta.model) || "Assistant";
    art.append(el("header", { class: "msg-head" }, el("span", { class: "msg-role", text: who }), el("time", { text: fmtTime(m.ts) })));
    const body = el("div", { class: "msg-body" });
    if (m.role === "user") {
      body.classList.add("is-plain");
      body.textContent = m.content;
    } else {
      if (m.reasoning) body.append(reasoningBlock(m.reasoning));
      if (!md) {
        md = el("div", { class: "md" });
        md.innerHTML = renderMarkdown(m.content);
        finalize(md);
      }
      body.append(md);
    }
    art.append(body);
    if (m.attachments && m.attachments.length)
      art.append(
        el(
          "ul",
          { class: "llm-chips is-static" },
          ...m.attachments.map((a) => el("li", { class: "chip", text: `${a.name} (${formatCount(a.text.length)} chars)` })),
        ),
      );
    if (m.role === "assistant") {
      const ml = metaLine(m);
      const fn = finishNote(m.meta);
      if (ml) art.append(el("p", { class: "msg-meta", text: ml }));
      if (fn) art.append(el("p", { class: "msg-note", text: fn }));
    }
    const acts = el("div", { class: "msg-actions" });
    const btn = (act, label) => el("button", { type: "button", class: "msg-act", "data-act": act, text: label });
    if (m.versions && m.versions.length > 1) {
      const step = (by, label, sign) => {
        const b = btn(by < 0 ? "older" : "newer", sign);
        b.setAttribute("aria-label", label);
        b.disabled = !m.versions[m.v + by];
        return b;
      };
      acts.append(
        el(
          "span",
          { class: "msg-versions" },
          step(-1, "Show the reply before this one", "\u2190"),
          el("span", { class: "msg-version", text: `Reply ${m.v + 1} of ${m.versions.length}` }),
          step(1, "Show the reply after this one", "\u2192"),
        ),
      );
    }
    acts.append(btn("copy", "Copy"));
    if (m.role === "assistant" && isLast) {
      if (cutShort(m.meta)) acts.append(btn("continue", "Continue"));
      acts.append(btn("regen", "Regenerate"));
    }
    if (m.role === "user" && isLast) acts.append(btn("reply", "Get a reply"));
    if (m.role === "user") acts.append(btn("edit", "Edit and resend"));
    acts.append(btn("delete", "Delete"));
    art.append(acts);
    return art;
  }

  const artOf = (id) => [...ui.thread.querySelectorAll(".msg")].find((n) => n.dataset.id === id);

  /** Add one message below the others, without drawing them again. */
  function appendMsg(m) {
    ui.thread.querySelector(".empty-chat")?.remove();
    ui.thread.querySelectorAll("[data-act=regen], [data-act=continue], [data-act=reply]").forEach((b) => b.remove());
    const art = buildMsg(m, false);
    ui.thread.append(art);
    scrollToEnd(true);
    enter(art, { y: 18, duration: 320 });
  }

  function reasoningBlock(text) {
    const d = el("details", { class: "reasoning" }, el("summary", { text: "Reasoning" }), el("div", { class: "reasoning-body", text }));
    return d;
  }

  function showNotice(text, opts = {}) {
    removeNotices();
    const n = el("div", { class: "llm-notice", role: "alert" }, el("p", { text }));
    const row = el("div", { class: "llm-notice-actions" });
    if (opts.retry) row.append(el("button", { type: "button", class: "btn", "data-act-retry": "1", text: "Retry" }));
    if (opts.settings) row.append(el("button", { type: "button", class: "btn", "data-act-open-settings": "1", text: "Open settings" }));
    if (row.children.length) n.append(row);
    ui.thread.append(n);
    scrollToEnd(true);
    enter(n, { y: 10, duration: 260 });
  }
  function removeNotices() {
    ui.thread.querySelectorAll(".llm-notice").forEach((n) => n.remove());
  }

  function scrollToEnd(force) {
    if (force || state.stick) ui.thread.scrollTop = ui.thread.scrollHeight;
  }

  ui.thread.addEventListener("scroll", () => {
    const gap = ui.thread.scrollHeight - ui.thread.scrollTop - ui.thread.clientHeight;
    state.stick = gap < 80;
    ui.jump.hidden = gap < (state.busy ? 80 : 600);
  });
  ui.jump.addEventListener("click", () => {
    state.stick = true;
    scrollToEnd(true);
    ui.jump.hidden = true;
  });

  // ------------------------------------------------------- generating
  function liveMessage(modelName) {
    const art = el("article", { class: "msg msg-assistant is-live" });
    art.append(el("header", { class: "msg-head" }, el("span", { class: "msg-role", text: modelName }), el("time", { text: fmtTime(Date.now()) })));
    const body = el("div", { class: "msg-body" });
    const wait = el("p", { class: "wait" });
    wait.innerHTML = '<thinking-orb size="18" label="Waiting for the first words"></thinking-orb>';
    wait.append(el("span", { text: "Thinking" }));
    const md = el("div", { class: "md" });
    // A slow model looks like a broken one, so say how long it has been.
    const t0 = Date.now();
    const clock = setInterval(() => {
      if (!wait.isConnected || wait.hidden) return void (Date.now() - t0 > 2000 && clearInterval(clock));
      const s = Math.round((Date.now() - t0) / 1000);
      if (s >= 3) wait.lastChild.textContent = `${wait.dataset.word || "Thinking"}, ${s} s`;
    }, 1000);
    const reasoning = el("details", { class: "reasoning", hidden: true }, el("summary", { text: "Reasoning" }), el("div", { class: "reasoning-body" }));
    body.append(wait, reasoning, md);
    art.append(body);
    return { art, body, wait, md, reasoning, update: liveMarkdown(md) };
  }

  async function streamInto(live, { providerId, model, apiKey, messages, signal, onProgress }) {
    let acc = "";
    let reason = "";
    let timer = 0;
    let gap = 60;
    const flush = () => {
      timer = 0;
      const t0 = performance.now();
      if (acc) {
        live.wait.hidden = true;
        enter(live.update(acc), { y: 6, duration: 260 });
      }
      if (reason) {
        live.reasoning.hidden = false;
        live.reasoning.querySelector(".reasoning-body").textContent = reason;
        if (!acc && !live.wait.dataset.word) live.wait.lastChild.textContent = live.wait.dataset.word = "Reasoning";
      }
      onProgress && onProgress(acc);
      // A very long reply takes longer to draw: draw it less often.
      gap = Math.max(60, (performance.now() - t0) * 4);
    };
    const sched = () => {
      if (!timer) timer = setTimeout(flush, gap);
    };
    try {
      const r = await runChat({
        providerId,
        model,
        apiKey,
        system: S.system.trim(),
        messages,
        params: paramsFor(),
        stream: studio ? S.stream : true,
        signal,
        onDelta: (t) => {
          acc += t;
          sched();
        },
        onReasoning: (t) => {
          reason += t;
          sched();
        },
      });
      clearTimeout(timer);
      return { ...r, text: acc || r.text, reasoning: reason || r.reasoning };
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  function buildAssistant(r, providerId, model, extra = {}) {
    const m = {
      id: uid(),
      role: "assistant",
      content: r.text,
      ts: Date.now(),
      meta: {
        provider: providerId,
        model,
        ms: Math.round(r.totalMs || 0),
        ttft: r.ttftMs != null ? Math.round(r.ttftMs) : null,
        usage: r.usage || null,
        finish: r.finish || "",
        ...extra,
      },
    };
    if (r.reasoning) m.reasoning = String(r.reasoning).slice(0, 30000);
    return m;
  }

  /**
   * Ask for a reply to the conversation. `redo` is an assistant message to write
   * again: it stays saved until the new reply exists, and is kept as a version.
   */
  async function generate(redo = null) {
    const conv = state.conv;
    if (!conv || state.busy || !conv.messages.length) return;
    const providerId = S.provider;
    const model = currentModel();
    const apiKey = getKey(providerId);
    if (!apiKey) {
      showNotice(`Add your ${provider().name} API key in the settings, then try again.`, { settings: true, retry: true });
      openSettings(true);
      return;
    }
    removeNotices();
    conv.system = S.system;
    // Clearing the chat gives it a new list, so a late reply cannot land in it.
    const msgs = conv.messages;
    const upTo = redo ? msgs.indexOf(redo) : msgs.length;
    const messages = msgs.slice(0, upTo).map((m) => ({ role: m.role, content: messageWithAttachments(m) }));
    const live = liveMessage(model);
    const old = redo && artOf(redo.id);
    if (old) old.replaceWith(live.art);
    else ui.thread.append(live.art);
    ui.thread.querySelectorAll("[data-act=reply]").forEach((b) => b.remove());
    enter(live.art, { y: 10, duration: 260 });
    state.stick = true;
    scrollToEnd(true);

    state.busy = true;
    state.abort = new AbortController();
    ui.thread.setAttribute("aria-busy", "true");
    updateControls();
    setStatus(true, `Generating with ${model}`);

    const visible = () => state.conv === conv && conv.messages === msgs && live.art.isConnected;
    const commit = (r, extra) => {
      const msg = buildAssistant(r, providerId, model, extra);
      if (redo) {
        const part = ({ content, reasoning, meta, ts }) => ({ content, reasoning, meta, ts });
        msg.versions = [...(redo.versions || [part(redo)]), part(msg)];
        msg.v = msg.versions.length - 1;
        msgs.splice(upTo, 1, msg);
      } else msgs.push(msg);
      touch(conv);
      persistConvs();
      if (visible()) {
        // the previous "Regenerate" belongs only to the newest assistant message
        ui.thread.querySelectorAll("[data-act=regen], [data-act=continue]").forEach((b) => b.remove());
        live.update(msg.content, true);
        const art = buildMsg(msg, true, live.md);
        live.art.replaceWith(art);
        enter(art.querySelectorAll(".msg-meta, .msg-note, .msg-actions"), { y: 6, stagger: 50, duration: 280 });
        scrollToEnd(false);
      }
      renderConvList();
    };
    // Nothing was written: put back what was there before.
    const giveUp = () => {
      const here = visible();
      if (here && redo) live.art.replaceWith(buildMsg(redo, true));
      else live.art.remove();
      const last = msgs[msgs.length - 1];
      if (here && last.role === "user") artOf(last.id)?.replaceWith(buildMsg(last, true));
      return here;
    };

    try {
      const r = await streamInto(live, {
        providerId,
        model,
        apiKey,
        messages,
        signal: state.abort.signal,
        onProgress: (acc) => {
          scrollToEnd(false);
          ui.jump.hidden = state.stick;
          setStatus(true, `Generating with ${model}`, `about ${formatCount(estimateTokens(acc))} tokens so far`);
        },
      });
      if (!r.text.trim()) {
        if (giveUp())
          showNotice(
            `${PROVIDERS[providerId].name} returned an empty reply${r.finish ? ` (finish reason: ${r.finish})` : ""}. Some models spend the whole output limit on reasoning: try raising max output tokens.`,
            { retry: true },
          );
      } else {
        commit(r);
        if (r.notes && r.notes.length) toast(r.notes.join(" "));
      }
    } catch (err) {
      const p = err && err.partial;
      const stopped = err && err.name === "AbortError";
      if (p && p.text.trim()) commit(p, stopped ? { stopped: true } : { stopped: true, failed: true });
      else giveUp();
      if (!stopped && state.conv === conv)
        showNotice(err && err.message ? err.message : "Something went wrong.", {
          retry: true,
          settings: err && (err.kind === "auth" || err.kind === "notfound"),
        });
    } finally {
      state.busy = false;
      state.abort = null;
      ui.thread.removeAttribute("aria-busy");
      setStatus(false);
      updateControls();
      updateEstimate();
    }
  }

  function setStatus(busy, text, count = "") {
    ui.status.setAttribute("aria-live", busy ? "polite" : "off");
    if (!busy) {
      ui.status.textContent = touchOnly.matches ? "Enter adds a line." : "Enter sends. Shift+Enter adds a line.";
      return;
    }
    if (!ui.status.querySelector("thinking-orb")) {
      // The running count is hidden from screen readers, which would read every change.
      ui.status.innerHTML = '<thinking-orb size="16" label="Generating reply"></thinking-orb><span></span><span class="llm-count" aria-hidden="true"></span>';
    }
    const [say, live] = ui.status.querySelectorAll("span");
    if (say.textContent !== text) say.textContent = text;
    live.textContent = count;
  }

  function updateControls() {
    ui.send.disabled = state.busy;
    ui.stopBtn.hidden = !state.busy;
    ui.send.hidden = state.busy;
  }

  async function sendMessage() {
    const text = ui.input.value.trim();
    if (state.busy) {
      if (text) toast("The model is still replying. Wait for it to finish, or press Stop.");
      return;
    }
    if (!text && !state.attachments.length) return;
    if (text.length > 200000) {
      toast("That message is over 200,000 characters. Split it or attach it as a file.");
      return;
    }
    if (!getKey(S.provider)) {
      removeNotices();
      showNotice(`Add your ${provider().name} API key in the settings, then send again.`, { settings: true });
      openSettings(true);
      return;
    }
    const conv = ensureConv();
    const first = conv.messages.length === 0;
    const msg = { id: uid(), role: "user", content: text, ts: Date.now() };
    if (state.attachments.length) msg.attachments = state.attachments.map((a) => ({ name: a.name, text: a.text }));
    conv.messages.push(msg);
    if (first && !conv.titled) conv.title = titleFrom(text || (msg.attachments && msg.attachments[0].name));
    touch(conv);
    persistConvs();
    store.set(KEYS.active, conv.id);
    ui.input.value = "";
    keepDraft();
    autosize();
    state.attachments = [];
    renderChips();
    removeNotices();
    appendMsg(msg);
    renderConvList();
    await generate();
    // Ready for the next message, unless the reader has moved on. On a phone
    // this would open the keyboard over the reply.
    const at = document.activeElement;
    if (!touchOnly.matches && (!at || at === document.body || composer.contains(at))) ui.input.focus({ preventScroll: true });
  }

  // ------------------------------------------------- message actions
  ui.thread.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.classList.contains("code-copy")) {
      const code = t.closest(".code-block").querySelector("code");
      copyText(code ? code.textContent : "", t);
      return;
    }
    if (t.dataset.starter) {
      ui.input.value = t.dataset.starter;
      autosize();
      updateEstimate();
      ui.input.focus();
      return;
    }
    if (t.hasAttribute("data-act-open-settings")) return openSettings(true);
    if (t.hasAttribute("data-act-retry")) {
      // A reply that broke off on an error is kept for reading, but a retry must
      // not send it back to the model as if it were a finished answer.
      const c = state.conv;
      const last = c && c.messages[c.messages.length - 1];
      return generate(last && last.role === "assistant" ? last : null);
    }
    const act = t.dataset.act;
    if (!act) return;
    const art = t.closest(".msg");
    const conv = state.conv;
    if (!art || !conv) return;
    const idx = conv.messages.findIndex((m) => m.id === art.dataset.id);
    if (idx < 0) return;
    const m = conv.messages[idx];
    if (act === "copy") return copyText(m.content, t);
    if (state.busy) return toast("Wait for the reply to finish, or press Stop.");
    if (act === "regen") {
      generate(m);
    } else if (act === "reply") {
      generate();
    } else if (act === "continue") {
      const ask = { id: uid(), role: "user", content: "Continue from exactly where you stopped.", ts: Date.now() };
      conv.messages.push(ask);
      touch(conv);
      persistConvs();
      appendMsg(ask);
      generate();
    } else if (act === "older" || act === "newer") {
      const v = m.v + (act === "older" ? -1 : 1);
      if (!m.versions[v]) return;
      Object.assign(m, { reasoning: undefined, meta: undefined }, m.versions[v], { v });
      persistConvs();
      const now = buildMsg(m, idx === conv.messages.length - 1);
      art.replaceWith(now);
      enter(now.querySelector(".msg-body"), { x: act === "older" ? -18 : 18, y: 0, duration: 260 });
      (now.querySelector(`[data-act=${act}]:not(:disabled)`) || now.querySelector("[data-act=older]:not(:disabled), [data-act=newer]:not(:disabled)")).focus({ preventScroll: true });
      updateEstimate();
    } else if (act === "delete") {
      const removed = conv.messages.splice(idx, m.role === "user" && conv.messages[idx + 1] && conv.messages[idx + 1].role === "assistant" ? 2 : 1);
      conv.updatedAt = Date.now();
      persistConvs();
      renderThread();
      renderConvList();
      toast("Message deleted.", {
        label: "Undo",
        fn: () => {
          conv.messages.splice(idx, 0, ...removed);
          persistConvs();
          if (state.conv === conv) renderThread();
        },
      });
    } else if (act === "edit") {
      startEdit(art, conv, idx);
    }
  });

  function startEdit(art, conv, idx) {
    const m = conv.messages[idx];
    const body = art.querySelector(".msg-body");
    const ta = el("textarea", { class: "edit-box", rows: "3", "aria-label": "Edit your message" });
    ta.value = m.content;
    const row = el(
      "div",
      { class: "edit-row" },
      el("button", {
        type: "button",
        class: "btn btn-primary",
        text: "Save and resend",
        onclick: () => {
          const v = ta.value.trim();
          if (!v && !(m.attachments && m.attachments.length)) return;
          const before = conv.messages;
          conv.messages = [...before.slice(0, idx), { ...m, content: v, ts: Date.now() }];
          touch(conv);
          persistConvs();
          renderThread();
          renderConvList();
          if (before.length > idx + 1)
            toast("Message changed. The messages after it were removed.", {
              label: "Undo",
              fn: () => {
                stopIfBusy();
                conv.messages = before;
                persistConvs();
                if (state.conv === conv) renderThread();
              },
            });
          generate();
        },
      }),
      el("button", { type: "button", class: "btn", text: "Cancel", onclick: () => renderThread() }),
    );
    body.replaceChildren(ta, row);
    art.querySelector(".msg-actions").hidden = true;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }

  async function copyText(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = el("textarea", { style: "position:fixed;opacity:0" });
      ta.value = text;
      document.body.append(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } catch {}
      ta.remove();
    }
    if (btn) {
      const old = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(() => (btn.textContent = old), 1400);
    }
  }

  // -------------------------------------------------------- composer
  function autosize() {
    ui.input.style.height = "auto";
    ui.input.style.height = Math.min(ui.input.scrollHeight, 220) + "px";
  }

  function contextTokens() {
    let n = estimateTokens(S.system);
    if (state.conv) for (const m of state.conv.messages) n += estimateTokens(messageWithAttachments(m)) + 4;
    return n;
  }

  function updateEstimate() {
    const chars = ui.input.value.length;
    const draft = estimateTokens(ui.input.value) + state.attachments.reduce((s, a) => s + estimateTokens(a.text), 0);
    const ctx = contextTokens() + draft;
    ui.count.textContent = `${chars.toLocaleString()} char${chars === 1 ? "" : "s"} · about ${formatCount(ctx)} tokens in context`;
    ui.count.classList.toggle("is-warn", ctx > 100000);
    ui.count.title = "Estimate at about four characters per token. The provider's own count is shown under each reply when it reports one.";
  }

  /** What is typed but not sent yet survives a reload of this tab. */
  const keepDraft = () => store.setSession(KEYS.draft, ui.input.value);
  ui.input.addEventListener("input", () => {
    autosize();
    updateEstimate();
    keepDraft();
  });
  ui.input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && (!touchOnly.matches || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      sendMessage();
    }
  });
  $("#composer").addEventListener("submit", (e) => {
    e.preventDefault();
    sendMessage();
  });
  ui.stopBtn.addEventListener("click", () => stopIfBusy());
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!ui.settings.hidden) closeSettings();
      else if (app.classList.contains("side-open")) {
        closeSide();
        $("#side-toggle").focus();
      } else if (state.busy) stopIfBusy();
    }
  });

  // attachments (text files only)
  function renderChips() {
    ui.chips.hidden = !state.attachments.length;
    ui.chips.replaceChildren(
      ...state.attachments.map((a, i) =>
        el(
          "li",
          { class: "chip" },
          el("span", { text: `${a.name} (${formatCount(a.text.length)} chars)` }),
          el("button", {
            type: "button",
            class: "chip-x",
            "aria-label": `Remove ${a.name}`,
            text: "Remove",
            onclick: () => {
              state.attachments.splice(i, 1);
              renderChips();
              updateEstimate();
            },
          }),
        ),
      ),
    );
    updateEstimate();
  }
  async function addFiles(files) {
    for (const f of files) {
      if (f.size > MAX_ATTACH) {
        toast(`${f.name} is larger than ${MAX_ATTACH / 1024} KB. Paste the relevant part instead.`);
        continue;
      }
      let text;
      try {
        text = await f.text();
      } catch {
        toast(`Could not read ${f.name}.`);
        continue;
      }
      if (/\u0000/.test(text.slice(0, 2000))) {
        toast(`${f.name} looks like a binary file. Only text files can be attached.`);
        continue;
      }
      state.attachments.push({ name: f.name, text });
    }
    renderChips();
  }
  const attachInput = $("#attach-file");
  attachInput.accept = ATTACH_ACCEPT;
  $("#attach-btn").addEventListener("click", () => attachInput.click());
  attachInput.addEventListener("change", () => {
    addFiles([...attachInput.files]);
    attachInput.value = "";
  });
  const composer = $("#composer");
  composer.addEventListener("dragover", (e) => {
    if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) {
      e.preventDefault();
      composer.classList.add("is-drop");
    }
  });
  composer.addEventListener("dragleave", () => composer.classList.remove("is-drop"));
  composer.addEventListener("drop", (e) => {
    composer.classList.remove("is-drop");
    if (e.dataTransfer && e.dataTransfer.files.length) {
      e.preventDefault();
      addFiles([...e.dataTransfer.files]);
    }
  });

  // --------------------------------------------------------- settings
  function openSettings(focusKey) {
    ui.settings.hidden = false;
    ui.settingsBtn.setAttribute("aria-expanded", "true");
    if (focusKey && !getKey(S.provider)) ui.key.focus();
  }
  function closeSettings() {
    ui.settings.hidden = true;
    ui.settingsBtn.setAttribute("aria-expanded", "false");
  }
  ui.settingsBtn.addEventListener("click", () => {
    if (ui.settings.hidden) openSettings(false);
    else closeSettings();
  });
  $("#settings-done").addEventListener("click", () => {
    closeSettings();
    ui.settingsBtn.focus();
  });

  function fillProviders() {
    for (const sel of [ui.provider, $("#cmp-provider")]) {
      if (!sel) continue;
      sel.replaceChildren(...providerIds.map((id) => el("option", { value: id, text: PROVIDERS[id].name })));
    }
  }

  function fillModels() {
    const list = modelList(S.provider);
    ui.model.replaceChildren(
      ...list.map((m) => el("option", { value: m, text: m })),
      el("option", { value: "__custom", text: "Other model id..." }),
    );
    ui.model.value = currentModel();
    ui.modelCustom.hidden = true;
  }

  function syncForm() {
    ui.provider.value = S.provider;
    fillModels();
    const p = provider();
    ui.key.value = getKey(S.provider);
    ui.key.readOnly = !!p.presetKey;
    ui.remember.checked = S.remember;
    ui.system.value = S.system;
    ui.temp.value = S.temperature;
    ui.tempVal.textContent = String(S.temperature);
    ui.topP.value = S.topP;
    ui.topPVal.textContent = String(S.topP);
    ui.maxTokens.value = S.maxTokens || "";
    ui.maxTokens.placeholder = p.maxTokens || p.defaultMax ? `${p.maxTokens || p.defaultMax} (default)` : "Provider default";
    ui.stop.value = S.stop;
    ui.stream.checked = S.stream;
    ui.modelsNote.textContent = p.modelsUrl ? "" : "This provider has no model list endpoint.";
    $("#models-refresh").disabled = !p.modelsUrl;
    refreshKeyHint();
    refreshSamplingHint();
    refreshSummary();
    fillPresets();
  }

  function refreshKeyHint() {
    const p = provider();
    const k = ui.key.value.trim();
    ui.keyHint.replaceChildren();
    if (p.presetKey) {
      ui.keyHint.textContent = "Ready to use. This site supplies a shared demo key for this provider.";
      return;
    }
    if (k && p.keyPrefix && !k.startsWith(p.keyPrefix)) {
      ui.keyHint.append(`This does not look like a ${p.name} key (they start with ${p.keyPrefix}). It is sent as typed, so check it if requests fail. `);
    } else if (!k) {
      ui.keyHint.append("Stored in this browser only. ");
    }
    if (p.keyUrl) ui.keyHint.append(el("a", { href: p.keyUrl, target: "_blank", rel: "noopener noreferrer", text: `Get a ${p.name} key` }));
  }

  function refreshSamplingHint() {
    const ig = ignoresSampling(S.provider, currentModel());
    ui.temp.disabled = ig;
    ui.topP.disabled = ig;
    ui.tempHint.textContent = ig ? "This model ignores temperature and top p, so they are not sent." : "Lower is more focused, higher is more varied.";
  }

  function refreshSummary() {
    const k = getKey(S.provider);
    ui.summary.textContent = k ? `${provider().name} · ${currentModel()}` : `${provider().name}: add API key`;
    ui.settingsBtn.classList.toggle("btn-primary", !k);
    $("#cmp-a-label") && ($("#cmp-a-label").textContent = `${provider().name} · ${currentModel()}`);
  }

  ui.provider.addEventListener("change", () => {
    S.provider = ui.provider.value;
    syncForm();
    persistSettings();
    if (!state.conv || !state.conv.messages.length) renderThread();
  });
  ui.model.addEventListener("change", () => {
    if (ui.model.value === "__custom") {
      ui.modelCustom.hidden = false;
      ui.modelCustom.value = "";
      ui.modelCustom.focus();
      return;
    }
    S.models[S.provider] = ui.model.value;
    ui.modelCustom.hidden = true;
    refreshSamplingHint();
    refreshSummary();
    persistSettings();
  });
  ui.modelCustom.addEventListener("change", () => {
    const v = ui.modelCustom.value.trim();
    if (!v) return;
    S.models[S.provider] = v;
    fillModels();
    refreshSamplingHint();
    refreshSummary();
    persistSettings();
  });
  $("#models-refresh").addEventListener("click", async () => {
    const btn = $("#models-refresh");
    const id = S.provider;
    ui.modelsNote.textContent = "Loading models...";
    btn.disabled = true;
    try {
      const ids = await listModels(id, getKey(id));
      if (!ids.length) throw new Error("The provider returned no models for this key.");
      S.loaded[id] = ids;
      // The built-in default may not be offered to this key. Without a choice
      // of the user's own the select would show nothing, so pick a listed model.
      let picked = "";
      if (!S.models[id] && !ids.includes(PROVIDERS[id].models[0])) {
        picked = ids[0];
        S.models[id] = picked;
      }
      if (id === S.provider) {
        fillModels();
        refreshSamplingHint();
        refreshSummary();
        ui.modelsNote.textContent = `Loaded ${ids.length} models from ${PROVIDERS[id].name}.` + (picked ? ` ${PROVIDERS[id].models[0]} is not available to this key, so ${picked} is selected.` : "");
      }
      persistSettings();
    } catch (err) {
      ui.modelsNote.textContent = err.message;
    } finally {
      btn.disabled = !provider().modelsUrl;
    }
  });
  ui.key.addEventListener("input", () => {
    if (provider().presetKey) return;
    S.keys[S.provider] = ui.key.value.trim();
    refreshKeyHint();
    refreshSummary();
    persistSettings();
  });
  ui.key.addEventListener("change", () => {
    if (!state.conv || !state.conv.messages.length) renderThread();
  });
  $("#key-toggle").addEventListener("click", (e) => {
    const show = ui.key.type === "password";
    ui.key.type = show ? "text" : "password";
    e.currentTarget.textContent = show ? "Hide" : "Show";
    e.currentTarget.setAttribute("aria-pressed", String(show));
  });
  ui.remember.addEventListener("change", () => {
    S.remember = ui.remember.checked;
    persistSettings();
    toast(S.remember ? "Keys are saved in this browser's local storage." : "Keys are kept for this tab only and cleared when it closes.");
  });
  $("#forget-keys").addEventListener("click", () => {
    S.keys = {};
    persistSettings();
    ui.key.value = provider().presetKey || "";
    refreshKeyHint();
    refreshSummary();
    toast("Saved API keys removed from this browser.");
  });
  $("#reset-settings").addEventListener("click", () => {
    const keys = S.keys;
    const remember = S.remember;
    const loaded = S.loaded;
    S = { ...loadDefaults(), keys, remember, loaded };
    syncForm();
    persistSettings();
    toast("Settings reset. Your keys and chats were kept.");
  });
  function loadDefaults() {
    return {
      provider: cfg.defaultProvider,
      models: {},
      system: "",
      temperature: 0.7,
      topP: 1,
      maxTokens: null,
      stop: "",
      stream: true,
      cmp: { provider: "", model: "" },
    };
  }

  ui.system.addEventListener("input", () => {
    S.system = ui.system.value;
    const match = allPresets().find((p) => p.text === S.system);
    ui.preset.value = match ? match.key : "";
    $("#preset-del-btn").hidden = !(match && match.custom);
    persistSettings();
    updateEstimate();
  });
  ui.temp.addEventListener("input", () => {
    S.temperature = Number(ui.temp.value);
    ui.tempVal.textContent = String(S.temperature);
    persistSettings();
  });
  ui.topP.addEventListener("input", () => {
    S.topP = Number(ui.topP.value);
    ui.topPVal.textContent = String(S.topP);
    persistSettings();
  });
  ui.maxTokens.addEventListener("change", () => {
    const n = parseInt(ui.maxTokens.value, 10);
    S.maxTokens = n > 0 ? Math.min(n, 400000) : null;
    ui.maxTokens.value = S.maxTokens || "";
    persistSettings();
  });
  ui.stop.addEventListener("input", () => {
    S.stop = ui.stop.value;
    persistSettings();
  });
  ui.stream.addEventListener("change", () => {
    S.stream = ui.stream.checked;
    persistSettings();
  });

  // presets
  function allPresets() {
    return [
      ...PRESETS.map((p) => ({ ...p, key: "b:" + p.name, custom: false })),
      ...customPresets.map((p) => ({ ...p, key: "c:" + p.name, custom: true })),
    ];
  }
  function fillPresets() {
    const opts = [el("option", { value: "", text: "Choose a preset" })];
    const builtin = el("optgroup", { label: "Built in" }, ...PRESETS.map((p) => el("option", { value: "b:" + p.name, text: p.name })));
    opts.push(builtin);
    if (customPresets.length)
      opts.push(el("optgroup", { label: "Yours" }, ...customPresets.map((p) => el("option", { value: "c:" + p.name, text: p.name }))));
    ui.preset.replaceChildren(...opts);
    const match = allPresets().find((p) => p.text === S.system);
    ui.preset.value = match ? match.key : "";
    $("#preset-del-btn").hidden = !(match && match.custom);
  }
  ui.preset.addEventListener("change", () => {
    const p = allPresets().find((x) => x.key === ui.preset.value);
    if (!p) return;
    const prev = S.system;
    const wasPreset = !prev.trim() || allPresets().some((x) => x.text === prev);
    S.system = p.text;
    ui.system.value = p.text;
    $("#preset-del-btn").hidden = !p.custom;
    persistSettings();
    updateEstimate();
    if (!wasPreset)
      toast("Replaced your system prompt.", {
        label: "Undo",
        fn: () => {
          S.system = prev;
          ui.system.value = prev;
          fillPresets();
          persistSettings();
          updateEstimate();
        },
      });
  });
  $("#preset-save-btn").addEventListener("click", () => {
    if (!ui.system.value.trim()) return toast("Write a system prompt first, then save it as a preset.");
    $("#preset-save-row").hidden = false;
    $("#preset-name").focus();
  });
  $("#preset-save-cancel").addEventListener("click", () => ($("#preset-save-row").hidden = true));
  $("#preset-save-ok").addEventListener("click", () => {
    const name = $("#preset-name").value.trim().slice(0, 40);
    if (!name) return $("#preset-name").focus();
    customPresets = customPresets.filter((p) => p.name !== name);
    customPresets.push({ name, text: ui.system.value });
    store.set(KEYS.presets, customPresets);
    $("#preset-save-row").hidden = true;
    $("#preset-name").value = "";
    fillPresets();
    ui.preset.value = "c:" + name;
    $("#preset-del-btn").hidden = false;
    toast(`Saved preset "${name}".`);
  });
  $("#preset-del-btn").addEventListener("click", () => {
    const p = allPresets().find((x) => x.key === ui.preset.value && x.custom);
    if (!p) return;
    customPresets = customPresets.filter((x) => x.name !== p.name);
    store.set(KEYS.presets, customPresets);
    fillPresets();
    toast(`Deleted preset "${p.name}".`);
  });

  // ------------------------------------------- conversations: wiring
  $("#new-chat-btn").addEventListener("click", startNewChat);
  ui.convSearch.addEventListener("input", () => renderConvList(true));
  ui.convList.addEventListener("click", (e) => {
    const open = e.target.closest(".conv-open");
    if (open) return openConv(open.dataset.id);
    const del = e.target.closest(".conv-del");
    if (del) deleteConv(del.dataset.del);
  });
  ui.title.addEventListener("change", () => {
    if (!state.conv) {
      ui.title.value = "";
      return;
    }
    state.conv.title = ui.title.value.trim().slice(0, 120) || "New chat";
    state.conv.titled = true;
    persistConvs();
    renderConvList();
  });
  ui.title.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      ui.title.blur();
    }
  });
  $("#side-toggle").addEventListener("click", () => {
    const open = app.classList.toggle("side-open");
    $("#side-toggle").setAttribute("aria-expanded", String(open));
    if (open) $("#side-close").focus({ preventScroll: true });
  });
  // On narrow screens the chat list is a drawer that covers the toggle button,
  // so it needs its own way out.
  $("#side-close").addEventListener("click", () => {
    closeSide();
    $("#side-toggle").focus();
  });

  function clearChat() {
    const conv = state.conv;
    if (!conv || !conv.messages.length) return toast("There is nothing to clear.");
    stopIfBusy();
    const old = conv.messages;
    conv.messages = [];
    touch(conv);
    persistConvs();
    renderThread();
    toast("Chat cleared.", {
      label: "Undo",
      fn: () => {
        conv.messages = old;
        persistConvs();
        if (state.conv === conv) renderThread();
      },
    });
  }
  $("#clear-btn").addEventListener("click", () => {
    $("#export-menu").open = false;
    clearChat();
  });

  // export / import
  const stamp = () => new Date().toISOString().slice(0, 10);
  const slug = (s) => (s || "chat").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "chat";
  function exportCurrent(fmt) {
    const c = state.conv;
    if (!c || !c.messages.length) return toast("There is no chat to export yet.");
    const base = `${slug(c.title)}-${stamp()}`;
    if (fmt === "md") download(base + ".md", toMarkdown(c), "text/markdown");
    else if (fmt === "txt") download(base + ".txt", toText(c), "text/plain");
    else download(base + ".json", toJSON([c]), "application/json");
    toast("Chat exported. API keys are never included.");
  }
  $("#export-menu").addEventListener("click", (e) => {
    const b = e.target.closest("[data-export]");
    if (!b) return;
    exportCurrent(b.dataset.export);
    $("#export-menu").open = false;
  });
  document.addEventListener("click", (e) => {
    const m = $("#export-menu");
    if (m.open && !m.contains(e.target)) m.open = false;
  });
  $("#export-all-btn").addEventListener("click", () => {
    if (!convs.length) return toast("There are no chats to export yet.");
    download(`${prefix}-all-${stamp()}.json`, toJSON(convs), "application/json");
    toast(`Exported ${convs.length} chat${convs.length === 1 ? "" : "s"}. API keys are never included.`);
  });
  const importFile = $("#import-file");
  $("#import-btn").addEventListener("click", () => importFile.click());
  importFile.addEventListener("change", async () => {
    const f = importFile.files[0];
    importFile.value = "";
    if (!f) return;
    try {
      const imported = parseImport(await f.text());
      convs.unshift(...imported);
      convs.sort((a, b) => b.updatedAt - a.updatedAt);
      persistConvs();
      openConv(imported[0].id);
      toast(`Imported ${imported.length} chat${imported.length === 1 ? "" : "s"}.`);
    } catch (err) {
      toast(err.message || "Could not import that file.");
    }
  });

  // -------------------------------------------------------- compare
  function setView(v) {
    if (!studio) v = "chat";
    state.view = v;
    $("#view-chat").hidden = v !== "chat";
    const cmpView = $("#view-compare");
    if (cmpView) cmpView.hidden = v !== "compare";
    $$("#view-tabs [role=tab]").forEach((t) => {
      const on = t.dataset.view === v;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    });
    $("#export-menu").hidden = v === "compare";
  }

  fillProviders();
  if (studio) {
    $$("#view-tabs [role=tab]").forEach((t) => t.addEventListener("click", () => setView(t.dataset.view)));
    $("#view-tabs").addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      setView(state.view === "chat" ? "compare" : "chat");
      $(`#view-tabs [data-view=${state.view}]`).focus();
    });
    initCompare();
  }

  function initCompare() {
    const cp = $("#cmp-provider");
    const cm = $("#cmp-model");
    const cc = $("#cmp-model-custom");
    const ck = $("#cmp-key");
    if (!S.cmp.provider || !providerIds.includes(S.cmp.provider)) {
      // Skip the demo-only provider unless the site supplies a key for it:
      // visitors have none, so it would be a dead default for model B.
      const usable = (id) => id !== S.provider && (!PROVIDERS[id].studioOnly || PROVIDERS[id].presetKey);
      S.cmp.provider = providerIds.find(usable) || providerIds.find((id) => id !== S.provider) || S.provider;
    }
    const cmpModel = () => S.cmp.model || PROVIDERS[S.cmp.provider].models[0];
    const fill = () => {
      cp.value = S.cmp.provider;
      const base = S.loaded[S.cmp.provider] && S.loaded[S.cmp.provider].length ? S.loaded[S.cmp.provider] : PROVIDERS[S.cmp.provider].models;
      const cur = cmpModel();
      const list = base.includes(cur) ? base : [cur, ...base];
      cm.replaceChildren(...list.map((m) => el("option", { value: m, text: m })), el("option", { value: "__custom", text: "Other model id..." }));
      cm.value = cur;
      cc.hidden = true;
      const need = !getKey(S.cmp.provider);
      $("#cmp-key-field").hidden = !need;
      ck.value = "";
    };
    fill();
    cp.addEventListener("change", () => {
      S.cmp.provider = cp.value;
      S.cmp.model = "";
      fill();
      persistSettings();
    });
    cm.addEventListener("change", () => {
      if (cm.value === "__custom") {
        cc.hidden = false;
        cc.focus();
        return;
      }
      S.cmp.model = cm.value;
      persistSettings();
    });
    cc.addEventListener("change", () => {
      if (!cc.value.trim()) return;
      S.cmp.model = cc.value.trim();
      fill();
      persistSettings();
    });
    ck.addEventListener("input", () => {
      S.keys[S.cmp.provider] = ck.value.trim();
      persistSettings();
      refreshSummary();
    });
    const run = $("#cmp-run");
    const stop = $("#cmp-stop");
    const prompt = $("#cmp-prompt");
    prompt.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        runCompare();
      }
    });
    run.addEventListener("click", runCompare);
    stop.addEventListener("click", () => state.cmp.abort && state.cmp.abort.abort());

    const sides = ["a", "b"];
    const pane = (s) => ({
      title: $(`#cmp-${s}-title`),
      stats: $(`#cmp-${s}-stats`),
      body: $(`#cmp-${s}-body`),
      actions: $(`#cmp-${s}-actions`),
    });

    async function runCompare() {
      if (state.cmp.busy) return;
      const text = prompt.value.trim();
      if (!text) return prompt.focus();
      const targets = {
        a: { providerId: S.provider, model: currentModel() },
        b: { providerId: S.cmp.provider, model: cmpModel() },
      };
      for (const s of sides) {
        targets[s].apiKey = getKey(targets[s].providerId);
        if (!targets[s].apiKey) {
          toast(`Add a ${PROVIDERS[targets[s].providerId].name} API key for model ${s.toUpperCase()} first.`);
          if (s === "a") openSettings(true);
          return;
        }
      }
      state.cmp.busy = true;
      state.cmp.abort = new AbortController();
      state.cmp.last = { prompt: text, a: null, b: null };
      run.hidden = true;
      stop.hidden = false;
      $("#cmp-status").innerHTML = '<thinking-orb size="16" label="Running both models"></thinking-orb><span>Running both models</span>';
      const messages = [{ role: "user", content: text }];
      await Promise.all(
        sides.map(async (s) => {
          const p = pane(s);
          const t = targets[s];
          p.title.textContent = `${PROVIDERS[t.providerId].name} · ${t.model}`;
          p.stats.textContent = "";
          p.actions.hidden = true;
          p.body.replaceChildren();
          const live = liveMessage(t.model);
          p.body.append(live.body);
          try {
            const r = await streamInto(live, { ...t, messages, signal: state.cmp.abort.signal });
            finishPane(s, p, live, r, t, false);
          } catch (err) {
            if (err && err.name === "AbortError") {
              if (err.partial && err.partial.text) finishPane(s, p, live, err.partial, t, true);
              else live.body.replaceChildren(el("p", { class: "msg-note", text: "Stopped." }));
            } else {
              if (err.partial && err.partial.text) finishPane(s, p, live, err.partial, t, true);
              live.body.append(el("p", { class: "msg-note is-error", text: err.message || "Something went wrong." }));
            }
          }
        }),
      );
      state.cmp.busy = false;
      state.cmp.abort = null;
      run.hidden = false;
      stop.hidden = true;
      $("#cmp-status").textContent = "";
    }

    function finishPane(s, p, live, r, t, stopped) {
      live.wait.remove();
      live.update(r.text, true);
      const note = finishNote({ finish: r.finish, stopped });
      if (!r.text.trim()) live.body.append(el("p", { class: "msg-note", text: "This model returned an empty reply. It may have spent the whole output limit on reasoning: try raising max output tokens." }));
      else if (note) live.body.append(el("p", { class: "msg-note", text: note }));
      const out = r.usage ? r.usage.output : estimateTokens(r.text);
      const approx = r.usage ? "" : "about ";
      const bits = [];
      if (r.ttftMs != null) bits.push(`first token ${secs(r.ttftMs)}`);
      bits.push(`total ${secs(r.totalMs)}`);
      bits.push(`${approx}${formatCount(out)} tokens out`);
      if (r.totalMs > 0 && out) bits.push(`${approx}${Math.round(out / (r.totalMs / 1000))} tokens/s`);
      if (stopped) bits.push("stopped");
      p.stats.textContent = bits.join(" · ");
      p.actions.hidden = !r.text.trim();
      enter([p.stats, p.actions], { y: 6, duration: 280 });
      state.cmp.last[s] = buildAssistant(r, t.providerId, t.model, stopped ? { stopped: true } : {});
    }

    for (const s of sides) {
      const p = pane(s);
      p.actions.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b || !state.cmp.last || !state.cmp.last[s]) return;
        if (b.dataset.cmp === "copy") copyText(state.cmp.last[s].content, b);
        if (b.dataset.cmp === "continue") {
          const c = newConv();
          c.title = titleFrom(state.cmp.last.prompt);
          c.system = S.system;
          c.messages = [{ id: uid(), role: "user", content: state.cmp.last.prompt, ts: Date.now() }, state.cmp.last[s]];
          convs.unshift(c);
          persistConvs();
          S.provider = state.cmp.last[s].meta.provider;
          S.models[S.provider] = state.cmp.last[s].meta.model;
          syncForm();
          persistSettings();
          openConv(c.id);
          ui.input.focus();
        }
      });
    }
  }

  // ------------------------------------------------------------ boot
  await Promise.race([ensureMarked(), new Promise((r) => setTimeout(r, 2500))]);
  loadConvs();
  const activeId = store.get(KEYS.active, null);
  state.conv = convs.find((c) => c.id === activeId) || null;
  syncForm();
  renderConvList();
  renderThread();
  updateControls();
  setStatus(false);
  setView("chat");
  ui.input.value = store.getSession(KEYS.draft, "") || "";
  autosize();
  updateEstimate();

  // keep the old inline-handler names working
  window.sendMessage = sendMessage;
  window.clearChat = clearChat;
  window.exportChat = () => exportCurrent("txt");

  return { state, get settings() { return S; } };
}

// Optional provider presets (a shared demo key for the Modal provider) can be
// supplied in assets/llm-config.json, deployed by hand and never committed with
// a real key. Anything in that file is visible to every visitor, so it is only
// suitable for throwaway public demo keys.
async function loadPresetKeys(url) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return;
    const text = (await res.text())
      .split("\n")
      .filter((l) => !l.trim().startsWith("//"))
      .join("\n");
    const json = JSON.parse(text);
    for (const id of Object.keys(json || {})) {
      const k = json[id] && json[id].presetKey;
      if (PROVIDERS[id] && typeof k === "string" && k) PROVIDERS[id].presetKey = k;
    }
  } catch {}
}

// ----------------------------------------------------------------- markup
function shellHtml(studio) {
  const adv = studio ? "" : " hidden";
  return `
<div class="llm panel" data-mode="${studio ? "studio" : "chat"}">
  <aside class="llm-side" id="llm-side" aria-label="Chats">
    <div class="llm-side-top">
      <button type="button" class="btn llm-side-close" id="side-close">Close chat list</button>
      <button type="button" class="btn btn-primary" id="new-chat-btn">New chat</button>
      <input type="search" id="conv-search" placeholder="Search chats" aria-label="Search chats" autocomplete="off" />
    </div>
    <p class="llm-side-empty" id="conv-empty"></p>
    <ul class="llm-convs" id="conv-list"></ul>
    <div class="llm-side-foot">
      <button type="button" class="llm-link" id="import-btn">Import chats</button>
      <button type="button" class="llm-link" id="export-all-btn">Export all</button>
      <input type="file" id="import-file" accept=".json,application/json" hidden />
    </div>
  </aside>

  <div class="llm-main">
    <div class="llm-head">
    <header class="llm-bar">
      <button type="button" class="btn llm-side-toggle" id="side-toggle" aria-expanded="false" aria-controls="llm-side">Chats</button>
      <input class="llm-title" id="conv-title" type="text" maxlength="120" placeholder="New chat" aria-label="Chat title" />
      <div class="llm-tabs" id="view-tabs" role="tablist" aria-label="View"${adv}>
        <button type="button" role="tab" data-view="chat" aria-selected="true">Chat</button>
        <button type="button" role="tab" data-view="compare" aria-selected="false" tabindex="-1">Compare</button>
      </div>
      <div class="llm-bar-actions">
        <button type="button" class="btn llm-model-btn" id="settings-toggle" aria-expanded="false" aria-controls="settings-panel"><span id="model-summary"></span></button>
        <details class="llm-menu" id="export-menu">
          <summary class="btn">More</summary>
          <div class="llm-menu-list">
            <button type="button" data-export="md">Export as Markdown</button>
            <button type="button" data-export="json">Export as JSON</button>
            <button type="button" data-export="txt">Export as plain text</button>
            <button type="button" id="clear-btn">Clear this chat</button>
          </div>
        </details>
      </div>
    </header>

    <section class="llm-settings" id="settings-panel" aria-label="Model settings" hidden>
      <div class="llm-grid">
        <div class="field">
          <label for="provider">Provider</label>
          <select id="provider"></select>
        </div>
        <div class="field">
          <label for="model">Model</label>
          <div class="row">
            <select id="model"></select>
            <button type="button" class="btn" id="models-refresh">Load models</button>
          </div>
          <input type="text" id="model-custom" placeholder="Model id, for example gpt-4o" aria-label="Custom model id" hidden autocomplete="off" spellcheck="false" />
          <p class="hint" id="models-note" role="status"></p>
        </div>
        <div class="field field-wide">
          <label for="api-key">API key</label>
          <div class="row">
            <input type="password" id="api-key" placeholder="Paste your API key" autocomplete="off" spellcheck="false" />
            <button type="button" class="btn" id="key-toggle" aria-pressed="false">Show</button>
          </div>
          <p class="hint" id="key-hint"></p>
          <label class="check"><input type="checkbox" id="remember-key" /> Remember keys on this device</label>
        </div>
        <div class="field field-wide">
          <label for="system-prompt">System prompt</label>
          <div class="row">
            <select id="preset" aria-label="System prompt presets"></select>
            <button type="button" class="btn" id="preset-save-btn">Save as preset</button>
            <button type="button" class="btn" id="preset-del-btn" hidden>Delete preset</button>
          </div>
          <div class="row" id="preset-save-row" hidden>
            <input type="text" id="preset-name" placeholder="Preset name" aria-label="Preset name" maxlength="40" />
            <button type="button" class="btn btn-primary" id="preset-save-ok">Save</button>
            <button type="button" class="btn" id="preset-save-cancel">Cancel</button>
          </div>
          <textarea id="system-prompt" rows="4" placeholder="You are a helpful assistant."></textarea>
        </div>
        <div class="field">
          <label for="temperature">Temperature <output id="temp-value">0.7</output></label>
          <input type="range" id="temperature" min="0" max="2" step="0.1" value="0.7" />
          <p class="hint" id="temp-hint"></p>
        </div>
        <div class="field">
          <label for="max-tokens">Max output tokens</label>
          <input type="number" id="max-tokens" min="16" max="400000" step="16" inputmode="numeric" />
        </div>
        <div class="field"${adv}>
          <label for="top-p">Top p <output id="top-p-value">1</output></label>
          <input type="range" id="top-p" min="0.05" max="1" step="0.05" value="1" />
        </div>
        <div class="field"${adv}>
          <label for="stop-seq">Stop sequences</label>
          <textarea id="stop-seq" rows="2" placeholder="One per line, up to four. Write \\n for a newline."></textarea>
        </div>
        <div class="field"${adv}>
          <label class="check"><input type="checkbox" id="stream-toggle" checked /> Stream replies as they are written</label>
        </div>
      </div>
      <p class="llm-privacy">Keys and chats stay in this browser. Requests go from here straight to the provider's API, not through this site.</p>
      <div class="row">
        <button type="button" class="btn btn-primary" id="settings-done">Done</button>
        <button type="button" class="btn" id="forget-keys">Forget saved keys</button>
        <button type="button" class="btn" id="reset-settings">Reset settings</button>
      </div>
    </section>
    </div>

    <div class="llm-view" id="view-chat">
      <div class="llm-thread-wrap">
        <div class="chat-messages" id="chat-messages" role="log" aria-label="Conversation" tabindex="0"></div>
        <button type="button" class="btn llm-jump" id="jump-btn" hidden>Jump to latest</button>
      </div>
      <form class="llm-composer" id="composer" autocomplete="off">
        <ul class="llm-chips" id="attach-list" hidden></ul>
        <textarea id="chat-input" class="chat-input" rows="1" placeholder="Message the model" aria-label="Message"></textarea>
        <div class="llm-composer-row">
          <button type="button" class="llm-link" id="attach-btn">Attach text files</button>
          <input type="file" id="attach-file" multiple hidden />
          <span class="llm-status" id="llm-status" role="status"></span>
          <span class="char-count" id="char-count">0 chars</span>
          <button type="button" class="btn" id="stop-btn" hidden>Stop</button>
          <button type="submit" class="btn btn-primary" id="send-btn">Send</button>
        </div>
      </form>
    </div>

    ${
      studio
        ? `<div class="llm-view llm-compare" id="view-compare" hidden>
      <div class="cmp-setup">
        <div class="field"><span class="label">Model A (from the settings)</span><p class="cmp-a" id="cmp-a-label"></p></div>
        <div class="field"><label for="cmp-provider">Model B provider</label><select id="cmp-provider"></select></div>
        <div class="field"><label for="cmp-model">Model B</label><select id="cmp-model"></select>
          <input type="text" id="cmp-model-custom" placeholder="Model id" aria-label="Custom model id for B" hidden autocomplete="off" spellcheck="false" /></div>
        <div class="field" id="cmp-key-field" hidden><label for="cmp-key">API key for model B</label><input type="password" id="cmp-key" autocomplete="off" spellcheck="false" placeholder="Paste a key for this provider" /></div>
      </div>
      <div class="cmp-prompt-row">
        <label for="cmp-prompt" class="label">Prompt</label>
        <textarea id="cmp-prompt" rows="3" placeholder="One prompt, sent to both models with the system prompt and sampling settings above. Ctrl+Enter runs it."></textarea>
        <div class="row">
          <button type="button" class="btn btn-primary" id="cmp-run">Run both</button>
          <button type="button" class="btn" id="cmp-stop" hidden>Stop</button>
          <span class="llm-status" id="cmp-status" role="status"></span>
        </div>
      </div>
      <div class="cmp-cols">
        <section class="cmp-col" aria-labelledby="cmp-a-title">
          <header><h2 id="cmp-a-title">Model A</h2><p class="cmp-stats" id="cmp-a-stats"></p></header>
          <div class="msg-body" id="cmp-a-body"></div>
          <div class="cmp-actions" id="cmp-a-actions" hidden><button type="button" class="msg-act" data-cmp="copy">Copy</button><button type="button" class="msg-act" data-cmp="continue">Continue in chat</button></div>
        </section>
        <section class="cmp-col" aria-labelledby="cmp-b-title">
          <header><h2 id="cmp-b-title">Model B</h2><p class="cmp-stats" id="cmp-b-stats"></p></header>
          <div class="msg-body" id="cmp-b-body"></div>
          <div class="cmp-actions" id="cmp-b-actions" hidden><button type="button" class="msg-act" data-cmp="copy">Copy</button><button type="button" class="msg-act" data-cmp="continue">Continue in chat</button></div>
        </section>
      </div>
    </div>`
        : ""
    }
  </div>
</div>`;
}
