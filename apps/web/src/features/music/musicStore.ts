"use client";

import { create } from "zustand";
import { useGenerationStore } from "@/features/generate/generationStore";
import type { ContinuationPlan } from "./continuation";
import { musicProvider, type GenerateMusicInput } from "./musicProviders";
import {
  DEFAULT_MUSIC_SETTINGS,
  loadMusicSettings,
  saveMusicSettings,
  type MusicSettings,
} from "./musicSettings";

export type GenerateMusicRequest = Omit<GenerateMusicInput, "settings" | "continuation"> & {
  /** Continue an existing clip instead of starting fresh; the result lands right behind it. */
  continuation?: ContinuationPlan;
};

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

  generate: ({ continuation, ...request }) =>
    useGenerationStore.getState().submit(
      musicProvider,
      { ...request, continuation: continuation?.source, settings: get().settings },
      {
        prompt: request.prompt,
        tag: continuation ? "continue" : request.mode,
        placement: continuation?.placement,
      },
    ),
}));
