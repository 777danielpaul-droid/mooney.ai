import type { Id, ProjectDocument } from "@mooney/types";

/**
 * Builds a throwaway project containing only the clips to export.
 *
 * Clips keep their absolute timeline frames — the export range does the
 * trimming — while captions and unrelated clips are dropped so they cannot leak
 * into the render.
 */
export function projectForClipsExport(
  project: ProjectDocument,
  clipIds: readonly Id[],
  label: string,
): ProjectDocument | null {
  const chosen = clipIds
    .map((id) => project.entities.clips[id])
    .filter((clip): clip is NonNullable<typeof clip> => Boolean(clip));
  if (chosen.length === 0) return null;

  const start = Math.min(...chosen.map((clip) => clip.startFrame));
  const end = Math.max(...chosen.map((clip) => clip.startFrame + clip.durationFrames));
  if (end <= start) return null;

  const clips = Object.fromEntries(chosen.map((clip) => [clip.id, clip]));

  return {
    ...project,
    name: `${project.name} - ${label}`,
    durationFrames: end,
    entities: { ...project.entities, clips, captionTracks: {} },
    exportSettings: { ...project.exportSettings, range: { start, end } },
  };
}
