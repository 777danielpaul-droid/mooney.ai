"use client";

/** Provider and model choices for the AI-video panel. Stored locally, never on a server. */

export type VideoProviderId = "agnes" | "pollinations" | "opencode" | "custom";
export type VideoMode = "text" | "image" | "video";

export interface VideoProviderConfig {
  apiKey: string;
  model: string;
  resolution: string;
  aspectRatio: string;
  /** Kept as a string so an empty number input does not snap back to a default. */
  duration: string;
}

export interface VideoSettings {
  provider: VideoProviderId;
  agnes: VideoProviderConfig;
  pollinations: VideoProviderConfig;
  opencode: VideoProviderConfig;
  custom: VideoProviderConfig & { baseUrl: string };
}

export const DEFAULT_VIDEO_SETTINGS: VideoSettings = {
  provider: "agnes",
  agnes: {
    apiKey: "",
    model: "agnes-video-2.5-flash",
    resolution: "720p",
    aspectRatio: "16:9",
    duration: "5",
  },
  pollinations: {
    apiKey: "",
    model: "lightricks/ltx-2.5-fast",
    resolution: "720p",
    aspectRatio: "16:9",
    duration: "6",
  },
  opencode: {
    apiKey: "",
    model: "grok-imagine-video-1.5-lite",
    resolution: "720p",
    aspectRatio: "16:9",
    duration: "6",
  },
  custom: {
    apiKey: "",
    baseUrl: "https://gen.pollinations.ai",
    model: "lightricks/ltx-2.5-fast",
    resolution: "720p",
    aspectRatio: "16:9",
    duration: "6",
  },
};

export const POLLINATIONS_MODELS = [
  "lightricks/ltx-2.5-fast",
  "lightricks/ltx-2.5-pro",
  "prunaai/p-video",
  "alibaba/wan-2.2-fast",
  "alibaba/wan-2.7",
  "bytedance/seedance-2.0-fast",
  "x-ai/grok-imagine-video-1.5-lite",
  "google/veo-3.1-fast",
];

export const POLLINATIONS_EDIT_MODELS = [
  "prunaai/p-video-2-pro-replace",
  "bytedance/seedance-2.5-flash",
  "prunaai/p-video-upscale",
];

export const OPENCODE_VIDEO_MODELS = ["grok-imagine-video-1.5-lite", "grok-imagine-video-1.5"];
export const AGNES_VIDEO_MODELS = ["agnes-video-2.5-flash"];

export const PROVIDER_LABELS: Record<VideoProviderId, string> = {
  agnes: "Agnes Video 2.5 Flash (kostenlos)",
  pollinations: "Pollinations (Guthaben nötig)",
  opencode: "OpenCode Zen (pro Sekunde)",
  custom: "Custom endpoint",
};

const STORAGE_KEY = "mooney:video-settings";
/** Settings saved before the rename are taken over automatically. */
const LEGACY_STORAGE_KEY = "cutaway:video-settings";

function isProviderId(value: unknown): value is VideoProviderId {
  return (
    value === "agnes" || value === "pollinations" || value === "opencode" || value === "custom"
  );
}

function readString(source: Record<string, unknown> | undefined, key: string, fallback: string) {
  const value = source?.[key];
  return typeof value === "string" ? value : fallback;
}

export function loadVideoSettings(): VideoSettings {
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return DEFAULT_VIDEO_SETTINGS;
    const saved = JSON.parse(raw) as Partial<VideoSettings>;
    const agnes = saved.agnes as Record<string, unknown> | undefined;
    const pollinations = saved.pollinations as Record<string, unknown> | undefined;
    const opencode = saved.opencode as Record<string, unknown> | undefined;
    const custom = saved.custom as Record<string, unknown> | undefined;
    return {
      provider: isProviderId(saved.provider) ? saved.provider : DEFAULT_VIDEO_SETTINGS.provider,
      agnes: {
        apiKey: readString(agnes, "apiKey", ""),
        model: readString(agnes, "model", DEFAULT_VIDEO_SETTINGS.agnes.model),
        resolution: readString(agnes, "resolution", DEFAULT_VIDEO_SETTINGS.agnes.resolution),
        aspectRatio: readString(agnes, "aspectRatio", DEFAULT_VIDEO_SETTINGS.agnes.aspectRatio),
        duration: readString(agnes, "duration", DEFAULT_VIDEO_SETTINGS.agnes.duration),
      },
      pollinations: {
        apiKey: readString(pollinations, "apiKey", ""),
        model: readString(pollinations, "model", DEFAULT_VIDEO_SETTINGS.pollinations.model),
        resolution: readString(
          pollinations,
          "resolution",
          DEFAULT_VIDEO_SETTINGS.pollinations.resolution,
        ),
        aspectRatio: readString(
          pollinations,
          "aspectRatio",
          DEFAULT_VIDEO_SETTINGS.pollinations.aspectRatio,
        ),
        duration: readString(
          pollinations,
          "duration",
          DEFAULT_VIDEO_SETTINGS.pollinations.duration,
        ),
      },
      opencode: {
        apiKey: readString(opencode, "apiKey", ""),
        model: readString(opencode, "model", DEFAULT_VIDEO_SETTINGS.opencode.model),
        resolution: readString(opencode, "resolution", DEFAULT_VIDEO_SETTINGS.opencode.resolution),
        aspectRatio: readString(
          opencode,
          "aspectRatio",
          DEFAULT_VIDEO_SETTINGS.opencode.aspectRatio,
        ),
        duration: readString(opencode, "duration", DEFAULT_VIDEO_SETTINGS.opencode.duration),
      },
      custom: {
        apiKey: readString(custom, "apiKey", ""),
        baseUrl: readString(custom, "baseUrl", DEFAULT_VIDEO_SETTINGS.custom.baseUrl),
        model: readString(custom, "model", DEFAULT_VIDEO_SETTINGS.custom.model),
        resolution: readString(custom, "resolution", DEFAULT_VIDEO_SETTINGS.custom.resolution),
        aspectRatio: readString(custom, "aspectRatio", DEFAULT_VIDEO_SETTINGS.custom.aspectRatio),
        duration: readString(custom, "duration", DEFAULT_VIDEO_SETTINGS.custom.duration),
      },
    };
  } catch {
    return DEFAULT_VIDEO_SETTINGS;
  }
}

export function saveVideoSettings(settings: VideoSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Private mode or quota: generating still works for this session.
  }
}
