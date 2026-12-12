"use client";

import { create } from "zustand";
import { createMediaStore, importFiles } from "@cutaway/media-engine";
import { createId } from "@cutaway/utils";
import { useEditorStore } from "@/state/editorStore";
import { loadSettings as loadAssistantSettings } from "@/features/editor/assistantProviders";
import { generateVideo, type GenerateVideoInput, type VideoProgress } from "./videoProviders";
import {
  DEFAULT_VIDEO_SETTINGS,
  loadVideoSettings,
  saveVideoSettings,
  type VideoProviderId,
  type VideoSettings,
} from "./videoSettings";

/** One generation job, kept outside the editor document (no undo entries for progress). */
export interface VideoJob {
  id: string;
  prompt: string;
  provider: VideoProviderId;
  model: string;
  status: "running" | "succeeded" | "failed";
  phase: string;
  progress: number | null;
  error?: string;
  assetId?: string;
  createdAt: number;
}

export type GenerateRequest = Omit<GenerateVideoInput, "settings">;

interface VideoState {
  settings: VideoSettings;
  jobs: VideoJob[];
  initSettings: () => void;
  setSettings: (settings: VideoSettings) => void;
  generate: (request: GenerateRequest) => Promise<void>;
  cancel: (id: string) => void;
  dismiss: (id: string) => void;
}

const controllers = new Map<string, AbortController>();
let mediaStore: ReturnType<typeof createMediaStore> | null = null;
function getMediaStore() {
  mediaStore ??= createMediaStore();
  return mediaStore;
}

/** Keeps a failed/cancelled job on screen until the user dismisses it. */
const MAX_JOBS = 12;

export const useVideoStore = create<VideoState>()((set, get) => ({
  settings: DEFAULT_VIDEO_SETTINGS,
  jobs: [],

  initSettings: () => {
    const settings = loadVideoSettings();
    // One OpenCode key is enough for chat and video — reuse it if present.
    if (!settings.opencode.apiKey.trim()) {
      settings.opencode.apiKey = loadAssistantSettings().opencode.apiKey;
    }
    set({ settings });
  },

  setSettings: (settings) => {
    saveVideoSettings(settings);
    set({ settings });
  },

  cancel: (id) => {
    controllers.get(id)?.abort();
    set((state) => ({
      jobs: state.jobs.map((job) =>
        job.id === id
          ? { ...job, status: "failed", phase: "Cancelled", error: "Cancelled", progress: null }
          : job,
      ),
    }));
  },

  dismiss: (id) => {
    controllers.delete(id);
    set((state) => ({ jobs: state.jobs.filter((job) => job.id !== id) }));
  },

  generate: async (request) => {
    const settings = get().settings;
    const config =
      settings.provider === "custom"
        ? settings.custom
        : settings.provider === "opencode"
          ? settings.opencode
          : settings.provider === "agnes"
            ? settings.agnes
            : settings.pollinations;
    const job: VideoJob = {
      id: createId("video"),
      prompt: request.prompt.trim(),
      provider: settings.provider,
      model: config.model.trim(),
      status: "running",
      phase: "Queued",
      progress: null,
      createdAt: Date.now(),
    };

    set((state) => ({ jobs: [job, ...state.jobs].slice(0, MAX_JOBS) }));

    const patch = (update: Partial<VideoJob>) =>
      set((state) => ({
        jobs: state.jobs.map((existing) =>
          existing.id === job.id ? { ...existing, ...update } : existing,
        ),
      }));

    const controller = new AbortController();
    controllers.set(job.id, controller);

    try {
      const blob = await generateVideo(
        { ...request, settings },
        (update: VideoProgress) =>
          patch({ phase: update.phase, progress: update.progress ?? null }),
        controller.signal,
      );

      patch({ phase: "Importing", progress: 100 });
      const name = `${
        job.prompt
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 40) || "generated"
      }.mp4`;
      const result = await importFiles([new File([blob], name, { type: "video/mp4" })], {
        store: getMediaStore(),
        onAssetUpdated: (asset) => useEditorStore.getState().upsertMediaAsset(asset),
      });
      const asset = result.assets[0];
      if (!asset)
        throw new Error(result.errors[0]?.message ?? "The generated video could not be imported.");

      const editor = useEditorStore.getState();
      editor.addMediaAssets([asset]);
      // Place it at the playhead, pushing anything later on that track to the right.
      editor.addClipFromAsset(asset.id, Math.round(editor.playhead));

      patch({ status: "succeeded", phase: "Done", assetId: asset.id });
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === "AbortError";
      patch({
        status: "failed",
        phase: cancelled ? "Cancelled" : "Failed",
        error: cancelled
          ? "Cancelled"
          : error instanceof Error
            ? error.message
            : "Generation failed.",
        progress: null,
      });
    } finally {
      controllers.delete(job.id);
    }
  },
}));
