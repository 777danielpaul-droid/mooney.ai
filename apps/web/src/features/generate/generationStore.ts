"use client";

import { create } from "zustand";
import { importFiles } from "@mooney/media-engine";
import type { Id } from "@mooney/types";
import { createId } from "@mooney/utils";
import { useEditorStore } from "@/state/editorStore";
import { getMediaStore } from "./assets";
import type { GeneratedMedia, GeneratorKind, GeneratorProvider } from "./contract";
import { isAbortError } from "./net";
import { enterLane } from "./queue";

/**
 * The single generation pipeline:
 * queue lane → provider.run → import into the media library → place on the timeline.
 * Jobs live outside the editor document, so progress creates no undo entries.
 */

export interface GenerationJob {
  id: string;
  kind: GeneratorKind;
  provider: string;
  model: string;
  prompt: string;
  /** Short label shown before the prompt, e.g. the music mode. */
  tag?: string;
  status: "queued" | "running" | "succeeded" | "failed";
  phase: string;
  progress: number | null;
  error?: string;
  assetId?: string;
  createdAt: number;
}

export function isActive(job: GenerationJob): boolean {
  return job.status === "queued" || job.status === "running";
}

/** Where the finished clip goes. Defaults to the playhead on the first fitting track. */
export interface Placement {
  frame: number;
  trackId?: Id;
}

interface SubmitMeta {
  prompt: string;
  tag?: string;
  placement?: Placement;
}

interface GenerationState {
  jobs: GenerationJob[];
  /** Queues a job and returns its id right away; the clip appears on the timeline when it finishes. */
  submit: <Input>(provider: GeneratorProvider<Input>, input: Input, meta: SubmitMeta) => string;
  cancel: (id: string) => void;
  dismiss: (id: string) => void;
}

const controllers = new Map<string, AbortController>();

/** Keeps a failed/cancelled job on screen until the user dismisses it. */
const MAX_JOBS = 12;

function extensionFor(mime: string): string {
  if (mime.startsWith("video/")) return mime.includes("webm") ? "webm" : "mp4";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("ogg")) return "ogg";
  return "mp3";
}

function fileName(job: GenerationJob, mime: string): string {
  const slug = job.prompt
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40);
  return `${slug || job.tag?.toLowerCase() || job.kind}.${extensionFor(mime)}`;
}

async function importAndPlace(job: GenerationJob, media: GeneratedMedia, placement: Placement) {
  const result = await importFiles(
    [new File([media.blob], fileName(job, media.mime), { type: media.mime })],
    {
      store: getMediaStore(),
      onAssetUpdated: (asset) => useEditorStore.getState().upsertMediaAsset(asset),
    },
  );
  const asset = result.assets[0];
  if (!asset) {
    throw new Error(result.errors[0]?.message ?? "The generated media could not be imported.");
  }
  const editor = useEditorStore.getState();
  editor.addMediaAssets([asset]);
  // Pushes anything later on that track to the right.
  editor.addClipFromAsset(asset.id, placement.frame, placement.trackId);
  return asset.id;
}

export const useGenerationStore = create<GenerationState>()((set) => {
  const patch = (id: string, update: Partial<GenerationJob>) =>
    set((state) => ({
      jobs: state.jobs.map((job) => (job.id === id ? { ...job, ...update } : job)),
    }));

  return {
    jobs: [],

    submit: (provider, input, meta) => {
      const job: GenerationJob = {
        id: createId(provider.kind),
        kind: provider.kind,
        provider: provider.id,
        model: provider.model(input),
        prompt: meta.prompt.trim(),
        tag: meta.tag,
        status: "queued",
        phase: "Queued",
        progress: null,
        createdAt: Date.now(),
      };
      // Where the user was when they pressed Generate, not where the playhead is when a queued job ends.
      const placement: Placement = meta.placement ?? {
        frame: Math.round(useEditorStore.getState().playhead),
      };
      const controller = new AbortController();
      controllers.set(job.id, controller);
      set((state) => ({ jobs: [job, ...state.jobs].slice(0, MAX_JOBS) }));

      void (async () => {
        let release: (() => void) | undefined;
        const free = () => {
          release?.();
          release = undefined;
        };
        try {
          release = await enterLane(provider.weight(input), controller.signal);
          patch(job.id, { status: "running", phase: "Starting" });
          const media = await provider.run(input, {
            signal: controller.signal,
            progress: (update) =>
              patch(job.id, { phase: update.phase, progress: update.progress ?? null }),
          });
          free();

          patch(job.id, { phase: "Importing", progress: 100 });
          const assetId = await importAndPlace(job, media, placement);
          patch(job.id, { status: "succeeded", phase: "Done", assetId });
        } catch (error) {
          const cancelled = isAbortError(error);
          patch(job.id, {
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
          free();
          controllers.delete(job.id);
        }
      })();

      return job.id;
    },

    cancel: (id) => {
      const controller = controllers.get(id);
      if (!controller) return;
      controller.abort();
      patch(id, { status: "failed", phase: "Cancelled", error: "Cancelled", progress: null });
    },

    dismiss: (id) => set((state) => ({ jobs: state.jobs.filter((job) => job.id !== id) })),
  };
});
