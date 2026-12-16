"use client";

import { create } from "zustand";
import { useGenerationStore } from "@/features/generate/generationStore";
import { musicProvider, type GenerateMusicInput } from "./musicProviders";
import {
  DEFAULT_MUSIC_SETTINGS,
  loadMusicSettings,
  saveMusicSettings,
  type MusicSettings,
} from "./musicSettings";

export type GenerateMusicRequest = Omit<GenerateMusicInput, "settings">;

/** Music settings only. Jobs, queueing and timeline placement live in the shared generation store. */
interface MusicState {
  settings: MusicSettings;
  initSettings: () => void;
  setSettings: (settings: MusicSettings) => void;
  /** Queues a music job with the current settings and returns the job id. */
  generate: (request: GenerateMusicRequest) => string;
}

export const useMusicStore = create<MusicState>()((set, get) => ({
  settings: DEFAULT_MUSIC_SETTINGS,

  initSettings: () => set({ settings: loadMusicSettings() }),

  setSettings: (settings) => {
    saveMusicSettings(settings);
    set({ settings });
  },

  generate: (request) =>
    useGenerationStore
      .getState()
      .submit(
        musicProvider,
        { ...request, settings: get().settings },
        { prompt: request.prompt, tag: request.mode },
      ),
}));
