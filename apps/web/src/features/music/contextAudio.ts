"use client";

import { decodeToMonoPcm } from "@/features/audio/decodeMono";
import { encodeWav } from "@/features/audio/wav";
import { blobForAsset, dataUrl } from "@/features/generate/assets";
import { CONTEXT_SAMPLE_RATE, MIN_CONTEXT_SECONDS, type ContinuationSource } from "./continuation";

/** The context as a base64 WAV data URL, plus its exact length, ready for the request body. */
export async function contextAudio(
  source: ContinuationSource,
): Promise<{ audio_prompt: string; prompt_seconds: number }> {
  const { blob } = await blobForAsset(source.assetId);
  const pcm = await decodeToMonoPcm(blob, CONTEXT_SAMPLE_RATE);
  const from = Math.floor(source.startSeconds * CONTEXT_SAMPLE_RATE);
  const to = Math.min(pcm.length, Math.ceil(source.endSeconds * CONTEXT_SAMPLE_RATE));
  const slice = pcm.subarray(from, to);
  if (slice.length < MIN_CONTEXT_SECONDS * CONTEXT_SAMPLE_RATE) {
    throw new Error("The clip's source audio is shorter than the clip claims. Re-import it.");
  }
  return {
    audio_prompt: await dataUrl(encodeWav(slice, CONTEXT_SAMPLE_RATE)),
    prompt_seconds: slice.length / CONTEXT_SAMPLE_RATE,
  };
}
