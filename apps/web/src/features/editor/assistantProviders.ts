"use client";

import {
  textOf,
  type PuterMessage,
  type PuterToolCall,
  type PuterToolSpec,
} from "./assistantPuter";

/**
 * AI providers for the assistant.
 *
 * The conversation is kept in one neutral, OpenAI-style shape (the same one
 * Puter returns). Each provider here converts that to its wire format and back,
 * so the tool-calling loop in `assistantStore.ts` never knows who it is talking
 * to. Keys live in this browser's localStorage and are only ever sent to the
 * provider they belong to — Mooney AI Studios has no server that sees them.
 */

export type ProviderId =
  | "puter"
  | "groq"
  | "anthropic"
  | "openai"
  | "opencode"
  | "opencodeLocal"
  | "ollama";

export interface ProviderSettings {
  provider: ProviderId;
  /** Groq Cloud: OpenAI-compatible, fast and with a generous free quota. */
  groq: { apiKey: string; model: string };
  anthropic: { apiKey: string; model: string };
  /** Also covers OpenRouter, Groq, local servers etc. via the base URL. */
  openai: { apiKey: string; model: string; baseUrl: string };
  /** OpenCode Console / Zen: OpenAI-compatible inference endpoint. */
  opencode: { apiKey: string; model: string };
  /** An OpenAI-compatible bridge in front of a local `opencode serve`. */
  opencodeLocal: { apiKey: string; model: string; baseUrl: string };
  /** Local Ollama server; a key is only needed for Ollama's cloud models. */
  ollama: { apiKey: string; model: string; baseUrl: string };
}

const OPENCODE_INFERENCE_URL = "https://opencode.ai/inference/openai/v1";
const GROQ_INFERENCE_URL = "https://api.groq.com/openai/v1";

export const DEFAULT_SETTINGS: ProviderSettings = {
  provider: "puter",
  groq: { apiKey: "", model: "llama-3.3-70b-versatile" },
  anthropic: { apiKey: "", model: "claude-sonnet-5-5" },
  openai: { apiKey: "", model: "gpt-5.4-mini", baseUrl: "https://api.openai.com/v1" },
  opencode: { apiKey: "", model: "glm-5.3" },
  opencodeLocal: { apiKey: "", model: "", baseUrl: "http://localhost:8000/v1" },
  ollama: { apiKey: "", model: "llama3.2", baseUrl: "http://localhost:11434/v1" },
};

export const PROVIDER_OPTIONS: { id: ProviderId; label: string }[] = [
  { id: "puter", label: "Puter (free sign-in)" },
  { id: "groq", label: "Groq (eigener Key)" },
  { id: "opencode", label: "OpenCode Zen (cloud)" },
  { id: "opencodeLocal", label: "OpenCode (local)" },
  { id: "ollama", label: "Ollama (local)" },
  { id: "anthropic", label: "Anthropic" },
  { id: "openai", label: "OpenAI / compatible" },
];

export function providerLabel(id: ProviderId): string {
  return PROVIDER_OPTIONS.find((option) => option.id === id)?.label ?? id;
}

const STORAGE_KEY = "mooney:assistant-settings";
/** Keys entered before the rename are taken over automatically. */
const LEGACY_STORAGE_KEY = "hit-studios:assistant-settings";

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && PROVIDER_OPTIONS.some((option) => option.id === value);
}

function readString(
  source: Record<string, unknown> | undefined,
  key: string,
  fallback: string,
): string {
  const value = source?.[key];
  return typeof value === "string" ? value : fallback;
}

export function loadSettings(): ProviderSettings {
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const saved = JSON.parse(raw) as Partial<ProviderSettings>;
    const anthropic = saved.anthropic as Record<string, unknown> | undefined;
    const groq = saved.groq as Record<string, unknown> | undefined;
    const openai = saved.openai as Record<string, unknown> | undefined;
    const opencode = saved.opencode as Record<string, unknown> | undefined;
    const opencodeLocal = saved.opencodeLocal as Record<string, unknown> | undefined;
    const ollama = saved.ollama as Record<string, unknown> | undefined;

    return {
      provider: isProviderId(saved.provider) ? saved.provider : DEFAULT_SETTINGS.provider,
      groq: {
        apiKey: readString(groq, "apiKey", DEFAULT_SETTINGS.groq.apiKey),
        model: readString(groq, "model", DEFAULT_SETTINGS.groq.model),
      },
      anthropic: {
        apiKey: readString(anthropic, "apiKey", DEFAULT_SETTINGS.anthropic.apiKey),
        model: readString(anthropic, "model", DEFAULT_SETTINGS.anthropic.model),
      },
      openai: {
        apiKey: readString(openai, "apiKey", DEFAULT_SETTINGS.openai.apiKey),
        model: readString(openai, "model", DEFAULT_SETTINGS.openai.model),
        baseUrl: readString(openai, "baseUrl", DEFAULT_SETTINGS.openai.baseUrl),
      },
      opencode: {
        apiKey: readString(opencode, "apiKey", DEFAULT_SETTINGS.opencode.apiKey),
        model: readString(opencode, "model", DEFAULT_SETTINGS.opencode.model),
      },
      opencodeLocal: {
        apiKey: readString(opencodeLocal, "apiKey", DEFAULT_SETTINGS.opencodeLocal.apiKey),
        model: readString(opencodeLocal, "model", DEFAULT_SETTINGS.opencodeLocal.model),
        baseUrl: readString(opencodeLocal, "baseUrl", DEFAULT_SETTINGS.opencodeLocal.baseUrl),
      },
      ollama: {
        apiKey: readString(ollama, "apiKey", DEFAULT_SETTINGS.ollama.apiKey),
        model: readString(ollama, "model", DEFAULT_SETTINGS.ollama.model),
        baseUrl: readString(ollama, "baseUrl", DEFAULT_SETTINGS.ollama.baseUrl),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: ProviderSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Storage can be unavailable (private mode, quota); the session still works.
  }
}

/** Everything except Puter needs its own settings; Puter needs a sign-in instead. */
export function isProviderReady(settings: ProviderSettings): boolean {
  switch (settings.provider) {
    case "puter":
      return false;
    case "groq":
      return Boolean(settings.groq.apiKey.trim() && settings.groq.model.trim());
    case "anthropic":
      return Boolean(settings.anthropic.apiKey.trim() && settings.anthropic.model.trim());
    case "openai":
      return Boolean(settings.openai.apiKey.trim() && settings.openai.model.trim());
    case "opencode":
      return Boolean(settings.opencode.apiKey.trim() && settings.opencode.model.trim());
    case "opencodeLocal":
      return Boolean(settings.opencodeLocal.baseUrl.trim() && settings.opencodeLocal.model.trim());
    case "ollama":
      return Boolean(settings.ollama.baseUrl.trim() && settings.ollama.model.trim());
  }
}

export interface ChatRequest {
  system: string;
  history: PuterMessage[];
  tools: PuterToolSpec[];
}

export interface ChatResult {
  message: PuterMessage;
  /** "stop", "tool_calls" or something else (e.g. "length") for a cut-off reply. */
  finishReason?: string;
}

// --- shared helpers --------------------------------------------------------

function argumentsAsString(raw: string | Record<string, unknown>): string {
  return typeof raw === "string" ? raw : JSON.stringify(raw);
}

function argumentsAsObject(raw: string | Record<string, unknown>): Record<string, unknown> {
  if (typeof raw !== "string") return raw;
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error(
      "Could not reach the provider. Check the URL; local servers may need CORS enabled.",
    );
  }

  if (!response.ok) {
    let detail = "";
    try {
      const data = (await response.json()) as {
        error?: { message?: string } | string;
        message?: string;
      };
      detail =
        (typeof data.error === "string" ? data.error : data.error?.message) ?? data.message ?? "";
    } catch {
      // Non-JSON error body; the status alone will have to do.
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error(`The API key was rejected (${response.status}). ${detail}`.trim());
    }
    if (response.status === 429) {
      throw new Error(`Rate limit or quota reached (429). ${detail}`.trim());
    }
    throw new Error(`Request failed (${response.status}). ${detail}`.trim());
  }

  return response.json();
}

// --- Anthropic -------------------------------------------------------------

type Block = Record<string, unknown>;
interface AnthropicMessage {
  role: "user" | "assistant";
  content: string | Block[];
}

function toAnthropicMessages(history: PuterMessage[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];

  for (const message of history) {
    if (message.role === "user") {
      out.push({ role: "user", content: textOf(message.content) });
    } else if (message.role === "assistant") {
      const blocks: Block[] = [];
      const text = textOf(message.content);
      if (text) blocks.push({ type: "text", text });
      for (const call of message.tool_calls ?? []) {
        blocks.push({
          type: "tool_use",
          id: call.id,
          name: call.function.name,
          input: argumentsAsObject(call.function.arguments),
        });
      }
      // Anthropic rejects an assistant turn with no content at all.
      if (blocks.length === 0) blocks.push({ type: "text", text: "(no reply)" });
      out.push({ role: "assistant", content: blocks });
    } else if (message.role === "tool") {
      const block: Block = {
        type: "tool_result",
        tool_use_id: message.tool_call_id,
        content: textOf(message.content),
      };
      // All results for one assistant turn must travel in a single user message.
      const last = out[out.length - 1];
      if (
        last &&
        last.role === "user" &&
        Array.isArray(last.content) &&
        last.content.every((existing) => existing.type === "tool_result")
      ) {
        last.content.push(block);
      } else {
        out.push({ role: "user", content: [block] });
      }
    }
  }

  return out;
}

export async function chatWithAnthropic(
  settings: ProviderSettings["anthropic"],
  request: ChatRequest,
): Promise<ChatResult> {
  const data = (await post(
    "https://api.anthropic.com/v1/messages",
    {
      "x-api-key": settings.apiKey.trim(),
      "anthropic-version": "2023-06-01",
      // Required by Anthropic to allow a request made straight from a browser.
      "anthropic-dangerous-direct-browser-access": "true",
    },
    {
      model: settings.model.trim(),
      max_tokens: 2048,
      system: request.system,
      messages: toAnthropicMessages(request.history),
      tools: request.tools.map((tool) => ({
        name: tool.function.name,
        description: tool.function.description,
        input_schema: tool.function.parameters,
      })),
    },
  )) as { content?: Block[]; stop_reason?: string };

  const blocks = data.content ?? [];
  const text = blocks
    .filter((block) => block.type === "text")
    .map((block) => String(block.text ?? ""))
    .join("");
  const toolCalls: PuterToolCall[] = blocks
    .filter((block) => block.type === "tool_use")
    .map((block) => ({
      id: String(block.id),
      function: {
        name: String(block.name),
        arguments: JSON.stringify(block.input ?? {}),
      },
    }));

  const stop = data.stop_reason;
  return {
    message: {
      role: "assistant",
      content: text,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    },
    finishReason: stop === "tool_use" ? "tool_calls" : stop === "max_tokens" ? "length" : "stop",
  };
}

// --- OpenAI-compatible -----------------------------------------------------

type OpenAISettings = ProviderSettings["openai"];

export async function chatWithOpenAI(
  settings: OpenAISettings,
  request: ChatRequest,
): Promise<ChatResult> {
  const base = (settings.baseUrl.trim() || DEFAULT_SETTINGS.openai.baseUrl).replace(/\/+$/, "");

  const messages = [
    { role: "system", content: request.system },
    ...request.history.map((message) =>
      message.role === "assistant" && message.tool_calls?.length
        ? {
            role: "assistant",
            content: textOf(message.content) || null,
            tool_calls: message.tool_calls.map((call) => ({
              id: call.id,
              type: "function",
              function: {
                name: call.function.name,
                arguments: argumentsAsString(call.function.arguments),
              },
            })),
          }
        : { ...message, content: textOf(message.content) },
    ),
  ];

  const key = settings.apiKey.trim();
  const data = (await post(
    `${base}/chat/completions`,
    key ? { authorization: `Bearer ${key}` } : {},
    { model: settings.model.trim(), messages, tools: request.tools },
  )) as {
    choices?: {
      message?: { content?: string | null; tool_calls?: PuterToolCall[] };
      finish_reason?: string;
    }[];
  };

  const choice = data.choices?.[0];
  const toolCalls = (choice?.message?.tool_calls ?? []).map((call) => ({
    id: call.id,
    function: {
      name: call.function.name,
      arguments: argumentsAsString(call.function.arguments),
    },
  }));

  return {
    message: {
      role: "assistant",
      content: choice?.message?.content ?? "",
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    },
    finishReason: choice?.finish_reason,
  };
}

/** Maps any OpenAI-compatible provider onto the shape `chatWithOpenAI` expects. */
function openAISettingsFor(settings: ProviderSettings): OpenAISettings {
  switch (settings.provider) {
    case "openai":
      return settings.openai;
    case "groq":
      return {
        apiKey: settings.groq.apiKey,
        model: settings.groq.model,
        baseUrl: GROQ_INFERENCE_URL,
      };
    case "opencode":
      return {
        apiKey: settings.opencode.apiKey,
        model: settings.opencode.model,
        baseUrl: OPENCODE_INFERENCE_URL,
      };
    case "opencodeLocal":
      return settings.opencodeLocal;
    case "ollama":
      return settings.ollama;
    case "puter":
    case "anthropic":
      throw new Error("This provider does not use the OpenAI chat endpoint.");
  }
}

export async function chatWithProvider(
  settings: ProviderSettings,
  request: ChatRequest,
): Promise<ChatResult> {
  if (settings.provider === "anthropic") return chatWithAnthropic(settings.anthropic, request);
  return chatWithOpenAI(openAISettingsFor(settings), request);
}
