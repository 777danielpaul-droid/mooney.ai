"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { Frame, Id } from "@mooney/types";
import { DEFAULT_SNAP_THRESHOLD_PX, snapClipDrag, snapFrame } from "@mooney/timeline-engine";
import { ExportCancelledError } from "@mooney/export-engine";
import {
  hitTestCaptionBlock,
  hitTestClip,
  hitTestClipButton,
  layoutCaptionTracks,
  layoutTracks,
  RULER_HEIGHT,
  totalTracksHeight,
  trackAtY,
  visibleCaptionBlocks,
  visibleClips,
  xToFrame,
  type CaptionBlockRect,
  type ClipControls,
  type ClipRect,
  type TimelineViewport,
} from "./geometry";
import { readTheme, renderTimeline, visualizerBandCount, type TimelineTheme } from "./renderer";
import { readBands } from "@/features/playback/audioMeter";
import {
  hitTestKeyframe,
  moveKeyframesAtFrame,
  removeKeyframesAtFrame,
  unionKeyframeFrames,
} from "./keyframeOverlay";
import { useElementSize } from "@/hooks/useElementSize";
import { exportProjectToBlob } from "@/features/export/exportProject";
import { projectForClipsExport } from "@/features/export/projectForClipsExport";
import { triggerDownload } from "@/features/export/downloadBlob";
import { useMediaImportContext } from "@/features/media/MediaImportProvider";
import { selectClipsArray, selectOrderedTracks, useEditorStore } from "@/state/editorStore";

/**
 * The canvas timeline.
 *
 * Canvas rather than DOM from the start: a DOM timeline degrades badly past
 * roughly 200 clips, and retrofitting canvas later means rewriting every
 * interaction. The cost is that accessibility must be built explicitly —
 * handled here with a focusable surface and keyboard commands, with a DOM track
 * header column alongside for per-track controls.
 */

type DragMode =
  | { kind: "none" }
  | { kind: "seek" }
  | {
      kind: "move-clip";
      clipId: Id;
      /** Frame offset between the pointer and the clip's start, held constant. */
      grabOffsetFrames: number;
    }
  | {
      kind: "move-keyframe";
      clipId: Id;
      /** The keyframe row's current frame; updated as the drag progresses. */
      currentFrame: Frame;
    }
  | {
      kind: "move-caption";
      trackId: Id;
      blockId: Id;
      /** Frame offset between the pointer and the block's start, held constant. */
      grabOffsetFrames: number;
      /** Block length at grab time, so both edges can be snap-tested during the move. */
      durationFrames: number;
    }
  | {
      kind: "trim-caption";
      trackId: Id;
      blockId: Id;
      edge: "start" | "end";
    };

export function TimelineCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const themeRef = useRef<TimelineTheme | null>(null);
  const clipRectsRef = useRef<ClipRect[]>([]);
  const clipControlsRef = useRef<ReadonlyMap<Id, ClipControls>>(new Map());
  const captionRectsRef = useRef<CaptionBlockRect[]>([]);
  const dragRef = useRef<DragMode>({ kind: "none" });

  const [snapGuideFrame, setSnapGuideFrame] = useState<Frame | null>(null);
  const [exportingClipId, setExportingClipId] = useState<Id | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const { store } = useMediaImportContext();

  // Shared with the preview: measuring via ResizeObserver alone is not reliable
  // enough for first paint (see the hook for why).
  const size = useElementSize(containerRef);

  const project = useEditorStore((state) => state.project);
  const playhead = useEditorStore((state) => state.playhead);
  const pixelsPerFrame = useEditorStore((state) => state.pixelsPerFrame);
  const scrollFrame = useEditorStore((state) => state.scrollFrame);
  const selectedClipIds = useEditorStore((state) => state.selectedClipIds);
  const snapEnabled = useEditorStore((state) => state.snapEnabled);
  const inPoint = useEditorStore((state) => state.inPoint);
  const outPoint = useEditorStore((state) => state.outPoint);

  const setPlayhead = useEditorStore((state) => state.setPlayhead);
  const selectClips = useEditorStore((state) => state.selectClips);
  const clearSelection = useEditorStore((state) => state.clearSelection);
  const moveClipTo = useEditorStore((state) => state.moveClipTo);
  const updateClip = useEditorStore((state) => state.updateClip);
  const moveCaptionBlock = useEditorStore((state) => state.moveCaptionBlock);
  const trimCaptionBlock = useEditorStore((state) => state.trimCaptionBlock);
  const endGesture = useEditorStore((state) => state.endGesture);
  const toggleMuteClips = useEditorStore((state) => state.toggleMuteClips);
  const detachAudioFromSelected = useEditorStore((state) => state.detachAudioFromSelected);

  const captionTracks = useEditorStore(
    useShallow((state) => Object.values(state.project.entities.captionTracks)),
  );

  // `useShallow` is load-bearing, not an optimization: these selectors build a
  // new array on every call, and zustand v5 compares snapshots by reference.
  // Without it React sees a changed snapshot every render and loops forever.
  const tracks = useEditorStore(useShallow(selectOrderedTracks));
  const clips = useEditorStore(useShallow(selectClipsArray));
  const markers = useMemo(
    () => Object.values(project.entities.markers),
    [project.entities.markers],
  );
  const fps = project.settings.frameRate;

  // --- Drawing ------------------------------------------------------------

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || size.width === 0) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    themeRef.current ??= readTheme(container);

    // Back the canvas at device resolution and scale the context, or every
    // line and label renders soft on a HiDPI display.
    const dpr = window.devicePixelRatio || 1;
    const targetWidth = Math.round(size.width * dpr);
    const targetHeight = Math.round(size.height * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const viewport: TimelineViewport = {
      scrollFrame,
      pixelsPerFrame,
      width: size.width,
      height: size.height,
    };

    const layouts = layoutTracks(tracks);
    const rects = visibleClips(clips, layouts, viewport);
    clipRectsRef.current = rects;

    // Which clips get mute / detach-audio buttons. Every video and audio clip
    // gets a mute button: muting is harmless, and the audio probe is not reliable
    // in every browser, so it must not decide whether the button exists. Only
    // "detach" depends on the footage really having sound.
    const clipControls = new Map<Id, ClipControls>();
    for (const { clip } of rects) {
      const { content } = clip;
      const controls: ClipControls = {
        canExport: true,
        canMute: false,
        muted: false,
        canDetach: false,
      };
      if (content.kind === "audio") {
        controls.canMute = true;
        controls.muted = content.muted;
      } else if (content.kind === "video") {
        const hasAudio = project.entities.media[content.mediaId]?.metadata.hasAudio ?? false;
        controls.canMute = true;
        controls.muted = content.muted;
        // detachAudio refuses muted clips, so the button only offers what works.
        controls.canDetach = hasAudio && !content.muted;
      }
      clipControls.set(clip.id, controls);
    }
    clipControlsRef.current = clipControls;

    const captionLanes = layoutCaptionTracks(captionTracks, totalTracksHeight(tracks));
    const captionBlockRects = visibleCaptionBlocks(captionLanes, viewport);
    captionRectsRef.current = captionBlockRects;

    // Keyframe diamonds are drawn only for a single selected animated clip;
    // showing them for every clip at once would bury the timeline in noise.
    let keyframes: { clipId: string; frames: readonly number[] } | null = null;
    if (selectedClipIds.length === 1) {
      const selected = clips.find((clip) => clip.id === selectedClipIds[0]);
      if (selected) {
        const frames = unionKeyframeFrames(selected);
        if (frames.length > 0) keyframes = { clipId: selected.id, frames };
      }
    }

    renderTimeline({
      ctx,
      viewport,
      layouts,
      clipRects: rects,
      captionLanes,
      captionBlockRects,
      markers,
      playhead,
      inPoint,
      outPoint,
      selectedClipIds,
      clipControls,
      snapGuideFrame,
      keyframes,
      fps,
      // Only sampled while playing: a suspended context reports silence, and
      // reading it between plays would just waste a frame's worth of work.
      levels: useEditorStore.getState().isPlaying
        ? readBands(visualizerBandCount(size.width))
        : null,
      theme: themeRef.current,
    });
  }, [
    size,
    scrollFrame,
    pixelsPerFrame,
    tracks,
    clips,
    project.entities.media,
    captionTracks,
    markers,
    playhead,
    inPoint,
    outPoint,
    selectedClipIds,
    snapGuideFrame,
    fps,
  ]);

  useEffect(() => {
    // Drawing is scheduled rather than run inline so that several store updates
    // in one tick coalesce into a single paint.
    const handle = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(handle);
  }, [draw]);

  // While playing, the visualizer must move every display frame, not only when
  // the playhead crosses a video frame boundary (which is at most 24-60 Hz and
  // often slower than the screen refresh). A dedicated loop repaints at display
  // rate; `drawRef` lets it always call the latest `draw` without restarting.
  const isPlaying = useEditorStore((state) => state.isPlaying);
  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  useEffect(() => {
    if (!isPlaying) return;
    let handle = 0;
    const loop = () => {
      drawRef.current();
      handle = requestAnimationFrame(loop);
    };
    handle = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(handle);
  }, [isPlaying]);

  // --- Follow the playhead -------------------------------------------------

  // Keeps the playhead on screen. Without this, playback walks the playhead off
  // the right edge and the user can no longer see where they are cutting.
  //
  // Depends on `playhead` only; scroll and zoom are read from the store inside
  // the effect. Reacting to `scrollFrame` as well would snap the view straight
  // back whenever the user scrolled away on purpose. Skipped while a pointer
  // gesture is in progress, so scrubbing past the edge does not fight the drag.
  useEffect(() => {
    if (size.width === 0 || dragRef.current.kind !== "none") return;

    const {
      scrollFrame: scroll,
      pixelsPerFrame: scale,
      setScrollFrame,
    } = useEditorStore.getState();
    const visibleFrames = size.width / scale;
    const lead = visibleFrames * 0.1;

    // Page-flip rather than continuous scroll: the view jumps once per screen,
    // which stays readable while cutting and avoids redrawing every frame.
    if (playhead > scroll + visibleFrames - lead || playhead < scroll) {
      setScrollFrame(playhead - lead);
    }
  }, [playhead, size.width]);

  // --- Pointer interaction -------------------------------------------------

  const localPoint = useCallback((event: React.PointerEvent | React.MouseEvent | PointerEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }, []);

  const viewportNow = useCallback(
    (): TimelineViewport => ({
      scrollFrame,
      pixelsPerFrame,
      width: size.width,
      height: size.height,
    }),
    [scrollFrame, pixelsPerFrame, size],
  );

  const exportClip = useCallback(
    async (clipId: Id) => {
      if (exportingClipId) return;
      const state = useEditorStore.getState();
      const clip = state.project.entities.clips[clipId];
      if (!clip) return;
      const project = projectForClipsExport(state.project, [clipId], clip.name);
      if (!project) return;

      setExportingClipId(clipId);
      setExportError(null);
      try {
        const { blob, filename } = await exportProjectToBlob(project, store(), {
          settings: project.exportSettings,
        });
        triggerDownload(blob, filename);
      } catch (error) {
        if (!(error instanceof ExportCancelledError)) {
          setExportError(error instanceof Error ? error.message : "Clip export failed.");
        }
      } finally {
        setExportingClipId(null);
      }
    },
    [exportingClipId, store],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      canvas.focus();
      canvas.setPointerCapture(event.pointerId);

      const { x, y } = localPoint(event);
      const viewport = viewportNow();
      const frame = Math.round(xToFrame(x, viewport));

      // Clicking the ruler always seeks, never selects — the ruler is the
      // scrub surface and users expect it to be unambiguous.
      if (y <= RULER_HEIGHT) {
        dragRef.current = { kind: "seek" };
        setPlayhead(frame);
        return;
      }

      // Caption blocks live in their own lanes below the clip tracks. Grab the
      // body to move it (sync to audio), or an end handle to trim its window.
      const captionHit = hitTestCaptionBlock(x, y, captionRectsRef.current);
      if (captionHit) {
        clearSelection();
        const { rect, zone } = captionHit;
        if (zone === "trim-start" || zone === "trim-end") {
          dragRef.current = {
            kind: "trim-caption",
            trackId: rect.trackId,
            blockId: rect.block.id,
            edge: zone === "trim-start" ? "start" : "end",
          };
        } else {
          dragRef.current = {
            kind: "move-caption",
            trackId: rect.trackId,
            blockId: rect.block.id,
            grabOffsetFrames: frame - rect.block.startFrame,
            durationFrames: rect.block.endFrame - rect.block.startFrame,
          };
        }
        return;
      }

      // The mute / detach-audio buttons sit on top of the clip body, so they are
      // tested first. A press acts immediately and never starts a move or trim.
      const buttonHit = hitTestClipButton(x, y, clipRectsRef.current, clipControlsRef.current);
      if (buttonHit) {
        if (buttonHit.kind === "mute") {
          toggleMuteClips([buttonHit.clipId]);
        } else if (buttonHit.kind === "export") {
          void exportClip(buttonHit.clipId);
        } else {
          // Detach works on the selection, so make this clip the selection first;
          // afterwards the new audio clip is selected, ready to be replaced.
          selectClips([buttonHit.clipId]);
          detachAudioFromSelected();
        }
        return;
      }

      const hit = hitTestClip(x, y, clipRectsRef.current);
      if (!hit) {
        clearSelection();
        dragRef.current = { kind: "seek" };
        setPlayhead(frame);
        return;
      }

      const clip = project.entities.clips[hit.clipId];
      if (!clip) return;

      // Keyframe diamonds take priority over the clip body, but only on the
      // already-selected clip whose diamonds are actually drawn. Grabbing a
      // keyframe must not also start a clip move.
      if (!clip.locked && selectedClipIds.length === 1 && selectedClipIds[0] === hit.clipId) {
        const rect = clipRectsRef.current.find((candidate) => candidate.clip.id === hit.clipId);
        const keyframeFrame = rect ? hitTestKeyframe(x, y, clip, rect, viewport) : null;
        if (keyframeFrame !== null) {
          dragRef.current = {
            kind: "move-keyframe",
            clipId: hit.clipId,
            currentFrame: keyframeFrame,
          };
          return;
        }
      }

      const additive = event.shiftKey || event.metaKey || event.ctrlKey;
      if (additive) {
        selectClips(
          selectedClipIds.includes(hit.clipId)
            ? selectedClipIds.filter((id) => id !== hit.clipId)
            : [...selectedClipIds, hit.clipId],
        );
      } else if (!selectedClipIds.includes(hit.clipId)) {
        selectClips([hit.clipId]);
      }

      if (clip.locked) return;

      dragRef.current = {
        kind: "move-clip",
        clipId: hit.clipId,
        grabOffsetFrames: frame - clip.startFrame,
      };
    },
    [
      localPoint,
      viewportNow,
      setPlayhead,
      clearSelection,
      project.entities.clips,
      selectClips,
      selectedClipIds,
      toggleMuteClips,
      detachAudioFromSelected,
      exportClip,
    ],
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      if (drag.kind === "none") {
        // Hovering: show a pointer and a tooltip over the in-clip buttons.
        const canvas = canvasRef.current;
        if (!canvas) return;
        const { x, y } = localPoint(event);
        const over = hitTestClipButton(x, y, clipRectsRef.current, clipControlsRef.current);
        canvas.style.cursor = over ? "pointer" : "";
        if (!over) {
          canvas.title = "";
        } else if (over.kind === "detach") {
          canvas.title = "Detach audio to its own track (E)";
        } else if (over.kind === "export") {
          canvas.title = exportingClipId ? "Exporting this clip…" : "Download this clip as video";
        } else {
          canvas.title = clipControlsRef.current.get(over.clipId)?.muted
            ? "Unmute clip (M)"
            : "Mute clip (M)";
        }
        return;
      }

      const { x, y } = localPoint(event);
      const viewport = viewportNow();
      const frame = Math.round(xToFrame(x, viewport));

      if (drag.kind === "seek") {
        setPlayhead(frame);
        return;
      }

      if (drag.kind === "move-keyframe") {
        const target = Math.max(0, frame);
        if (target === drag.currentFrame) return;

        const from = drag.currentFrame;
        updateClip(
          drag.clipId,
          (clip) => moveKeyframesAtFrame(clip, from, target),
          "Move keyframe",
          `keyframe:${drag.clipId}`,
        );
        // Advance the tracked position so the next move is relative to where the
        // keyframe now sits, not where the gesture began.
        dragRef.current = { ...drag, currentFrame: target };
        return;
      }

      if (drag.kind === "move-caption") {
        const proposedStart = frame - drag.grabOffsetFrames;
        let nextStart = Math.max(0, proposedStart);
        let guide: Frame | null = null;
        if (snapEnabled) {
          // Snap both edges to clip edges / playhead / markers, so a caption
          // lands exactly on the audio it belongs to.
          const result = snapClipDrag(proposedStart, drag.durationFrames, {
            clips,
            markers,
            playhead,
            excludeClipIds: new Set(),
            pixelsPerFrame,
            thresholdPx: DEFAULT_SNAP_THRESHOLD_PX,
          });
          nextStart = Math.max(0, result.frame);
          guide = result.target ? result.target.frame : null;
        }
        setSnapGuideFrame(guide);
        moveCaptionBlock(drag.trackId, drag.blockId, nextStart);
        return;
      }

      if (drag.kind === "trim-caption") {
        let target = Math.max(0, frame);
        let guide: Frame | null = null;
        if (snapEnabled) {
          const result = snapFrame(frame, {
            clips,
            markers,
            playhead,
            excludeClipIds: new Set(),
            pixelsPerFrame,
            thresholdPx: DEFAULT_SNAP_THRESHOLD_PX,
          });
          target = Math.max(0, result.frame);
          guide = result.target ? result.target.frame : null;
        }
        setSnapGuideFrame(guide);
        trimCaptionBlock(drag.trackId, drag.blockId, drag.edge, target);
        return;
      }

      const clip = project.entities.clips[drag.clipId];
      if (!clip) return;

      const proposedStart = frame - drag.grabOffsetFrames;

      let nextStart = Math.max(0, proposedStart);
      let guide: Frame | null = null;

      if (snapEnabled) {
        const result = snapClipDrag(proposedStart, clip.durationFrames, {
          clips,
          markers,
          playhead,
          excludeClipIds: new Set([drag.clipId]),
          pixelsPerFrame,
          thresholdPx: DEFAULT_SNAP_THRESHOLD_PX,
        });
        nextStart = Math.max(0, result.frame);
        guide = result.target ? result.target.frame : null;
      }

      setSnapGuideFrame(guide);

      const layouts = layoutTracks(tracks);
      const targetTrack = trackAtY(y, layouts);
      // Only allow cross-track moves between compatible kinds; dropping video
      // onto an audio lane would produce a clip that can never render.
      const canRetarget =
        targetTrack !== null &&
        !targetTrack.locked &&
        isCompatible(clip.content.kind, targetTrack.kind);

      moveClipTo(drag.clipId, nextStart, canRetarget ? targetTrack.id : undefined);
    },
    [
      localPoint,
      viewportNow,
      setPlayhead,
      project.entities.clips,
      snapEnabled,
      clips,
      markers,
      playhead,
      pixelsPerFrame,
      tracks,
      moveClipTo,
      updateClip,
      moveCaptionBlock,
      trimCaptionBlock,
      exportingClipId,
    ],
  );

  /** Double-click a keyframe diamond to delete it (and any sharing its frame). */
  const handleDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLCanvasElement>) => {
      if (selectedClipIds.length !== 1) return;
      const clipId = selectedClipIds[0]!;
      const clip = project.entities.clips[clipId];
      if (!clip || clip.locked) return;

      const { x, y } = localPoint(event);
      const rect = clipRectsRef.current.find((candidate) => candidate.clip.id === clipId);
      if (!rect) return;

      const frame = hitTestKeyframe(x, y, clip, rect, viewportNow());
      if (frame === null) return;

      updateClip(clipId, (c) => removeKeyframesAtFrame(c, frame), "Delete keyframe");
    },
    [selectedClipIds, project.entities.clips, localPoint, viewportNow, updateClip],
  );

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      // Closes the undo entry for this drag, so the whole gesture is one step
      // and the next drag starts a new one.
      if (
        dragRef.current.kind === "move-clip" ||
        dragRef.current.kind === "move-keyframe" ||
        dragRef.current.kind === "move-caption" ||
        dragRef.current.kind === "trim-caption"
      ) {
        endGesture();
      }

      dragRef.current = { kind: "none" };
      setSnapGuideFrame(null);
      canvasRef.current?.releasePointerCapture(event.pointerId);
    },
    [endGesture],
  );

  // --- Wheel: scroll and zoom ---------------------------------------------

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (event: WheelEvent) => {
      // Registered manually because React's synthetic wheel listener is
      // passive, and a passive listener cannot preventDefault — the page would
      // scroll behind the timeline.
      event.preventDefault();

      if (event.ctrlKey || event.metaKey) {
        // Pinch-zoom and ctrl+wheel both arrive here; zoom around the cursor so
        // the frame under the pointer stays put.
        const rect = canvas.getBoundingClientRect();
        const pointerX = event.clientX - rect.left;
        const state = useEditorStore.getState();
        const frameAtPointer = state.scrollFrame + pointerX / state.pixelsPerFrame;

        const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
        state.zoomBy(factor);

        const next = useEditorStore.getState();
        next.setScrollFrame(frameAtPointer - pointerX / next.pixelsPerFrame);
        return;
      }

      // The timeline only scrolls horizontally, so a plain mouse wheel (which
      // reports deltaY only) must scroll it sideways too — otherwise there is
      // no way to reach later parts of the project without a trackpad. The
      // dominant axis wins, so a trackpad swipe still behaves naturally.
      const state = useEditorStore.getState();
      const delta = Math.abs(event.deltaX) >= Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      state.setScrollFrame(state.scrollFrame + delta / state.pixelsPerFrame);
    };

    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, []);

  const contentHeight = totalTracksHeight(tracks);

  return (
    <div
      ref={containerRef}
      className="bg-surface-base relative h-full w-full overflow-hidden"
      style={{ minHeight: contentHeight }}
    >
      <canvas
        ref={canvasRef}
        tabIndex={0}
        role="application"
        aria-label="Timeline"
        className="block h-full w-full cursor-default focus-visible:outline-none"
        style={{ width: size.width, height: size.height }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
      />
      {exportError && (
        <div
          role="alert"
          className="border-danger/40 bg-danger/10 text-danger text-2xs absolute bottom-2 left-2 rounded-sm border px-2 py-1"
        >
          {exportError}
          <button className="ml-2 underline" onClick={() => setExportError(null)}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}

/** Which clip kinds a track kind will accept. */
function isCompatible(clipKind: string, trackKind: string): boolean {
  if (trackKind === "audio") return clipKind === "audio";
  if (clipKind === "audio") return false;
  return trackKind === "video" || trackKind === "overlay";
}
