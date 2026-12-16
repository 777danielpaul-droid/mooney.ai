"use client";

import { create } from "zustand";
import { loadSettings as loadAssistantSettings } from "@/features/editor/assistantProviders";
import { useGenerationStore } from "@/features/generate/generationStore";
import { videoProviders, type GenerateVideoInput } from "./videoProviders";
import {
  DEFAULT_VIDEO_SETTINGS,
  loadVideoSettings,
  saveVideoSettings,
  type VideoSettings,
} from "./videoSettings";

export type GenerateRequest = Omit<GenerateVideoInput, "settings">;

/** Video settings only. Jobs, queueing and timeline placement live in the shared generation store. */
interface VideoState {
  settings: VideoSettings;
  initSettings: () => void;
  setSettings: (settings: VideoSettings) => void;
  /** Queues a video job with the current provider and returns the job id. */
  generate: (request: GenerateRequest) => string;
}

export const useVideoStore = create<VideoState>()((set, get) => ({
  settings: DEFAULT_VIDEO_SETTINGS,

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

  generate: (request) => {
    const { settings } = get();
    return useGenerationStore
      .getState()
      .submit(
        videoProviders[settings.provider],
        { ...request, settings },
        { prompt: request.prompt },
      );
  },
}));
