"use client";

import { useState } from "react";
import { Mic, MicOff, RotateCcw, SlidersHorizontal, Sparkles } from "lucide-react";

import type { Clip } from "@mooney/types";
import { fitScale, importFiles } from "@mooney/media-engine";
import { hasClipStyleEdits, resetClipToDefault } from "@mooney/utils";
import { Button, EmptyState, cn } from "@mooney/ui";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/state/editorStore";
import { useMediaImportContext } from "@/features/media/MediaImportProvider";
import {
  isStemSeparationAvailable,
  separateStems,
  type StemProgress,
} from "@/features/stems/stemsProvider";
import { groupedProperties } from "./propertySchema";
import { PropertyRow } from "./PropertyRow";
import { useClipProperties } from "./useClipProperties";
import { TransitionControl } from "./TransitionControl";
import { PresetPicker } from "@/features/animation/PresetPicker";

/**
 * The properties inspector for the selected clip.
 *
 * Subscribes to the clip by id and re-reads it from the document each render, so
 * an undo or a playhead move is reflected immediately. The panel is intentionally
 * a thin renderer over the property schema — it has no per-property knowledge,
 * so new animatable properties appear here for free.
 */
export function PropertiesPanel() {
  const selectedIds = useEditorStore(useShallow((state) => state.selectedClipIds));
  const clip = useEditorStore((state) =>
    selectedIds.length === 1 ? state.project.entities.clips[selectedIds[0]!] : undefined,
  );
  // Depended on so value fields refresh as the playhead crosses keyframes.
  const playhead = useEditorStore((state) => state.playhead);
  const updateClip = useEditorStore((state) => state.updateClip);
  const addMediaAssets = useEditorStore((state) => state.addMediaAssets);
  const upsertMediaAsset = useEditorStore((state) => state.upsertMediaAsset);
  const addStemClip = useEditorStore((state) => state.addStemClip);
  const { store: mediaStore } = useMediaImportContext();
  const [stemProgress, setStemProgress] = useState<StemProgress | null>(null);
  const [stemStrength, setStemStrength] = useState(1);
  const [stemError, setStemError] = useState<string | null>(null);
  const api = useClipProperties();

  // Imported media carries a baked-in fit scale. Recompute it from the asset so
  // "default" means "as it looked when imported", not "one pixel wide".
  const resetContext = useEditorStore(
    useShallow((state) => ({
      dimensions:
        clip && "mediaId" in clip.content
          ? state.project.entities.media[clip.content.mediaId]?.metadata.dimensions
          : undefined,
      hasAudio:
        clip?.content.kind === "audio"
          ? true
          : clip && "mediaId" in clip.content
            ? (state.project.entities.media[clip.content.mediaId]?.metadata.hasAudio ?? false)
            : false,
      resolution: state.project.settings.resolution,
    })),
  );
  const fit = resetContext.dimensions
    ? fitScale(resetContext.dimensions, resetContext.resolution)
    : undefined;
  const resetOptions = fit === undefined ? {} : { scale: { x: fit, y: fit } };

  if (selectedIds.length === 0) {
    return (
      <Empty message="Click a clip on the timeline to edit its position, scale, rotation, and opacity." />
    );
  }

  if (selectedIds.length > 1) {
    return <Empty message={`${selectedIds.length} clips selected. Select one to edit it.`} />;
  }

  if (!clip) return <Empty message="Clip not found." />;

  const splitStems = async () => {
    if (!("mediaId" in clip.content)) return;
    const asset = useEditorStore.getState().project.entities.media[clip.content.mediaId];
    if (!asset || asset.source.type !== "indexeddb") {
      setStemError("The original media is no longer available.");
      return;
    }
    const sourceBlob = await mediaStore().get(asset.source.key);
    if (!sourceBlob) {
      setStemError("The original media could not be read.");
      return;
    }

    setStemError(null);
    setStemProgress({ phase: "model", fraction: 0 });
    try {
      const separated = await separateStems(sourceBlob, stemStrength, setStemProgress);
      const baseName = clip.name.replace(/\.[^.]+$/, "");
      const imported = await importFiles(
        [
          new File([separated.instrumental], `${baseName}-instrumental.wav`, {
            type: "audio/wav",
          }),
          new File([separated.vocals], `${baseName}-vocals.wav`, { type: "audio/wav" }),
        ],
        { store: mediaStore(), onAssetUpdated: upsertMediaAsset },
      );
      const instrumental = imported.assets[0];
      if (!instrumental) {
        throw new Error(
          imported.errors[0]?.message ?? "The separated audio could not be imported.",
        );
      }
      addMediaAssets(imported.assets);
      addStemClip(instrumental.id, clip.id);
    } catch (error) {
      setStemError(error instanceof Error ? error.message : String(error));
    } finally {
      setStemProgress(null);
    }
  };

  return (
    <div key={clip.id} className="flex flex-col gap-3 p-3">
      <ClipHeader
        clip={clip}
        playheadFrame={playhead}
        canReset={hasClipStyleEdits(clip, resetOptions)}
        onReset={() =>
          updateClip(clip.id, (c) => resetClipToDefault(c, resetOptions), "Reset clip to default")
        }
      />

      {resetContext.hasAudio && (
        <section className="border-border-subtle flex flex-col gap-1 rounded-xs border p-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-text-secondary text-xs">Remove vocals</span>
            <button
              aria-label="Remove vocals"
              aria-pressed={clip.removeVocals === true}
              onClick={() =>
                updateClip(
                  clip.id,
                  (c) => ({ ...c, removeVocals: c.removeVocals !== true }),
                  clip.removeVocals ? "Restore vocals" : "Remove vocals",
                )
              }
              className={cn(
                "border-border-default text-2xs flex h-6 items-center gap-1 rounded-xs border px-2 transition-colors",
                "focus-visible:ring-accent focus-visible:ring-2 focus-visible:outline-none",
                clip.removeVocals
                  ? "border-accent bg-accent-muted text-accent"
                  : "text-text-tertiary hover:text-text-primary",
              )}
            >
              {clip.removeVocals ? <MicOff size={12} /> : <Mic size={12} />}
              {clip.removeVocals ? "On" : "Off"}
            </button>
          </div>
          <p className="text-2xs text-text-tertiary">
            Subtracts the stereo channels to cancel centred vocals. Best on stereo mixes with a
            centred singer.
          </p>

          <div className="flex items-center gap-1.5 py-0.5">
            <span className="text-2xs text-text-secondary w-20 shrink-0">Strength</span>
            <input
              type="range"
              aria-label="Stem separation strength"
              min={0}
              max={1}
              step={0.05}
              value={stemStrength}
              onChange={(event) => setStemStrength(Number(event.target.value))}
              disabled={stemProgress !== null}
              className="accent-accent min-w-0 flex-1"
            />
            <span className="text-2xs text-text-tertiary tabular w-8 text-right">
              {Math.round(stemStrength * 100)}%
            </span>
          </div>

          <div className="border-border-subtle mt-1 flex items-center justify-between gap-2 border-t pt-1.5">
            <span className="text-text-secondary text-xs">AI stems</span>
            <Button
              size="sm"
              variant="ghost"
              icon={<Sparkles size={12} />}
              onClick={() => void splitStems()}
              disabled={stemProgress !== null || !isStemSeparationAvailable()}
              title="Separate vocals and instruments locally with Demucs. The instrumental is placed over the original clip."
            >
              {stemProgress ? "Working…" : "Separate"}
            </Button>
          </div>
          {stemProgress && (
            <p className="text-accent text-2xs">
              {stemProgress.phase === "model"
                ? `Downloading model ${Math.round(stemProgress.fraction * 100)}%`
                : `Separating ${Math.round(stemProgress.fraction * 100)}%`}
            </p>
          )}
          {stemError && <p className="text-danger text-2xs">{stemError}</p>}
          <p className="text-2xs text-text-tertiary">
            100% = pure instrumental. Lower blends in some original to soften artefacts. Runs on
            your device; first use downloads about 166 MB and is cached afterwards.
          </p>
        </section>
      )}

      <PresetPicker clip={clip} />

      {clip.content.kind !== "audio" && <TransitionControl clip={clip} />}

      {groupedProperties(clip).map(([group, descriptors]) => (
        <section key={group}>
          <h3 className="text-2xs text-text-tertiary mb-1 font-medium tracking-wide uppercase">
            {group}
          </h3>
          <div className="flex flex-col">
            {descriptors.map((descriptor) => (
              <PropertyRow key={descriptor.id} clip={clip} descriptor={descriptor} api={api} />
            ))}
          </div>
        </section>
      ))}

      {clip.content.kind === "audio" && (
        <p className="text-2xs text-text-tertiary">
          Audio clip — volume and fades editing arrives with the audio tools.
        </p>
      )}
    </div>
  );
}

function ClipHeader({
  clip,
  playheadFrame,
  canReset,
  onReset,
}: {
  clip: Clip;
  playheadFrame: number;
  canReset: boolean;
  onReset: () => void;
}) {
  const overClip =
    playheadFrame >= clip.startFrame && playheadFrame < clip.startFrame + clip.durationFrames;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-text-primary truncate text-xs font-medium">{clip.name}</p>
        {!overClip && (
          // Editing a property while the playhead is off the clip still works, but
          // the change is invisible in the preview — worth saying so plainly.
          <span className="text-2xs text-warning shrink-0">Playhead off clip</span>
        )}
      </div>

      {/* One click undoes what was applied to this clip only. Other clips, the
          clip's content and its placement on the timeline stay exactly as they
          are. The reset is one undo step, so an accidental click is reversible. */}
      <Button
        variant="ghost"
        size="sm"
        icon={<RotateCcw size={12} />}
        onClick={onReset}
        disabled={!canReset}
        title="Reset this clip's effects and properties to their defaults. Other clips are unaffected."
        className="text-2xs justify-start"
      >
        Reset to default
      </Button>
    </div>
  );
}

function Empty({ message }: { message: string }) {
  return (
    <EmptyState icon={<SlidersHorizontal size={20} />} title="Nothing selected" hint={message} />
  );
}
