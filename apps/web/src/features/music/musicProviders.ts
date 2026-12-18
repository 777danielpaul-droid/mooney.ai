"use client";

import type {
  GeneratedMedia,
  GeneratorContext,
  GeneratorProvider,
} from "@/features/generate/contract";
import { errorText, isLocalUrl, pollUntil } from "@/features/generate/net";
import type { ContinuationSource } from "./continuation";
import { contextAudio } from "./contextAudio";
import type { MusicMode, MusicSettings } from "./musicSettings";

/**
 * Client for a user-supplied music endpoint (local MusicGen server, Hugging Face
 * Inference, or any self-hosted wrapper). Nothing is uploaded unless Generate
 * is pressed, and the returned bytes stay in the browser.
 */

export interface GenerateMusicInput {
  prompt: string;
  mode: MusicMode;
  lyrics: string;
  duration: number;
  style: string;
  /** Continue an existing clip: its tail is sent as audio context. */
  continuation?: ContinuationSource;
  settings: MusicSettings;
}

const MAX_WAIT_MS = 10 * 60 * 1000;
const POLL_INTERVAL_MS = 2_000;

function fullPrompt(input: GenerateMusicInput): string {
  const style = input.style.trim();
  const base = input.prompt.trim();
  if (input.mode === "sfx") return `Sound effect. ${base}`;
  if (input.mode === "beat")
    return `Instrumental beat, no vocals${style ? `, ${style}` : ""}. ${base}`;
  const lyrics = input.lyrics.trim();
  return `Song with vocals${style ? `, ${style}` : ""}. ${base}${lyrics ? `\nLyrics:\n${lyrics}` : ""}`;
}

function base64ToBlob(value: string, mime: string): Blob {
  const clean = value.startsWith("data:") ? (value.split(",")[1] ?? "") : value;
  const binary = atob(clean.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mime });
}

async function blobFromUrl(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<GeneratedMedia> {
  const response = await fetch(url, { headers, signal });
  if (!response.ok)
    throw new Error(`The audio is ready but could not be downloaded (${response.status}).`);
  const mime = response.headers.get("content-type") || "audio/mpeg";
  return { blob: await response.blob(), mime };
}

/** Resolves the many shapes a self-hosted generator uses for its result. */
async function resolveResult(
  data: Record<string, unknown>,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<GeneratedMedia | null> {
  const nested = (data.data as Record<string, unknown> | undefined) ?? {};
  const url =
    data.audio_url ?? data.url ?? data.output ?? data.audio ?? nested.url ?? nested.audio_url;
  if (typeof url === "string" && url.length > 0) return blobFromUrl(url, headers, signal);

  const encoded =
    data.b64_json ?? data.audio_base64 ?? data.audio_b64 ?? data.base64 ?? nested.b64_json;
  if (typeof encoded === "string" && encoded.length > 0) {
    return { blob: base64ToBlob(encoded, "audio/mpeg"), mime: "audio/mpeg" };
  }
  return null;
}

function pollJob(
  base: string,
  jobId: string,
  headers: Record<string, string>,
  { signal, progress }: GeneratorContext,
): Promise<GeneratedMedia> {
  return pollUntil({
    intervalMs: POLL_INTERVAL_MS,
    maxWaitMs: MAX_WAIT_MS,
    signal,
    timeoutMessage: "Music generation took too long. Try a shorter clip.",
    step: async () => {
      const response = await fetch(`${base}/${encodeURIComponent(jobId)}`, { headers, signal });
      if (!response.ok)
        throw new Error(`Job poll failed (${response.status}). ${await errorText(response)}`);
      const data = (await response.json()) as Record<string, unknown>;
      const status = String(data.status ?? "pending");
      progress({
        phase: status,
        progress: typeof data.progress === "number" ? Math.round(data.progress * 100) : undefined,
      });

      if (status === "failed" || status === "error") {
        throw new Error(
          `Music generation failed. ${String(data.error ?? "").slice(0, 300)}`.trim(),
        );
      }
      if (status === "succeeded" || status === "completed" || status === "done") {
        const result = await resolveResult(data, headers, signal);
        if (result) return result;
        const url = data.result_url ?? data.download_url;
        if (typeof url === "string") return blobFromUrl(url, headers, signal);
        throw new Error("The job finished but returned no audio.");
      }
      return undefined;
    },
  });
}

async function run(input: GenerateMusicInput, context: GeneratorContext): Promise<GeneratedMedia> {
  const { settings } = input;
  const { signal } = context;
  const base = settings.baseUrl.trim().replace(/\/+$/, "");
  if (!base) throw new Error("Set your local/ custom endpoint URL first.");

  if (input.continuation && settings.format !== "generic") {
    throw new Error("Continuing a clip needs the Generic JSON format.");
  }

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (settings.apiKey.trim()) headers.authorization = `Bearer ${settings.apiKey.trim()}`;

  let url = base;
  let body: Record<string, unknown>;
  if (settings.format === "huggingface") {
    // Hugging Face text-to-audio: model is part of the path, prompt is `inputs`.
    if (settings.model.trim() && !base.includes(settings.model.trim())) {
      url = `${base}/${settings.model.trim()}`;
    }
    body = { inputs: fullPrompt(input) };
  } else {
    body = {
      model: settings.model.trim(),
      prompt: fullPrompt(input),
      mode: input.mode,
      style: input.style.trim(),
      duration: input.duration,
      seconds: input.duration,
      ...(input.mode === "song" && input.lyrics.trim() ? { lyrics: input.lyrics.trim() } : {}),
    };
    if (input.continuation) {
      context.progress({ phase: "Preparing context audio" });
      Object.assign(body, await contextAudio(input.continuation));
    }
  }

  context.progress({ phase: "Generating" });
  const response = await fetch(url, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Request failed (${response.status}). ${await errorText(response)}`.trim());
  }

  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.startsWith("audio/") || contentType.includes("octet-stream")) {
    return { blob: await response.blob(), mime: contentType.split(";")[0] || "audio/mpeg" };
  }

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  const jobId = data.request_id ?? data.task_id ?? data.job_id ?? data.id;
  if (typeof jobId === "string" && jobId.length > 0) {
    return pollJob(base, jobId, headers, context);
  }
  const result = await resolveResult(data, headers, signal);
  if (result) return result;
  throw new Error(
    "The endpoint returned neither audio bytes nor a URL. Check its response format.",
  );
}

export const musicProvider: GeneratorProvider<GenerateMusicInput> = {
  id: "music-http",
  kind: "music",
  weight: (input) => (isLocalUrl(input.settings.baseUrl.trim()) ? "local-heavy" : "remote"),
  model: (input) => input.settings.model.trim(),
  run,
};
