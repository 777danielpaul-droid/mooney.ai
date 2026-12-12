"use client";

import { createMediaStore } from "@cutaway/media-engine";
import type { Id } from "@cutaway/types";
import { useEditorStore } from "@/state/editorStore";
import type { VideoMode, VideoSettings } from "./videoSettings";

/**
 * Video generation providers.
 *
 * All of them are opt-in: nothing is uploaded unless the user pressed Generate.
 * The result is returned as a Blob so the normal media import pipeline can store
 * it in IndexedDB and hand it to the timeline like any imported file.
 */

export interface GenerateVideoInput {
  prompt: string;
  mode: VideoMode;
  startFrameId?: Id;
  endFrameId?: Id;
  sourceVideoId?: Id;
  duration: number;
  aspectRatio: string;
  resolution: string;
  settings: VideoSettings;
}

export interface VideoProgress {
  phase: string;
  /** 0–100 when the provider reports one. */
  progress?: number;
}

const POLLINATIONS_BASE = "https://gen.pollinations.ai";
const AGNES_BASE = "https://apihub.agnes-ai.com";
const OPENCODE_BASE = "https://opencode.ai/inference/xai/v1";
const MAX_WAIT_MS = 15 * 60 * 1000;
const POLL_INTERVAL_MS = 5_000;

let mediaStore: ReturnType<typeof createMediaStore> | null = null;
function getMediaStore() {
  mediaStore ??= createMediaStore();
  return mediaStore;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function errorText(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as {
      error?: { message?: string } | string;
      message?: string;
      detail?: string;
    };
    if (typeof data.error === "string") return data.error;
    return data.error?.message ?? data.message ?? data.detail ?? "";
  } catch {
    return (await response.text().catch(() => "")).slice(0, 300);
  }
}

function fail(status: number, detail: string): Error {
  const suffix = status === 401 || status === 403 ? " Check your API key." : "";
  return new Error(`Request failed (${status}). ${detail}${suffix}`.trim());
}

async function blobForAsset(assetId: Id): Promise<{ blob: Blob; name: string }> {
  const asset = useEditorStore.getState().project.entities.media[assetId];
  if (!asset) throw new Error("The selected reference is no longer in the media library.");
  if (asset.source.type !== "indexeddb") {
    throw new Error("Only media stored in this browser can be used as a video reference.");
  }
  const blob = await getMediaStore().get(asset.source.key);
  if (!blob) throw new Error("The reference media bytes are missing from local storage.");
  return { blob, name: asset.name };
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the reference media."));
    reader.readAsDataURL(blob);
  });
}

/** Pollinations media storage turns a local blob into the public URL the API needs. */
async function uploadReference(blob: Blob, name: string, key: string): Promise<string> {
  const body = new FormData();
  body.append("file", blob, name);
  const response = await fetch("https://media.pollinations.ai/upload", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body,
  });
  if (!response.ok) throw fail(response.status, await errorText(response));
  const data = (await response.json()) as { url?: string; id?: string };
  const url = data.url ?? (data.id ? `https://media.pollinations.ai/${data.id}` : null);
  if (!url) throw new Error("The reference upload did not return a URL.");
  return url;
}

/** Pollinations' own async-job contract, also used by compatible custom endpoints. */
async function pollPollinationsJob(
  base: string,
  jobId: string,
  headers: Record<string, string>,
  onProgress: (update: VideoProgress) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const deadline = Date.now() + MAX_WAIT_MS;
  while (Date.now() < deadline) {
    await delay(POLL_INTERVAL_MS, signal);
    const response = await fetch(`${base}/v1/jobs/${encodeURIComponent(jobId)}`, {
      headers,
      signal,
    });
    if (!response.ok) throw fail(response.status, await errorText(response));
    const job = (await response.json()) as {
      status?: string;
      progress?: number;
      error?: { message?: string } | string;
    };
    const progress = typeof job.progress === "number" ? Math.round(job.progress * 100) : undefined;
    onProgress({ phase: job.status ?? "pending", progress });

    if (job.status === "succeeded") {
      const result = await fetch(`${base}/v1/jobs/${encodeURIComponent(jobId)}/result`, {
        headers,
        signal,
      });
      if (!result.ok) throw fail(result.status, await errorText(result));
      return result.blob();
    }
    if (job.status === "failed") {
      const detail = typeof job.error === "string" ? job.error : (job.error?.message ?? "");
      throw new Error(`Video generation failed. ${detail}`.trim());
    }
  }
  throw new Error("Video generation took too long. Try a shorter clip or another model.");
}

/** GET-based contract shared by Pollinations and compatible custom endpoints. */
async function generateSimple(
  input: GenerateVideoInput,
  base: string,
  key: string,
  onProgress: (update: VideoProgress) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { settings } = input;
  const config = settings.provider === "custom" ? settings.custom : settings.pollinations;
  const headers: Record<string, string> = { prefer: "respond-async" };
  if (key) headers.authorization = `Bearer ${key}`;

  // Reference media has to be a public URL. Uploads go to Pollinations' free
  // media store — for a custom endpoint that is a separate key from its own API key.
  const uploadKey =
    settings.provider === "pollinations" ? key : settings.pollinations.apiKey.trim();
  const hasReferences =
    (input.mode !== "text" && Boolean(input.startFrameId)) ||
    (input.mode === "image" && Boolean(input.endFrameId)) ||
    (input.mode === "video" && Boolean(input.sourceVideoId));
  if (hasReferences && !uploadKey) {
    throw new Error(
      "Add a free Pollinations key in the Pollinations service — it is used only to host reference images/videos as public URLs (uploads are free).",
    );
  }

  const urls: string[] = [];
  if (input.mode !== "text" && input.startFrameId) {
    const { blob, name } = await blobForAsset(input.startFrameId);
    urls.push(await uploadReference(blob, name, uploadKey));
    onProgress({ phase: "Start frame uploaded" });
  }
  if (input.mode === "image" && input.endFrameId) {
    const { blob, name } = await blobForAsset(input.endFrameId);
    urls.push(await uploadReference(blob, name, uploadKey));
  }
  const referenceVideos: string[] = [];
  if (input.mode === "video" && input.sourceVideoId) {
    const { blob, name } = await blobForAsset(input.sourceVideoId);
    referenceVideos.push(await uploadReference(blob, name, uploadKey));
    onProgress({ phase: "Source video uploaded" });
  }

  const url = new URL(
    `${base.replace(/\/+$/, "")}/video/${encodeURIComponent(input.prompt.trim())}`,
  );
  url.searchParams.set("model", config.model.trim());
  url.searchParams.set("duration", String(Math.max(1, Math.round(input.duration))));
  url.searchParams.set("aspectRatio", input.aspectRatio);
  url.searchParams.set("resolution", input.resolution);
  if (urls.length > 0) url.searchParams.set("image", urls.join("|"));
  if (referenceVideos.length > 0) {
    url.searchParams.set("reference_videos", referenceVideos.join("|"));
  }

  onProgress({ phase: "Generating", progress: 0 });
  const response = await fetch(url, {
    headers: { ...headers, Accept: "video/mp4" },
    signal,
  });
  if (response.status === 202) {
    let jobId: string | null = null;
    try {
      const data = (await response.json()) as { id?: string };
      jobId = data.id ?? null;
    } catch {
      // Some proxies only set the Location header.
    }
    jobId ??= response.headers.get("Location")?.split("/").filter(Boolean).pop() ?? null;
    if (!jobId) throw new Error("The provider started a job but did not return its id.");
    return pollPollinationsJob(base.replace(/\/+$/, ""), jobId, headers, onProgress, signal);
  }
  if (!response.ok) throw fail(response.status, await errorText(response));
  return response.blob();
}

/**
 * Agnes Video 2.5 Flash is currently free ($0/second trial). It uses an
 * OpenAI-style asynchronous videos API; reference frames still need public
 * URLs, so the free Pollinations upload endpoint is used for those.
 */
async function generateAgnes(
  input: GenerateVideoInput,
  onProgress: (update: VideoProgress) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { apiKey, model } = input.settings.agnes;
  if (!apiKey.trim()) throw new Error("Add your Agnes API key first.");
  const headers = {
    authorization: `Bearer ${apiKey.trim()}`,
    "content-type": "application/json",
  };

  const body: Record<string, unknown> = {
    model: model.trim() || "agnes-video-2.5-flash",
    prompt: input.prompt.trim(),
    seconds: String(Math.min(12, Math.max(4, Math.round(input.duration)))),
    mode: "text",
    size: "720P",
    aspect_ratio: input.aspectRatio,
    n: 1,
  };

  if (input.mode === "image") {
    const uploadKey = input.settings.pollinations.apiKey.trim();
    if (!uploadKey) {
      throw new Error(
        "Start frames need a free Pollinations key for the image upload (uploads themselves are free).",
      );
    }
    if (input.startFrameId) {
      const { blob, name } = await blobForAsset(input.startFrameId);
      body.first_frame = await uploadReference(blob, name, uploadKey);
    }
    if (input.endFrameId) {
      const { blob, name } = await blobForAsset(input.endFrameId);
      body.last_frame = await uploadReference(blob, name, uploadKey);
    }
    body.mode = "keyframe";
    onProgress({ phase: "Frames uploaded" });
  }

  const response = await fetch(`${AGNES_BASE}/v1/videos`, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify(body),
  });
  if (!response.ok) throw fail(response.status, await errorText(response));
  const created = (await response.json()) as { video_id?: string; id?: string; task_id?: string };
  const videoId = created.video_id ?? created.id;
  if (!videoId) throw new Error("Agnes did not return a video id.");
  onProgress({ phase: "Generating", progress: 0 });

  const deadline = Date.now() + MAX_WAIT_MS;
  const modelName = encodeURIComponent(model.trim() || "agnes-video-2.5-flash");
  while (Date.now() < deadline) {
    await delay(2_000, signal);
    const poll = await fetch(
      `${AGNES_BASE}/agnesapi?video_id=${encodeURIComponent(videoId)}&model_name=${modelName}`,
      { headers: { authorization: headers.authorization }, signal },
    );
    if (!poll.ok) throw fail(poll.status, await errorText(poll));
    const job = (await poll.json()) as {
      status?: string;
      progress?: number;
      error?: string | { message?: string };
      url?: string;
    };
    onProgress({
      phase: job.status ?? "pending",
      progress: typeof job.progress === "number" ? Math.round(job.progress) : undefined,
    });
    if (job.status === "completed" && job.url) {
      const video = await fetch(job.url, { signal });
      if (!video.ok) {
        throw new Error(`The video is ready but the browser cannot download it: ${job.url}`);
      }
      return video.blob();
    }
    if (job.status === "failed") {
      const detail = typeof job.error === "string" ? job.error : (job.error?.message ?? "");
      throw new Error(`Video generation failed. ${detail}`.trim());
    }
  }
  throw new Error("Video generation took too long. Try a shorter clip.");
}

/** OpenCode Zen proxies xAI's native, asynchronous video API. */
async function generateOpenCode(
  input: GenerateVideoInput,
  onProgress: (update: VideoProgress) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  const { apiKey, model, resolution, aspectRatio } = input.settings.opencode;
  if (!apiKey.trim()) throw new Error("Add your OpenCode API key first.");
  const headers = {
    authorization: `Bearer ${apiKey.trim()}`,
    "content-type": "application/json",
  };

  let image: { url: string } | undefined;
  if (input.mode === "image" && input.startFrameId) {
    const { blob } = await blobForAsset(input.startFrameId);
    image = { url: await dataUrl(blob) };
    onProgress({ phase: "Start frame attached" });
  }

  const response = await fetch(`${OPENCODE_BASE}/videos/generations`, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model: model.trim(),
      prompt: input.prompt.trim(),
      duration: Math.max(1, Math.round(input.duration)),
      aspect_ratio: aspectRatio,
      resolution,
      ...(image ? { image } : {}),
    }),
  });
  if (!response.ok) throw fail(response.status, await errorText(response));
  const created = (await response.json()) as { request_id?: string };
  if (!created.request_id) throw new Error("The provider did not return a request id.");
  onProgress({ phase: "Generating", progress: 0 });

  const deadline = Date.now() + MAX_WAIT_MS;
  while (Date.now() < deadline) {
    await delay(POLL_INTERVAL_MS, signal);
    const poll = await fetch(`${OPENCODE_BASE}/videos/${encodeURIComponent(created.request_id)}`, {
      headers: { authorization: headers.authorization },
      signal,
    });
    if (!poll.ok) throw fail(poll.status, await errorText(poll));
    const job = (await poll.json()) as {
      status?: string;
      progress?: number;
      error?: string | { message?: string };
      video?: { url?: string };
    };
    const raw = job.progress;
    const progress = typeof raw === "number" ? Math.round(raw <= 1 ? raw * 100 : raw) : undefined;
    onProgress({ phase: job.status ?? "pending", progress });

    if (job.status === "done" && job.video?.url) {
      const video = await fetch(job.video.url, { signal });
      if (!video.ok) {
        throw new Error(
          `The video is ready but this browser cannot download it directly: ${job.video.url}`,
        );
      }
      return video.blob();
    }
    if (job.status === "failed" || job.status === "expired") {
      const detail = typeof job.error === "string" ? job.error : (job.error?.message ?? "");
      throw new Error(`Video generation ${job.status}. ${detail}`.trim());
    }
  }
  throw new Error("Video generation took too long. Try a shorter clip or another model.");
}

export function generateVideo(
  input: GenerateVideoInput,
  onProgress: (update: VideoProgress) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  switch (input.settings.provider) {
    case "agnes":
      return generateAgnes(input, onProgress, signal);
    case "pollinations":
      return generateSimple(
        input,
        POLLINATIONS_BASE,
        input.settings.pollinations.apiKey.trim(),
        onProgress,
        signal,
      );
    case "custom":
      return generateSimple(
        input,
        input.settings.custom.baseUrl.trim(),
        input.settings.custom.apiKey.trim(),
        onProgress,
        signal,
      );
    case "opencode":
      return generateOpenCode(input, onProgress, signal);
  }
}
