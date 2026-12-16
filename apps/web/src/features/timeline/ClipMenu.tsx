"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Copy, Download, Trash2, Unlink, Volume2, VolumeX, X } from "lucide-react";
import type { Clip } from "@mooney/types";
import { staticValue } from "@mooney/types";
import { evaluate } from "@mooney/animation-engine";
import { cn } from "@mooney/ui";
import { useEditorStore } from "@/state/editorStore";

/**
 * The clip's action menu, opened from the burger chip on the timeline.
 *
 * Everything that edits the clip goes through `updateClip`, so volume, mute and
 * fades undo and autosave like any other edit. The menu lives in a portal so the
 * canvas's overflow cannot clip it.
 */
interface ClipMenuProps {
  clipId: string;
  x: number;
  y: number;
  onExport: (clipId: string) => void;
  onClose: () => void;
}

export function ClipMenu({ clipId, x, y, onExport, onClose }: ClipMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const clip = useEditorStore((state) => state.project.entities.clips[clipId]);
  const playhead = useEditorStore((state) => state.playhead);
  const fps = useEditorStore((state) => state.project.settings.frameRate);
  const hasAudioStream = useEditorStore((state) => {
    const content = state.project.entities.clips[clipId]?.content;
    return content && "mediaId" in content
      ? (state.project.entities.media[content.mediaId]?.metadata.hasAudio ?? false)
      : false;
  });
  const updateClip = useEditorStore((state) => state.updateClip);
  const endGesture = useEditorStore((state) => state.endGesture);
  const selectClips = useEditorStore((state) => state.selectClips);
  const duplicateSelected = useEditorStore((state) => state.duplicateSelected);
  const deleteSelected = useEditorStore((state) => state.deleteSelected);
  const detachAudioFromSelected = useEditorStore((state) => state.detachAudioFromSelected);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  if (!clip) return null;

  const content = clip.content;
  const carriesAudio = content.kind === "audio" || content.kind === "video";
  const muted = carriesAudio && content.muted;
  const volume = carriesAudio ? Number(evaluate(content.volume, playhead)) : 1;

  const patch = (
    mutate: (content: Clip["content"]) => Clip["content"],
    label: string,
    mergeKey?: string,
  ) =>
    updateClip(
      clipId,
      (current) => ({ ...current, content: mutate(current.content) }),
      label,
      mergeKey,
    );

  const setVolume = (value: number) =>
    patch(
      (content) =>
        content.kind === "audio" || content.kind === "video"
          ? { ...content, volume: staticValue(value) }
          : content,
      `Set ${clip.name} volume`,
      `clip-volume:${clipId}`,
    );

  const setFade = (edge: "fadeInFrames" | "fadeOutFrames", frames: number) =>
    patch(
      (content) =>
        content.kind === "audio" ? { ...content, [edge]: Math.round(frames) } : content,
      `Set ${edge === "fadeInFrames" ? "fade in" : "fade out"}`,
      `fade:${clipId}:${edge}`,
    );

  const act = (action: () => void) => {
    selectClips([clipId]);
    action();
    onClose();
  };

  const left = Math.max(8, Math.min(x, window.innerWidth - 248));
  const top = Math.max(8, Math.min(y, window.innerHeight - 340));

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={`${clip.name} actions`}
      className="border-border-default bg-surface-panel fixed z-50 flex w-60 flex-col gap-1 rounded-md border p-2 shadow-xl"
      style={{ left, top }}
    >
      <div className="mb-1 flex items-center gap-2 border-b pb-1.5">
        <p className="text-text-primary min-w-0 flex-1 truncate text-xs font-medium">{clip.name}</p>
        <button
          aria-label="Close clip menu"
          onClick={onClose}
          className="text-text-tertiary hover:text-text-primary"
        >
          <X size={13} />
        </button>
      </div>

      {carriesAudio && (
        <>
          <Slider
            label="Volume"
            value={volume}
            max={1}
            step={0.01}
            display={`${Math.round(volume * 100)}%`}
            onChange={setVolume}
            onCommit={endGesture}
          />
          <MenuButton
            label={muted ? "Unmute clip" : "Mute clip"}
            icon={muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            active={muted}
            onClick={() =>
              patch(
                (content) =>
                  content.kind === "audio" || content.kind === "video"
                    ? { ...content, muted: !muted }
                    : content,
                muted ? "Unmute clip" : "Mute clip",
              )
            }
          />
        </>
      )}

      {clip.content.kind === "audio" && (
        <>
          <p className="text-2xs text-text-tertiary mt-1 uppercase">Fades</p>
          <Slider
            label="Fade in"
            value={clip.content.fadeInFrames}
            max={clip.durationFrames}
            step={1}
            display={`${(clip.content.fadeInFrames / fps).toFixed(1)}s`}
            onChange={(value) => setFade("fadeInFrames", value)}
            onCommit={endGesture}
          />
          <Slider
            label="Fade out"
            value={clip.content.fadeOutFrames}
            max={clip.durationFrames}
            step={1}
            display={`${(clip.content.fadeOutFrames / fps).toFixed(1)}s`}
            onChange={(value) => setFade("fadeOutFrames", value)}
            onCommit={endGesture}
          />
        </>
      )}

      <div className="border-border-subtle mt-1 flex flex-col gap-0.5 border-t pt-1">
        {clip.content.kind === "video" && hasAudioStream && !muted && (
          <MenuButton
            label="Detach audio"
            icon={<Unlink size={13} />}
            onClick={() => act(detachAudioFromSelected)}
          />
        )}
        <MenuButton
          label="Export clip"
          icon={<Download size={13} />}
          onClick={() => act(() => onExport(clipId))}
        />
        <MenuButton
          label="Duplicate"
          icon={<Copy size={13} />}
          onClick={() => act(duplicateSelected)}
        />
        <MenuButton
          label="Delete"
          icon={<Trash2 size={13} />}
          danger
          onClick={() => act(deleteSelected)}
        />
      </div>
    </div>,
    document.body,
  );
}

function Slider({
  label,
  value,
  max,
  step,
  display,
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
  onCommit: () => void;
}) {
  return (
    <label className="flex items-center gap-1.5 py-0.5">
      <span className="text-2xs text-text-secondary w-12 shrink-0">{label}</span>
      <input
        type="range"
        aria-label={label}
        min={0}
        max={Math.max(max, step)}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={onCommit}
        onBlur={onCommit}
        className="accent-accent min-w-0 flex-1"
      />
      <span className="text-2xs text-text-tertiary tabular w-9 text-right">{display}</span>
    </label>
  );
}

function MenuButton({
  label,
  icon,
  active,
  danger,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  active?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      role="menuitem"
      onClick={onClick}
      className={cn(
        "flex w-full items-center gap-2 rounded-xs px-1.5 py-1 text-left text-xs transition-colors",
        "hover:bg-surface-raised focus-visible:ring-accent focus-visible:ring-2 focus-visible:outline-none",
        danger ? "text-danger hover:text-danger" : active ? "text-accent" : "text-text-secondary",
      )}
    >
      {icon}
      {label}
    </button>
  );
}
