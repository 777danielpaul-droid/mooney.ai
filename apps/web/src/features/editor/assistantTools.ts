"use client";

import { ASPECT_RATIOS, resolutionForAspect } from "@mooney/utils";
import { useEditorStore } from "@/state/editorStore";
import type { PuterToolSpec } from "./assistantPuter";

/**
 * Editor actions the assistant may perform.
 *
 * Every tool goes through the same store actions the UI uses, so each edit lands
 * in the undo history like a manual one: anything the assistant does can be
 * undone with Cmd/Ctrl+Z. The assistant is told what is going on via
 * `describeProject()`, which is also what the `get_project_state` tool returns.
 */

const MAX_CLIPS_IN_SNAPSHOT = 60;

const round2 = (value: number) => Math.round(value * 100) / 100;

/** A compact, JSON-safe snapshot of the project and the editor's view state. */
export function describeProject() {
  const state = useEditorStore.getState();
  const { project } = state;
  const fps = project.settings.frameRate;
  const allClips = Object.values(project.entities.clips);

  const tracks = project.trackOrder
    .map((id) => project.entities.tracks[id])
    .filter((track): track is NonNullable<typeof track> => Boolean(track))
    .map((track) => ({
      id: track.id,
      name: track.name,
      kind: track.kind,
      locked: track.locked,
      hidden: track.hidden,
      muted: track.muted,
      clips: allClips
        .filter((clip) => clip.trackId === track.id)
        .sort((a, b) => a.startFrame - b.startFrame)
        .slice(0, MAX_CLIPS_IN_SNAPSHOT)
        .map((clip) => ({
          id: clip.id,
          name: clip.name,
          kind: clip.content.kind,
          start_frame: clip.startFrame,
          duration_frames: clip.durationFrames,
          start_seconds: round2(clip.startFrame / fps),
          duration_seconds: round2(clip.durationFrames / fps),
          locked: clip.locked,
          muted:
            clip.content.kind === "video" || clip.content.kind === "audio"
              ? clip.content.muted
              : null,
        })),
    }));

  return {
    project_name: project.name,
    resolution: project.settings.resolution,
    aspect_ratio: project.settings.aspectRatio,
    fps,
    duration_frames: project.durationFrames,
    duration_seconds: round2(project.durationFrames / fps),
    playhead_frame: state.playhead,
    playhead_seconds: round2(state.playhead / fps),
    is_playing: state.isPlaying,
    snapping: state.snapEnabled,
    export_in_frame: state.inPoint,
    export_out_frame: state.outPoint,
    selected_clip_ids: state.selectedClipIds,
    media_assets: Object.keys(project.entities.media).length,
    caption_tracks: Object.keys(project.entities.captionTracks).length,
    clip_count: allClips.length,
    tracks,
  };
}

type Args = Record<string, unknown>;

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const asString = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;
const asBool = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);

function parseArgs(raw: string | Record<string, unknown>): Args {
  if (typeof raw !== "string") return raw;
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" ? (parsed as Args) : {};
  } catch {
    return {};
  }
}

const fail = (error: string) => ({ ok: false, error });

function secondsToFrame(seconds: number): number {
  const fps = useEditorStore.getState().project.settings.frameRate;
  return Math.max(0, Math.round(seconds * fps));
}

function execute(name: string, args: Args, confirmed = false): Record<string, unknown> {
  const store = useEditorStore.getState();
  const { project } = store;

  switch (name) {
    case "get_project_state":
      return { ok: true, ...describeProject() };

    case "playback": {
      const action = asString(args.action);
      if (action !== "play" && action !== "pause" && action !== "toggle") {
        return fail('action must be "play", "pause" or "toggle".');
      }
      const wanted = action === "toggle" ? !store.isPlaying : action === "play";
      if (wanted !== store.isPlaying) store.togglePlaying();
      return { ok: true, is_playing: wanted };
    }

    case "seek": {
      const position = asString(args.position);
      const seconds = asNumber(args.seconds);
      const frame = asNumber(args.frame);
      let target: number;
      if (position === "start") target = 0;
      else if (position === "end") target = project.durationFrames;
      else if (seconds !== null) target = secondsToFrame(seconds);
      else if (frame !== null) target = Math.max(0, Math.round(frame));
      else return fail('Give "seconds", "frame" or position "start"/"end".');
      target = Math.min(target, project.durationFrames);
      store.setPlayhead(target);
      return { ok: true, playhead_frame: target };
    }

    case "split_clip": {
      const clipId = asString(args.clip_id);
      const atSeconds = asNumber(args.at_seconds);
      if (clipId) {
        if (!project.entities.clips[clipId]) return fail(`No clip with id ${clipId}.`);
        store.selectClips([clipId]);
      }
      if (atSeconds !== null) store.setPlayhead(secondsToFrame(atSeconds));
      const before = Object.keys(useEditorStore.getState().project.entities.clips).length;
      store.splitAtPlayhead();
      const after = Object.keys(useEditorStore.getState().project.entities.clips).length;
      if (after === before) {
        return fail("Nothing was split: no unlocked clip is under the playhead at that time.");
      }
      return { ok: true, clips_created: after - before };
    }

    case "duplicate_clips": {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.filter((id) => typeof id === "string")
        : [];
      const valid = ids.filter((id) => Boolean(project.entities.clips[id]));
      if (valid.length === 0) return fail("No matching clips to duplicate.");
      const before = Object.keys(project.entities.clips).length;
      store.selectClips(valid);
      store.duplicateSelected();
      const after = Object.keys(useEditorStore.getState().project.entities.clips).length;
      return {
        ok: after > before,
        duplicated: after - before,
        note: "Copies are placed after their originals and left selected.",
      };
    }

    case "move_clip": {
      const clipId = asString(args.clip_id);
      const startSeconds = asNumber(args.start_seconds);
      const trackId = asString(args.track_id) ?? undefined;
      if (!clipId || startSeconds === null)
        return fail('"clip_id" and "start_seconds" are required.');
      const clip = project.entities.clips[clipId];
      if (!clip) return fail(`No clip with id ${clipId}.`);
      if (clip.locked) return fail("That clip is locked.");
      if (trackId && !project.entities.tracks[trackId]) return fail(`No track with id ${trackId}.`);
      store.moveClipTo(clipId, secondsToFrame(startSeconds), trackId);
      store.endGesture();
      return { ok: true };
    }

    case "select_clips": {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.filter((id) => typeof id === "string")
        : [];
      const valid = ids.filter((id) => Boolean(project.entities.clips[id]));
      store.selectClips(valid);
      return { ok: true, selected: valid, ignored_unknown_ids: ids.length - valid.length };
    }

    case "delete_clips": {
      if (!confirmed) return { ok: false, confirmation_required: true };
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.filter((id) => typeof id === "string")
        : [];
      const valid = ids.filter((id) => Boolean(project.entities.clips[id]));
      if (valid.length === 0) return fail("No matching clips to delete.");
      const before = Object.keys(project.entities.clips).length;
      store.selectClips(valid);
      store.deleteSelected();
      const after = Object.keys(useEditorStore.getState().project.entities.clips).length;
      return { ok: after < before, deleted: before - after, note: "Undo restores them." };
    }

    case "mute_clips": {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.filter((id) => typeof id === "string")
        : [];
      const muted = asBool(args.muted);
      const valid = ids.filter((id) => Boolean(project.entities.clips[id]));
      if (valid.length === 0) return fail("No matching clips.");
      if (muted === null) return fail('"muted" must be true or false.');

      // The store action toggles; it converges a selection on one state, so call it
      // only for clips that are not already in the wanted state.
      const needsChange = valid.filter((id) => {
        const content = project.entities.clips[id]?.content;
        return (content?.kind === "video" || content?.kind === "audio") && content.muted !== muted;
      });
      if (needsChange.length === 0) return { ok: true, changed: 0, note: "Already in that state." };
      store.toggleMuteClips(needsChange);
      return { ok: true, changed: needsChange.length };
    }

    case "detach_audio": {
      const ids = Array.isArray(args.clip_ids)
        ? args.clip_ids.filter((id) => typeof id === "string")
        : [];
      const valid = ids.filter((id) => Boolean(project.entities.clips[id]));
      if (valid.length === 0) return fail("No matching clips.");
      const before = Object.keys(project.entities.clips).length;
      store.selectClips(valid);
      store.detachAudioFromSelected();
      const created = Object.keys(useEditorStore.getState().project.entities.clips).length - before;
      if (created === 0) {
        return fail(
          "Nothing was detached: the clips must be unlocked, unmuted video clips whose footage has sound.",
        );
      }
      return { ok: true, audio_clips_created: created, note: "The video clips are now muted." };
    }

    case "set_export_range": {
      if (asBool(args.clear) === true) {
        store.clearInOut();
        return { ok: true, cleared: true };
      }
      const inSeconds = asNumber(args.in_seconds);
      const outSeconds = asNumber(args.out_seconds);
      if (inSeconds === null && outSeconds === null) {
        return fail('Give "in_seconds", "out_seconds" or "clear": true.');
      }
      if (inSeconds !== null) store.setInPoint(secondsToFrame(inSeconds));
      if (outSeconds !== null) store.setOutPoint(secondsToFrame(outSeconds));
      const next = useEditorStore.getState();
      return { ok: true, export_in_frame: next.inPoint, export_out_frame: next.outPoint };
    }

    case "set_aspect_ratio": {
      const preset = asString(args.preset);
      const option = ASPECT_RATIOS.find((candidate) => candidate.id === preset);
      if (!option) {
        return fail(`Unknown preset. Available: ${ASPECT_RATIOS.map((o) => o.id).join(", ")}.`);
      }
      store.setAspectRatio(option.id, resolutionForAspect(option.ratio));
      return { ok: true, aspect_ratio: option.id };
    }

    case "add_track": {
      const kind = asString(args.kind);
      if (kind !== "video" && kind !== "audio") return fail('kind must be "video" or "audio".');
      store.addTrack(kind);
      return { ok: true };
    }

    case "set_track_flag": {
      const trackId = asString(args.track_id);
      const flag = asString(args.flag);
      const value = asBool(args.value);
      if (!trackId || !project.entities.tracks[trackId]) return fail("Unknown track_id.");
      if (flag !== "locked" && flag !== "hidden" && flag !== "muted") {
        return fail('flag must be "locked", "hidden" or "muted".');
      }
      if (value === null) return fail('"value" must be true or false.');
      store.setTrackFlag(trackId, flag, value);
      return { ok: true };
    }

    case "set_snapping": {
      const enabled = asBool(args.enabled);
      if (enabled === null) return fail('"enabled" must be true or false.');
      if (enabled !== store.snapEnabled) store.toggleSnap();
      return { ok: true, snapping: enabled };
    }

    case "zoom_timeline": {
      const direction = asString(args.direction);
      if (direction !== "in" && direction !== "out")
        return fail('direction must be "in" or "out".');
      store.zoomBy(direction === "in" ? 1.5 : 1 / 1.5);
      return { ok: true };
    }

    case "undo":
      if (store.history.past.length === 0) return fail("Nothing to undo.");
      store.undo();
      return { ok: true };

    case "redo":
      if (store.history.future.length === 0) return fail("Nothing to redo.");
      store.redo();
      return { ok: true };

    case "rename_project": {
      const newName = asString(args.name);
      if (!newName) return fail('"name" is required.');
      store.renameProject(newName);
      return { ok: true };
    }

    default:
      return fail(`Unknown tool "${name}".`);
  }
}

/** Runs one tool call and returns the JSON string handed back to the model. */
export function runTool(
  name: string,
  rawArguments: string | Record<string, unknown>,
  options: { confirmed?: boolean } = {},
): string {
  try {
    return JSON.stringify(execute(name, parseArgs(rawArguments), options.confirmed));
  } catch (error) {
    return JSON.stringify(fail(error instanceof Error ? error.message : "Tool failed."));
  }
}

export function deleteClipIds(rawArguments: string | Record<string, unknown>): string[] {
  const ids = parseArgs(rawArguments).clip_ids;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

export function deleteClipNames(ids: string[]): string[] {
  const clips = useEditorStore.getState().project.entities.clips;
  return ids.map((id) => clips[id]?.name ?? `Unknown clip (${id})`);
}

const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
): PuterToolSpec => ({
  type: "function",
  function: {
    name,
    description,
    parameters: { type: "object", properties, required },
  },
});

export const TOOL_SPECS: PuterToolSpec[] = [
  tool(
    "get_project_state",
    "Returns the current project: tracks, clips (with ids, kinds, start and duration), playhead, selection and export range. Call this before acting on specific clips.",
  ),
  tool(
    "playback",
    "Play, pause or toggle playback.",
    { action: { type: "string", enum: ["play", "pause", "toggle"] } },
    ["action"],
  ),
  tool("seek", "Move the playhead to a time, a frame, or the start/end of the project.", {
    seconds: { type: "number", description: "Time in seconds." },
    frame: { type: "integer", description: "Frame number." },
    position: { type: "string", enum: ["start", "end"] },
  }),
  tool(
    "split_clip",
    "Split a clip in two. Optionally select a clip by id and/or move the playhead to a time first; otherwise splits the clip under the playhead.",
    {
      clip_id: { type: "string", description: "Clip to split (optional)." },
      at_seconds: { type: "number", description: "Where to cut, in seconds (optional)." },
    },
  ),
  tool(
    "duplicate_clips",
    "Duplicate clips by id. Each copy is inserted directly after its original and left selected; later clips on that track shift right. Locked clips are skipped.",
    { clip_ids: { type: "array", items: { type: "string" } } },
    ["clip_ids"],
  ),
  tool(
    "move_clip",
    "Move a clip to a new start time, optionally onto another track.",
    {
      clip_id: { type: "string" },
      start_seconds: { type: "number" },
      track_id: { type: "string", description: "Target track (optional)." },
    },
    ["clip_id", "start_seconds"],
  ),
  tool(
    "select_clips",
    "Select clips by id (replaces the current selection).",
    { clip_ids: { type: "array", items: { type: "string" } } },
    ["clip_ids"],
  ),
  tool(
    "delete_clips",
    "Delete clips by id after the user explicitly confirms in the app. The gap is closed (ripple delete); the user can undo this.",
    { clip_ids: { type: "array", items: { type: "string" } } },
    ["clip_ids"],
  ),
  tool(
    "mute_clips",
    "Mute or unmute the own sound of video/audio clips, so a shot can be given new sound. Only that clip is silenced, its track stays untouched.",
    {
      clip_ids: { type: "array", items: { type: "string" } },
      muted: { type: "boolean", description: "true = mute, false = unmute." },
    },
    ["clip_ids", "muted"],
  ),
  tool(
    "detach_audio",
    "Split the sound of video clips onto their own audio track. The video clip is muted and an independent audio clip takes its place in time, so picture and sound can be edited separately.",
    { clip_ids: { type: "array", items: { type: "string" } } },
    ["clip_ids"],
  ),
  tool("set_export_range", "Set or clear the in/out points that limit the export range.", {
    in_seconds: { type: "number" },
    out_seconds: { type: "number" },
    clear: { type: "boolean", description: "Clear both points." },
  }),
  tool(
    "set_aspect_ratio",
    "Change the output aspect ratio of the project.",
    { preset: { type: "string", enum: ASPECT_RATIOS.map((option) => option.id) } },
    ["preset"],
  ),
  tool("add_track", "Add an empty track.", { kind: { type: "string", enum: ["video", "audio"] } }, [
    "kind",
  ]),
  tool(
    "set_track_flag",
    "Lock, hide or mute a track.",
    {
      track_id: { type: "string" },
      flag: { type: "string", enum: ["locked", "hidden", "muted"] },
      value: { type: "boolean" },
    },
    ["track_id", "flag", "value"],
  ),
  tool("set_snapping", "Turn timeline snapping on or off.", { enabled: { type: "boolean" } }, [
    "enabled",
  ]),
  tool(
    "zoom_timeline",
    "Zoom the timeline in or out.",
    { direction: { type: "string", enum: ["in", "out"] } },
    ["direction"],
  ),
  tool("undo", "Undo the last edit."),
  tool("redo", "Redo the last undone edit."),
  tool("rename_project", "Rename the project.", { name: { type: "string" } }, ["name"]),
];

/** Short human label for a tool call, shown as a chip in the chat. */
export function toolLabel(name: string): string {
  return name.replace(/_/g, " ");
}
