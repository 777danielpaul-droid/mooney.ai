import type { MediaBlobStore } from "@mooney/media-engine";
import { referencedBlobKeys, serializeProject } from "@mooney/project-io";
import type { ProjectDocument } from "@mooney/types";

/**
 * Project bundle: the project document *and* its footage in one file.
 *
 * A plain project file only holds the timeline. The media lives in IndexedDB,
 * which is private to one origin — so the deployed site and localhost each see
 * an empty library, and a plain project file opened there has clips pointing at
 * footage that does not exist. A bundle carries the bytes along.
 *
 * Layout (no compression — video is already compressed, and skipping it keeps
 * both directions streaming-friendly and dependency-free):
 *
 *   [8 bytes]  magic "MOONEYB1"
 *   [4 bytes]  header length, uint32 little-endian
 *   [N bytes]  header, UTF-8 JSON: { project, blobs: [{ key, size, type }] }
 *   [...]      the blobs back to back, in header order
 */

export const BUNDLE_EXTENSION = "mooneypack";

const MAGIC = "MOONEYB1";
const PREFIX_BYTES = MAGIC.length + 4;

interface BundleHeader {
  format: "mooney-bundle";
  version: 1;
  /** The project document, exactly as `serializeProject` writes it. */
  project: string;
  blobs: { key: string; size: number; type: string }[];
}

export interface CreatedBundle {
  blob: Blob;
  /** Referenced blobs that were no longer in the store and could not be packed. */
  missing: number;
}

export async function createBundle(
  project: ProjectDocument,
  store: MediaBlobStore,
): Promise<CreatedBundle> {
  const blobs: BundleHeader["blobs"] = [];
  const parts: BlobPart[] = [];
  let missing = 0;

  for (const key of referencedBlobKeys(project)) {
    const blob = await store.get(key);
    if (!blob) {
      missing += 1;
      continue;
    }
    blobs.push({ key, size: blob.size, type: blob.type });
    parts.push(blob);
  }

  const header: BundleHeader = {
    format: "mooney-bundle",
    version: 1,
    project: serializeProject(project),
    blobs,
  };
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));

  const prefix = new Uint8Array(PREFIX_BYTES);
  prefix.set(new TextEncoder().encode(MAGIC), 0);
  new DataView(prefix.buffer).setUint32(MAGIC.length, headerBytes.byteLength, true);

  return {
    blob: new Blob([prefix, headerBytes, ...parts], { type: "application/octet-stream" }),
    missing,
  };
}

/** True when the file starts with the bundle magic bytes. */
export async function isBundleFile(file: File): Promise<boolean> {
  if (file.size < PREFIX_BYTES) return false;
  const head = new TextDecoder().decode(await file.slice(0, MAGIC.length).arrayBuffer());
  return head === MAGIC;
}

export interface ReadBundle {
  /** Serialized project, ready for `parseProjectFile`. */
  projectText: string;
  /** Number of media blobs written into the local store. */
  restored: number;
}

/** Writes every blob in the bundle into `store` and returns the project text. */
export async function readBundle(file: File, store: MediaBlobStore): Promise<ReadBundle> {
  const prefix = await file.slice(0, PREFIX_BYTES).arrayBuffer();
  const headerLength = new DataView(prefix).getUint32(MAGIC.length, true);
  const headerEnd = PREFIX_BYTES + headerLength;
  if (headerEnd > file.size) {
    throw new Error("Die Bundle-Datei ist beschädigt (Header abgeschnitten).");
  }

  const header = JSON.parse(
    await file.slice(PREFIX_BYTES, headerEnd).text(),
  ) as Partial<BundleHeader>;
  if (header.format !== "mooney-bundle" || typeof header.project !== "string") {
    throw new Error("Das ist keine gültige Mooney-Bundle-Datei.");
  }

  const blobs = header.blobs ?? [];
  const total = blobs.reduce((sum, entry) => sum + entry.size, 0);
  if (headerEnd + total > file.size) {
    throw new Error("Die Bundle-Datei ist unvollständig (Mediendaten fehlen).");
  }

  let offset = headerEnd;
  for (const entry of blobs) {
    await store.put(entry.key, file.slice(offset, offset + entry.size, entry.type));
    offset += entry.size;
  }

  return { projectText: header.project, restored: blobs.length };
}
