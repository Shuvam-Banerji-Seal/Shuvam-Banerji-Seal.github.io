// LLM core: provider table, request building, streaming parsers, token
// estimates, conversation import/export. No DOM. Used by pages/tools/llm-chat.html
// and pages/tools/llm-studio.html through assets/js/llm-ui.js.
//
// Privacy: API keys are passed in by the caller from the user's own browser
// storage and are only ever sent to the provider's own endpoint (or, for the
// Modal preset, through the CORS proxy named in the provider entry). They are
// never put in a URL and never included in exports.

export const PROVIDERS = {
  modal: {
    id: "modal",
    name: "Modal (GLM-5)",
    kind: "openai",
    url: "https://api.us-west-2.modal.direct/v1/chat/completions",
    // Modal's endpoint does not send CORS headers, so browser calls go through
    // a public CORS proxy. Streaming is unreliable through it, so it is off.
    corsProxy: "https://corsproxy.io/?",
    stream: false,
    models: ["zai-org/GLM-5-FP8"],
    defaultMax: 16384,
    keyUrl: "",
    studioOnly: true,
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    kind: "openai",
    url: "https://api.openai.com/v1/chat/completions",
    modelsUrl: "https://api.openai.com/v1/models",
    models: ["gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini", "o4-mini"],
    keyPrefix: "sk-",
    keyUrl: "https://platform.openai.com/api-keys",
    usageInStream: true,
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    kind: "anthropic",
    url: "https://api.anthropic.com/v1/messages",
    modelsUrl: "https://api.anthropic.com/v1/models?limit=1000",
    models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-4-8", "claude-sonnet-4-6", "claude-haiku-4-5"],
    keyPrefix: "sk-ant-",
    keyUrl: "https://console.anthropic.com/settings/keys",
    maxTokens: 16000, // required by the API; thinking models spend part of it on reasoning
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    kind: "gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
    streamUrl: "https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse",
    modelsUrl: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    models: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"],
    keyPrefix: "AI",
    keyUrl: "https://aistudio.google.com/apikey",
  },
  groq: {
    id: "groq",
    name: "Groq",
    kind: "openai",
    url: "https://api.groq.com/openai/v1/chat/completions",
    modelsUrl: "https://api.groq.com/openai/v1/models",
    models: [
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "meta-llama/llama-4-scout-17b-16e-instruct",
      "qwen/qwen3-32b",
    ],
    keyPrefix: "gsk_",
    keyUrl: "https://console.groq.com/keys",
    usageInStream: true,
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    kind: "openai",
    url: "https://openrouter.ai/api/v1/chat/completions",
    modelsUrl: "https://openrouter.ai/api/v1/models",
    models: [
      "anthropic/claude-sonnet-4.5",
      "openai/gpt-5",
      "google/gemini-2.5-pro",
      "meta-llama/llama-3.3-70b-instruct",
      "deepseek/deepseek-r1",
      "mistralai/mistral-large",
    ],
    keyPrefix: "sk-or-",
    keyUrl: "https://openrouter.ai/keys",
  },
};

export const PRESETS = [
  {
    name: "Concise assistant",
    text: "Answer directly and briefly in plain language. If the question is ambiguous, ask one clarifying question before answering.",
  },
  {
    name: "Research assistant",
    text: "You help with questions about scientific literature and methods. Separate what a paper claims from what is well established, say when you are unsure, and never invent citations. If you do not know a reference, say so.",
  },
  {
    name: "Code reviewer",
    text: "Review the code I paste. List bugs first (with line references), then risky patterns, then style. Suggest the smallest fix for each, as code blocks. Do not rewrite code that works.",
  },
  {
    name: "Chemistry tutor",
    text: "You are a patient chemistry tutor for university students. Explain the idea first, then work one example step by step with units, then give a similar practice problem without the answer. Use LaTeX for equations and real subscripts for formulas.",
  },
  {
    name: "Explain simply",
    text: "Explain things to someone smart but new to the topic. Use short sentences, one concrete example, and no jargon unless you define it the first time it appears.",
  },
  {
    name: "Proofreader",
    text: "Correct grammar, spelling and clarity in the text I send. Return the corrected text first, then a short list of what you changed and why. Keep the author's voice and meaning.",
  },
  {
    name: "LaTeX helper",
    text: "Write correct, compilable LaTeX. Reply with the code in a fenced block and at most two sentences of notes. Prefer standard packages and say which ones are needed.",
  },
];

export const STARTERS = [
  "Explain the difference between DFT and Hartree-Fock in plain terms.",
  "Write a Python function that parses a FASTA file, with a small test.",
  "Derive the Nernst equation and show the final result in LaTeX.",
  "Turn these rough notes into a short, polite email to a professor.",
];

// ---------------------------------------------------------------- helpers

export function uid() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

/** Rough token count (about 4 characters per token for English text). */
export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(String(text).length / 4);
}

export function formatCount(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e4) return Math.round(n / 1e3) + "k";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "k";
  return String(n);
}

/** Models that reject custom sampling parameters (temperature, top_p). */
export function ignoresSampling(providerId, model) {
  const m = String(model || "").toLowerCase();
  if (providerId === "openai") return /^(o\d|gpt-5)/.test(m);
  if (providerId === "anthropic")
    return /claude-(fable|mythos|opus-5|opus-4-[78]|sonnet-5|haiku-5)/.test(m);
  if (providerId === "openrouter") return /\/(o\d|gpt-5)/.test(m);
  return false;
}

function isOpenAIReasoning(providerId, model) {
  const m = String(model || "").toLowerCase();
  return (
    (providerId === "openai" && /^(o\d|gpt-5)/.test(m)) ||
    (providerId === "openrouter" && /^openai\/(o\d|gpt-5)/.test(m))
  );
}

export class LLMError extends Error {
  constructor(message, { status = 0, kind = "error", detail = "" } = {}) {
    super(message);
    this.name = "LLMError";
    this.status = status;
    this.kind = kind;
    this.detail = detail;
  }
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

async function readError(res, provider) {
  let raw = "";
  try {
    raw = await res.text();
  } catch {}
  let msg = "";
  try {
    const j = JSON.parse(raw);
    const e = Array.isArray(j) ? j[0] : j;
    msg = e?.error?.message || e?.message || e?.error || "";
    if (typeof msg !== "string") msg = JSON.stringify(msg);
  } catch {
    msg = raw.slice(0, 300);
  }
  const s = res.status;
  let friendly;
  let kind = "error";
  if (s === 401 || s === 403) {
    kind = "auth";
    friendly = `${provider.name} rejected the API key (HTTP ${s}). Check that the key is correct and belongs to ${provider.name}.`;
  } else if (s === 404) {
    kind = "notfound";
    friendly = `${provider.name} does not know this model (HTTP 404). Pick another model, or use "Load models" in the settings.`;
  } else if (s === 429) {
    kind = "rate";
    friendly = `${provider.name} says the rate limit or quota is used up (HTTP 429). Wait a moment and retry, or check your billing.`;
  } else if (s === 400) {
    kind = "badrequest";
    friendly = `${provider.name} rejected the request (HTTP 400).`;
  } else if (s >= 500) {
    kind = "server";
    friendly = `${provider.name} had a problem on its side (HTTP ${s}). Retry in a moment.`;
  } else {
    friendly = `${provider.name} returned HTTP ${s}.`;
  }
  return new LLMError(friendly + (msg ? ` Provider message: ${msg}` : ""), {
    status: s,
    kind,
    detail: msg,
  });
}

function networkError(provider, err) {
  if (err && err.name === "AbortError") return err;
  const proxied = provider.corsProxy ? " This provider is reached through a public CORS proxy, which may be rate limited." : "";
  return new LLMError(
    `Could not reach ${hostOf(provider.url)}. Check your connection, any content blocker, and that the provider allows requests from a browser.${proxied}`,
    { kind: "network", detail: String(err && err.message ? err.message : err) },
  );
}

// ----------------------------------------------------------- SSE parsing

async function* sseEvents(res) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const parse = (raw) => {
    let event = "message";
    const data = [];
    for (const line of raw.split(/\r?\n/)) {
      if (!line || line.startsWith(":")) continue;
      const i = line.indexOf(":");
      const field = i < 0 ? line : line.slice(0, i);
      const val = i < 0 ? "" : line.slice(i + 1).replace(/^ /, "");
      if (field === "event") event = val;
      else if (field === "data") data.push(val);
    }
    return data.length ? { event, data: data.join("\n") } : null;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      for (;;) {
        const m = /\r?\n\r?\n/.exec(buf);
        if (!m) break;
        const ev = parse(buf.slice(0, m.index));
        buf = buf.slice(m.index + m[0].length);
        if (ev) yield ev;
      }
    }
    buf += dec.decode();
    if (buf.trim()) {
      const ev = parse(buf);
      if (ev) yield ev;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
}

// ------------------------------------------------------- request builders

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function buildRequest(p, model, apiKey, system, messages, params, stream, skip) {
  const { temperature, topP, maxTokens, stop } = params;
  const sampling = !skip.sampling && !ignoresSampling(p.id, model);
  const stops = (stop || []).filter(Boolean).slice(0, 4);

  if (p.kind === "anthropic") {
    const body = {
      model,
      max_tokens: maxTokens || p.maxTokens,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      stream,
    };
    if (system) body.system = system;
    if (sampling) {
      if (temperature != null && !skip.temperature) body.temperature = clamp(temperature, 0, 1);
      if (topP != null && topP < 1 && !skip.topP) body.top_p = topP;
    }
    if (stops.length) body.stop_sequences = stops;
    return {
      url: p.url,
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify(body),
      },
    };
  }

  if (p.kind === "gemini") {
    const gen = {};
    if (sampling) {
      if (temperature != null) gen.temperature = clamp(temperature, 0, 2);
      if (topP != null && topP < 1) gen.topP = topP;
    }
    if (maxTokens) gen.maxOutputTokens = maxTokens;
    if (stops.length) gen.stopSequences = stops;
    const body = {
      contents: messages.map((m) => ({
        role: m.role === "assistant" ? "model" : "user",
        parts: [{ text: m.content }],
      })),
      generationConfig: gen,
    };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    const url = (stream ? p.streamUrl : p.url).replace("{model}", encodeURIComponent(model));
    return {
      url,
      init: {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body),
      },
    };
  }

  // OpenAI-compatible: OpenAI, Groq, OpenRouter, Modal
  const reasoning = isOpenAIReasoning(p.id, model);
  const msgs = [];
  if (system) msgs.push({ role: "system", content: system });
  for (const m of messages) msgs.push({ role: m.role, content: m.content });
  const body = { model, messages: msgs, stream };
  if (stream && p.usageInStream) body.stream_options = { include_usage: true };
  if (sampling) {
    if (temperature != null && !skip.temperature) body.temperature = clamp(temperature, 0, 2);
    if (topP != null && topP < 1 && !skip.topP) body.top_p = topP;
  }
  if (stops.length && !reasoning) body.stop = stops;
  const cap = maxTokens || p.defaultMax;
  if (cap) {
    const useCompletion = skip.swapTokenParam ? !reasoning : reasoning;
    body[useCompletion ? "max_completion_tokens" : "max_tokens"] = cap;
  }
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
  if (p.id === "openrouter") {
    headers["HTTP-Referer"] = location.origin;
    headers["X-Title"] = "LLM chat (portfolio)";
  }
  const url = p.corsProxy ? p.corsProxy + encodeURIComponent(p.url) : p.url;
  return { url, init: { method: "POST", headers, body: JSON.stringify(body) } };
}

// ----------------------------------------------------------- run a chat

/**
 * Send a conversation to a provider.
 *
 * opts: { providerId, model, apiKey, system, messages: [{role, content}],
 *         params: {temperature, topP, maxTokens, stop[]}, stream, signal,
 *         onDelta(text), onReasoning(text), providerOverride }
 * Resolves { text, reasoning, usage: {input, output}|null, finish, ttftMs, totalMs, notes[] }
 */
export async function runChat(opts) {
  const p = opts.providerOverride || PROVIDERS[opts.providerId];
  if (!p) throw new LLMError("Unknown provider.");
  const { model, apiKey, system, messages, params = {}, signal } = opts;
  const wantStream = opts.stream !== false && p.stream !== false && typeof ReadableStream !== "undefined";
  const skip = {};
  const notes = [];
  const t0 = performance.now();

  for (let attempt = 0; attempt < 4; attempt++) {
    const req = buildRequest(p, model, apiKey, system, messages, params, wantStream, skip);
    let res;
    try {
      res = await fetch(req.url, { ...req.init, signal });
    } catch (err) {
      throw networkError(p, err);
    }
    if (!res.ok) {
      const err = await readError(res, p);
      // Models differ in which sampling parameters they accept. Drop the
      // offending one and retry instead of failing the whole message.
      if (err.status === 400) {
        const m = err.detail.toLowerCase();
        if (/top_p|top p/.test(m) && !skip.topP) {
          skip.topP = true;
          notes.push("top_p was rejected by this model and was left out.");
          continue;
        }
        if (/temperature/.test(m) && !skip.temperature) {
          skip.temperature = true;
          notes.push("temperature was rejected by this model and was left out.");
          continue;
        }
        if (/max_tokens|max_completion_tokens/.test(m) && !skip.swapTokenParam) {
          skip.swapTokenParam = true;
          continue;
        }
      }
      throw err;
    }
    // A proxy or an endpoint that ignores "stream" answers with plain JSON (or
    // an HTML error page) instead of an event stream: read that as a whole so
    // it is parsed, or reported, instead of looking like an empty reply.
    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    const asStream = wantStream && res.body && !/^application\/json|^text\/html/.test(ctype);
    const out = asStream ? await readStream(p, res, opts, t0) : await readJson(p, res, opts, t0);
    out.notes = notes;
    return out;
  }
  throw new LLMError("The provider kept rejecting the request parameters.", { kind: "badrequest" });
}

function finishResult(text, reasoning, usage, finish, ttft, t0) {
  return {
    text,
    reasoning,
    usage,
    finish,
    ttftMs: ttft == null ? null : ttft,
    totalMs: performance.now() - t0,
  };
}

async function readStream(p, res, opts, t0) {
  let text = "";
  let reasoning = "";
  let usage = null;
  let finish = "";
  let ttft = null;
  const push = (t) => {
    if (!t) return;
    if (ttft == null) ttft = performance.now() - t0;
    text += t;
    opts.onDelta && opts.onDelta(t);
  };
  const pushReason = (t) => {
    if (!t) return;
    if (ttft == null) ttft = performance.now() - t0;
    reasoning += t;
    opts.onReasoning && opts.onReasoning(t);
  };
  try {
    for await (const ev of sseEvents(res)) {
      if (ev.data === "[DONE]") break;
      let j;
      try {
        j = JSON.parse(ev.data);
      } catch {
        continue;
      }
      if (p.kind === "anthropic") {
        if (ev.event === "error" || j.type === "error")
          throw new LLMError(`${p.name} stopped the reply: ${j.error?.message || "unknown error"}`, { kind: "server" });
        if (j.type === "message_start") {
          const u = j.message?.usage;
          if (u) usage = { input: u.input_tokens || 0, output: u.output_tokens || 0 };
        } else if (j.type === "content_block_delta") {
          if (j.delta?.type === "text_delta") push(j.delta.text);
          else if (j.delta?.type === "thinking_delta") pushReason(j.delta.thinking);
        } else if (j.type === "message_delta") {
          if (j.delta?.stop_reason) finish = j.delta.stop_reason;
          if (j.usage) usage = { input: j.usage.input_tokens ?? usage?.input ?? 0, output: j.usage.output_tokens ?? 0 };
        }
      } else if (p.kind === "gemini") {
        if (j.error) throw new LLMError(`${p.name} stopped the reply: ${j.error.message}`, { kind: "server" });
        const c = j.candidates?.[0];
        for (const part of c?.content?.parts || []) {
          if (part.thought) pushReason(part.text);
          else push(part.text);
        }
        if (c?.finishReason) finish = c.finishReason;
        if (j.promptFeedback?.blockReason) finish = "blocked: " + j.promptFeedback.blockReason;
        if (j.usageMetadata)
          usage = { input: j.usageMetadata.promptTokenCount || 0, output: j.usageMetadata.candidatesTokenCount || 0 };
      } else {
        if (j.error) throw new LLMError(`${p.name} stopped the reply: ${j.error.message || JSON.stringify(j.error)}`, { kind: "server" });
        const c = j.choices?.[0];
        const d = c?.delta;
        if (d) {
          push(typeof d.content === "string" ? d.content : "");
          pushReason(d.reasoning_content || d.reasoning || "");
        }
        if (c?.finish_reason) finish = c.finish_reason;
        if (j.usage) usage = { input: j.usage.prompt_tokens || 0, output: j.usage.completion_tokens || 0 };
      }
    }
  } catch (err) {
    if (err && err.name === "AbortError") {
      err.partial = finishResult(text, reasoning, usage, "stopped", ttft, t0);
      throw err;
    }
    if (err instanceof LLMError) {
      err.partial = finishResult(text, reasoning, usage, "error", ttft, t0);
      throw err;
    }
    const e = new LLMError("The connection dropped while the reply was streaming.", { kind: "network", detail: String(err && err.message) });
    e.partial = finishResult(text, reasoning, usage, "error", ttft, t0);
    throw e;
  }
  return finishResult(text, reasoning, usage, finish, ttft, t0);
}

async function readJson(p, res, opts, t0) {
  let j;
  try {
    j = await res.json();
  } catch (err) {
    if (err && err.name === "AbortError") throw err;
    throw new LLMError(`${p.name} returned something that is not JSON.`, { kind: "server" });
  }
  let text = "";
  let reasoning = "";
  let usage = null;
  let finish = "";
  if (p.kind === "anthropic") {
    for (const b of j.content || []) {
      if (b.type === "text") text += b.text;
      else if (b.type === "thinking") reasoning += b.thinking || "";
    }
    finish = j.stop_reason || "";
    if (j.usage) usage = { input: j.usage.input_tokens || 0, output: j.usage.output_tokens || 0 };
  } else if (p.kind === "gemini") {
    const c = j.candidates?.[0];
    for (const part of c?.content?.parts || []) {
      if (part.thought) reasoning += part.text || "";
      else text += part.text || "";
    }
    finish = c?.finishReason || (j.promptFeedback?.blockReason ? "blocked: " + j.promptFeedback.blockReason : "");
    if (j.usageMetadata)
      usage = { input: j.usageMetadata.promptTokenCount || 0, output: j.usageMetadata.candidatesTokenCount || 0 };
  } else {
    const c = j.choices?.[0];
    text = c?.message?.content || "";
    reasoning = c?.message?.reasoning_content || c?.message?.reasoning || "";
    finish = c?.finish_reason || "";
    if (j.usage) usage = { input: j.usage.prompt_tokens || 0, output: j.usage.completion_tokens || 0 };
  }
  const ms = performance.now() - t0;
  if (text) opts.onDelta && opts.onDelta(text);
  const r = finishResult(text, reasoning, usage, finish, ms, t0);
  return r;
}

/** Fetch the model ids this key can use. Resolves a sorted array of strings. */
export async function listModels(providerId, apiKey, signal) {
  const p = PROVIDERS[providerId];
  if (!p || !p.modelsUrl) throw new LLMError("This provider has no model list.");
  if (!apiKey) throw new LLMError("Add an API key first, then load the model list.", { kind: "auth" });
  const headers =
    p.kind === "anthropic"
      ? { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }
      : p.kind === "gemini"
        ? { "x-goog-api-key": apiKey }
        : { Authorization: `Bearer ${apiKey}` };
  let res;
  try {
    res = await fetch(p.modelsUrl, { headers, signal });
  } catch (err) {
    throw networkError(p, err);
  }
  if (!res.ok) throw await readError(res, p);
  const j = await res.json();
  let ids;
  if (p.kind === "gemini") {
    ids = (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => String(m.name).replace(/^models\//, ""));
  } else {
    ids = (j.data || []).map((m) => m.id);
  }
  const skipRe = /(embed|whisper|tts|dall-e|moderation|davinci|babbage|audio|realtime|transcribe|image|search|guard|rerank|imagen|veo|aqa)/i;
  ids = ids.filter((id) => id && !skipRe.test(id));
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

// -------------------------------------------------- export and import

function fmtDate(ts) {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return "";
  }
}

export function messageWithAttachments(m) {
  if (!m.attachments || !m.attachments.length) return m.content;
  const parts = [m.content];
  for (const a of m.attachments) {
    const ext = (a.name.split(".").pop() || "").toLowerCase();
    const fence = a.text.includes("```") ? "~~~~" : "```";
    parts.push(`Attached file ${a.name}:\n${fence}${ext}\n${a.text}\n${fence}`);
  }
  return parts.filter(Boolean).join("\n\n");
}

export function toMarkdown(conv) {
  const lines = [`# ${conv.title || "Conversation"}`, ""];
  lines.push(`Exported ${fmtDate(Date.now())}. Started ${fmtDate(conv.createdAt)}.`, "");
  if (conv.system) lines.push("**System prompt**", "", blockquote(conv.system), "");
  for (const m of conv.messages) {
    const who = m.role === "user" ? "You" : m.meta?.model ? `Assistant (${m.meta.provider || ""} ${m.meta.model})`.replace("( ", "(") : "Assistant";
    lines.push(`## ${who}`, "", messageWithAttachments(m), "");
  }
  return lines.join("\n");
}

function blockquote(s) {
  return String(s)
    .split("\n")
    .map((l) => "> " + l)
    .join("\n");
}

export function toText(conv) {
  const out = [conv.title || "Conversation", `Exported ${fmtDate(Date.now())}`, "=".repeat(50), ""];
  if (conv.system) out.push("[SYSTEM]", conv.system, "");
  for (const m of conv.messages) {
    out.push(`[${m.role.toUpperCase()}] ${fmtDate(m.ts)}`, messageWithAttachments(m), "", "-".repeat(50), "");
  }
  return out.join("\n");
}

export function toJSON(convs) {
  return JSON.stringify(
    {
      format: "sbs-llm-chat",
      version: 1,
      exportedAt: new Date().toISOString(),
      conversations: convs,
    },
    null,
    2,
  );
}

function cleanMessage(m) {
  if (!m || (m.role !== "user" && m.role !== "assistant") || typeof m.content !== "string") return null;
  const out = {
    id: typeof m.id === "string" ? m.id : uid(),
    role: m.role,
    content: m.content,
    ts: Number(m.ts || m.timestamp) || Date.now(),
  };
  if (m.meta && typeof m.meta === "object") out.meta = m.meta;
  if (typeof m.reasoning === "string") out.reasoning = m.reasoning.slice(0, 30000);
  if (Array.isArray(m.attachments)) {
    out.attachments = m.attachments
      .filter((a) => a && typeof a.name === "string" && typeof a.text === "string")
      .map((a) => ({ name: a.name.slice(0, 200), text: a.text }));
  }
  return out;
}

export function titleFrom(text) {
  const t = String(text || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "New chat";
  return t.length > 48 ? t.slice(0, 46).trimEnd() + "..." : t;
}

/** Accepts our export, a single conversation, the old {history: []} format, or a bare message array. */
export function parseImport(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error("That file is not valid JSON.");
  }
  let list = [];
  if (Array.isArray(j)) {
    list = j.length && j[0] && j[0].messages ? j : [{ messages: j }];
  } else if (Array.isArray(j.conversations)) list = j.conversations;
  else if (Array.isArray(j.history)) list = [{ messages: j.history, title: j.title }];
  else if (Array.isArray(j.messages)) list = [j];
  const convs = [];
  for (const c of list) {
    const messages = (c.messages || []).map(cleanMessage).filter(Boolean);
    if (!messages.length) continue;
    const first = messages.find((m) => m.role === "user");
    convs.push({
      id: uid(),
      title: typeof c.title === "string" && c.title ? c.title.slice(0, 120) : titleFrom(first && first.content),
      createdAt: Number(c.createdAt) || messages[0].ts,
      updatedAt: Number(c.updatedAt) || messages[messages.length - 1].ts,
      system: typeof c.system === "string" ? c.system : "",
      messages,
    });
  }
  if (!convs.length) throw new Error("No conversations found in that file.");
  return convs;
}

export function download(name, text, type) {
  const blob = new Blob([text], { type: type || "text/plain" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ---------------------------------------------------------------- storage

export const store = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {}
  },
  getSession(key, fallback = null) {
    try {
      const v = sessionStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  setSession(key, value) {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
};
