"use client";

import { importFiles, type MediaBlobStore } from "@cutaway/media-engine";
import { capturePreviewFrame } from "@/features/preview/previewCapture";
import { useEditorStore } from "@/state/editorStore";

/** Runs a reference file through the normal import pipeline into IndexedDB. */
export async function importReferenceAsset(store: MediaBlobStore, file: File): Promise<string> {
  const result = await importFiles([file], {
    store,
    onAssetUpdated: (asset) => useEditorStore.getState().upsertMediaAsset(asset),
  });
  const asset = result.assets[0];
  if (!asset) throw new Error(result.errors[0]?.message ?? "Could not import the reference image.");

  useEditorStore.getState().addMediaAssets([asset]);
  return asset.id;
}

/**
 * Freezes the current preview frame into a real image asset so it can be used
 * as a video start/end frame. The still also shows up in the media library.
 */
export async function frameFromPreview(store: MediaBlobStore, frame: number): Promise<string> {
  const dataUrl = capturePreviewFrame();
  if (!dataUrl) throw new Error("The preview is not ready yet. Move the playhead onto a frame.");

  const blob = await (await fetch(dataUrl)).blob();
  return importReferenceAsset(
    store,
    new File([blob], `Preview frame ${frame}.png`, { type: "image/png" }),
  );
}
