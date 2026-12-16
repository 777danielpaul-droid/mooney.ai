/**
 * The one contract every generator (music, video, later more) implements.
 *
 * A provider only knows how to turn its input into media bytes. Queueing,
 * progress, cancelling, importing and placing on the timeline are shared and
 * live in `generationStore.ts`, so swapping a model or an API means writing one
 * object with a `run` function and nothing else.
 */

export type GeneratorKind = "music" | "video";

/**
 * "local-heavy" jobs (MusicGen, local video models, ...) run strictly one at a
 * time across all kinds so a 16 GB machine never holds two big models at once.
 * "remote" jobs may overlap a little.
 */
export type GeneratorWeight = "remote" | "local-heavy";

export interface GeneratorProgress {
  phase: string;
  /** 0–100 when the provider reports one. */
  progress?: number;
}

export interface GeneratedMedia {
  blob: Blob;
  mime: string;
}

export interface GeneratorContext {
  signal: AbortSignal;
  progress: (update: GeneratorProgress) => void;
}

export interface GeneratorProvider<Input> {
  id: string;
  kind: GeneratorKind;
  /** Decided per call: the same provider is "local-heavy" for localhost, "remote" otherwise. */
  weight: (input: Input) => GeneratorWeight;
  /** Model name shown next to the job. */
  model: (input: Input) => string;
  run: (input: Input, context: GeneratorContext) => Promise<GeneratedMedia>;
}
