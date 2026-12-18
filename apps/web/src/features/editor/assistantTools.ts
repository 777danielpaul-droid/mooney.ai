"use client";

import { ASPECT_RATIOS, resolutionForAspect } from "@mooney/utils";
import { useEditorStore } from "@/state/editorStore";
import {
  isActive,
  useGenerationStore,
  type GenerationJob,
} from "@/features/generate/generationStore";
import { maxNewSeconds, planContinuation } from "@/features/music/continuation";
import type { MusicMode } from "@/features/music/musicSettings";
import { useMusicStore } from "@/features/music/musicStore";
import { useVideoStore } from "@/features/video/videoStore";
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
const MAX_JOBS_IN_SNAPSHOT = 5;
const MUSIC_MODES: readonly MusicMode[] = ["song", "beat", "sfx"];

const round2 = (value: number) => Math.round(value * 100) / 100;

function describeJob(job: GenerationJob) {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    phase: job.phase,
    ...(job.progress !== null ? { progress_percent: job.progress } : {}),
    prompt: job.prompt.slice(0, 80),
    ...(job.status === "failed" && job.error ? { error: job.error.slice(0, 200) } : {}),
  };
}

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

  const jobs = useGenerationStore.getState().jobs.slice(0, MAX_JOBS_IN_SNAPSHOT);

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
    ...(jobs.length > 0 ? { generation_jobs: jobs.map(describeJob) } : {}),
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

/** Same rule as the panels: one queued or running job per kind at a time. */
const busyWith = (kind: GenerationJob["kind"]) =>
  useGenerationStore.getState().jobs.some((job) => job.kind === kind && isActive(job));

function execute(name: string, args: Args): Record<string, unknown> {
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

    case "generate_music": {
      const prompt = asString(args.prompt);
      if (!prompt) return fail('"prompt" is required.');
      const mode = asString(args.mode) ?? "beat";
      if (!MUSIC_MODES.includes(mode as MusicMode))
        return fail('mode must be "song", "beat" or "sfx".');
      if (busyWith("music")) {
        return fail("A music generation is already queued or running. Wait until it has finished.");
      }

      // The panel loads the saved settings when it opens; the assistant may run before that.
      useMusicStore.getState().initSettings();
      const music = useMusicStore.getState();
      if (!music.settings.baseUrl.trim()) {
        return fail("No music endpoint is set. Ask the user to enter one in the AI Music panel.");
      }

      let duration = Math.max(
        1,
        Math.round(
          asNumber(args.duration_seconds) ??
            (Number(music.settings.duration) || (mode === "sfx" ? 3 : 15)),
        ),
      );
      let continuation;
      const continueClipId = asString(args.continue_clip_id);
      if (continueClipId) {
        const planned = planContinuation(
          project.entities.clips[continueClipId],
          project.settings.frameRate,
        );
        if ("reason" in planned) return fail(planned.reason);
        continuation = planned.plan;
        duration = Math.min(duration, maxNewSeconds(planned.plan.source));
      }

      const jobId = music.generate({
        prompt,
        mode: mode as MusicMode,
        lyrics: asString(args.lyrics) ?? "",
        style: asString(args.style) ?? music.settings.style,
        duration,
        continuation,
      });
      return {
        ok: true,
        job_id: jobId,
        queued: true,
        duration_seconds: duration,
        will_be_placed: continuation ? "right behind the continued clip" : "at the playhead",
        note: "Generation runs in the background. See generation_jobs in the project state for progress or errors.",
      };
    }

    case "generate_video": {
      const prompt = asString(args.prompt);
      if (!prompt) return fail('"prompt" is required.');
      if (busyWith("video")) {
        return fail("A video generation is already queued or running. Wait until it has finished.");
      }

      useVideoStore.getState().initSettings();
      const video = useVideoStore.getState();
      const { provider } = video.settings;
      const config = video.settings[provider];
      const duration = Math.max(
        1,
        Math.round(asNumber(args.duration_seconds) ?? (Number(config.duration) || 6)),
      );

      const jobId = video.generate({
        prompt,
        mode: "text",
        duration,
        aspectRatio: asString(args.aspect_ratio) ?? config.aspectRatio,
        resolution: config.resolution,
      });
      return {
        ok: true,
        job_id: jobId,
        queued: true,
        provider,
        model: config.model,
        duration_seconds: duration,
        will_be_placed: "at the playhead",
        note: "Generation runs in the background. See generation_jobs in the project state for progress or errors.",
      };
    }

    default:
      return fail(`Unknown tool "${name}".`);
  }
}

/** Runs one tool call and returns the JSON string handed back to the model. */
export function runTool(name: string, rawArguments: string | Record<string, unknown>): string {
  try {
    return JSON.stringify(execute(name, parseArgs(rawArguments)));
  } catch (error) {
    return JSON.stringify(fail(error instanceof Error ? error.message : "Tool failed."));
  }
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
    "Delete clips by id. The gap is closed (ripple delete). The user can undo this.",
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
  tool(
    "generate_music",
    "Start generating music, a beat or a sound effect with the user's configured AI Music endpoint. It runs in the background; the result is added to the timeline by itself, at the playhead or, with continue_clip_id, right behind that clip. Only call this when the user asked for new music or a continuation, and never repeat it on your own. Progress and errors appear under generation_jobs in the project state.",
    {
      prompt: { type: "string", description: "What the music should sound like." },
      mode: { type: "string", enum: ["song", "beat", "sfx"], description: 'Defaults to "beat".' },
      style: { type: "string", description: "Genre or style (optional)." },
      lyrics: { type: "string", description: 'Lyrics, only for mode "song" (optional).' },
      duration_seconds: { type: "number", description: "Length of the new audio (optional)." },
      continue_clip_id: {
        type: "string",
        description:
          "Id of an audio clip to continue (optional). Its last ~10 s are used as context and the new audio is placed right behind it.",
      },
    },
    ["prompt"],
  ),
  tool(
    "generate_video",
    "Start generating a short video clip from a text prompt with the user's configured AI Video provider. It runs in the background; the clip is added at the playhead when it is done. Some providers bill per second, so only call this when the user asked for a video, never repeat it on your own, and mention the provider in your reply. Progress and errors appear under generation_jobs in the project state.",
    {
      prompt: { type: "string", description: "What the video should show." },
      duration_seconds: { type: "number", description: "Length in seconds (optional)." },
      aspect_ratio: { type: "string", description: 'For example "16:9" or "9:16" (optional).' },
    },
    ["prompt"],
  ),
  tool("undo", "Undo the last edit."),
  tool("redo", "Redo the last undone edit."),
  tool("rename_project", "Rename the project.", { name: { type: "string" } }, ["name"]),
];

/** Short human label for a tool call, shown as a chip in the chat. */
export function toolLabel(name: string): string {
  return name.replace(/_/g, " ");
}
