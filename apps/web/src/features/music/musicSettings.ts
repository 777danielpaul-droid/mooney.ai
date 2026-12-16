"use client";

/** Settings for the custom/local music endpoint. Stored in this browser only. */

export type MusicMode = "song" | "beat" | "sfx";
export type MusicEndpointFormat = "generic" | "huggingface";

export interface MusicSettings {
  baseUrl: string;
  apiKey: string;
  format: MusicEndpointFormat;
  model: string;
  duration: string;
  style: string;
}

export const DEFAULT_MUSIC_SETTINGS: MusicSettings = {
  baseUrl: "http://localhost:5000/generate",
  apiKey: "",
  format: "generic",
  model: "musicgen-small",
  duration: "15",
  style: "cinematic",
};

export const MUSIC_STYLES = [
  "cinematic",
  "lo-fi",
  "trap",
  "house",
  "ambient",
  "orchestral",
  "rock",
  "jazz",
];

const STORAGE_KEY = "mooney:music-settings";
const LEGACY_STORAGE_KEY = "cutaway:music-settings";

function readString(source: Record<string, unknown> | undefined, key: keyof MusicSettings): string {
  const value = source?.[key];
  return typeof value === "string" ? value : DEFAULT_MUSIC_SETTINGS[key];
}

export function loadMusicSettings(): MusicSettings {
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) ?? window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return DEFAULT_MUSIC_SETTINGS;
    const saved = JSON.parse(raw) as Partial<MusicSettings>;
    const source = saved as Record<string, unknown>;
    const format = saved.format;
    return {
      baseUrl: readString(source, "baseUrl"),
      apiKey: readString(source, "apiKey"),
      format: format === "huggingface" ? "huggingface" : "generic",
      model: readString(source, "model"),
      duration: readString(source, "duration"),
      style: readString(source, "style"),
    };
  } catch {
    return DEFAULT_MUSIC_SETTINGS;
  }
}

export function saveMusicSettings(settings: MusicSettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
  } catch {
    // Private mode or quota: generation still works for this session.
  }
}
