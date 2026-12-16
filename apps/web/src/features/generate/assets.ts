"use client";

import { createMediaStore } from "@mooney/media-engine";
import type { Id } from "@mooney/types";
import { useEditorStore } from "@/state/editorStore";

let mediaStore: ReturnType<typeof createMediaStore> | null = null;
export function getMediaStore() {
  mediaStore ??= createMediaStore();
  return mediaStore;
}

/** Bytes of a media-library asset, for providers that take a reference image, video or audio. */
export async function blobForAsset(assetId: Id): Promise<{ blob: Blob; name: string }> {
  const asset = useEditorStore.getState().project.entities.media[assetId];
  if (!asset) throw new Error("The selected reference is no longer in the media library.");
  if (asset.source.type !== "indexeddb") {
    throw new Error("Only media stored in this browser can be used as a reference.");
  }
  const blob = await getMediaStore().get(asset.source.key);
  if (!blob) throw new Error("The reference media bytes are missing from local storage.");
  return { blob, name: asset.name };
}

export function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the reference media."));
    reader.readAsDataURL(blob);
  });
}
