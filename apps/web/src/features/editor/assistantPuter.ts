"use client";

/**
 * Thin, typed wrapper around Puter.js.
 *
 * Puter.js is loaded by a <script> tag in `app/layout.tsx` and exposes a global
 * `puter`. Only the handful of calls Mooney AI Studios uses are typed here, so the rest
 * of the app never touches the global directly. Everything is optional: the
 * editor core stays local-first and works without an account — Puter is an
 * opt-in layer for the assistant.
 */

export interface PuterUser {
  username: string;
}

export interface PuterToolCall {
  id: string;
  function: { name: string; arguments: string | Record<string, unknown> };
}

export type PuterContent = string | Array<{ type?: string; text?: string }> | null | undefined;

export interface PuterMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: PuterContent;
  tool_calls?: PuterToolCall[];
  tool_call_id?: string;
}

export interface PuterChatResponse {
  message: PuterMessage;
  finish_reason?: string;
}

export interface PuterToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

interface PuterModel {
  id: string;
  puterId?: string;
}

interface PuterApi {
  auth: {
    signIn: () => Promise<unknown>;
    signOut: () => void | Promise<void>;
    isSignedIn: () => boolean;
    getUser: () => Promise<PuterUser>;
  };
  ai: {
    chat: (
      messages: PuterMessage[],
      options?: Record<string, unknown>,
    ) => Promise<PuterChatResponse>;
    listModels?: () => Promise<PuterModel[]>;
  };
}

declare global {
  interface Window {
    puter?: PuterApi;
  }
}

export function getPuter(): PuterApi | null {
  return typeof window !== "undefined" ? (window.puter ?? null) : null;
}

/** Resolves once the Puter.js script has finished loading, or null on timeout. */
export async function waitForPuter(timeoutMs = 10_000): Promise<PuterApi | null> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const puter = getPuter();
    if (puter) return puter;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return null;
}

/** Flattens a message's content (string or parts array) to plain text. */
export function textOf(content: PuterContent): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
  }
  return "";
}

/** Puter rejects with strings, Errors, or `{ error }` objects; normalize all of them. */
export function errorMessage(error: unknown): string {
  if (typeof error === "string") return friendly(error);
  if (error instanceof Error) return friendly(error.message);
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    const inner = record.error;
    if (typeof inner === "string") return friendly(inner);
    if (inner && typeof inner === "object") {
      const nested = (inner as Record<string, unknown>).message;
      if (typeof nested === "string") return friendly(nested);
    }
    if (typeof record.message === "string") return friendly(record.message);
    if (typeof record.msg === "string") return friendly(record.msg);
  }
  return "Something went wrong.";
}

function friendly(message: string): string {
  if (message.includes("auth_window_closed")) return "The sign-in window was closed.";
  if (message.includes("popup_blocked")) return "The browser blocked the sign-in popup.";
  if (message.includes("unsupported_origin")) {
    return "Puter does not support this page origin (open the app over http://localhost, not a file).";
  }
  return message;
}

let cachedModel: Promise<string | undefined> | null = null;

/**
 * Picks a Claude Sonnet model from Puter's catalog if there is one, else returns
 * undefined so Puter falls back to its own default model.
 */
export function pickModel(puter: PuterApi): Promise<string | undefined> {
  cachedModel ??= (async () => {
    try {
      const models = (await puter.ai.listModels?.()) ?? [];
      const match = models.find((model) => /claude.*sonnet/i.test(model.id));
      return match ? (match.puterId ?? match.id) : undefined;
    } catch {
      return undefined;
    }
  })();
  return cachedModel;
}
