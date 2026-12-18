"use client";

import { useEffect, useState } from "react";
import { KeyRound, LoaderCircle, Music2, WandSparkles } from "lucide-react";
import { Button, ModelPicker } from "@mooney/ui";
import { useEditorStore } from "@/state/editorStore";
import { maxNewSeconds, planContinuation } from "./continuation";
import { useMusicStore } from "./musicStore";
import {
  GenerationJobList,
  useHasJobs,
  useIsGenerating,
} from "@/features/generate/GenerationJobList";
import { useApiKeysStore } from "@/features/settings/apiKeysStore";
import {
  MUSIC_STYLES,
  type MusicEndpointFormat,
  type MusicMode,
  type MusicSettings,
} from "./musicSettings";

const MUSIC_MODELS = [
  "musicgen-small",
  "musicgen-medium",
  "musicgen-large",
  "musicgen-melody",
  "facebook/musicgen-small",
  "facebook/musicgen-medium",
  "facebook/musicgen-large",
];

const MODES: { id: MusicMode; label: string }[] = [
  { id: "song", label: "Song" },
  { id: "beat", label: "Beat" },
  { id: "sfx", label: "SFX" },
];

/** Left-rail panel for generating songs, beats and sound effects locally/by custom endpoint. */
export function MusicPanel() {
  useEffect(() => useMusicStore.getState().initSettings(), []);

  const settings = useMusicStore((state) => state.settings);
  const setSettings = useMusicStore((state) => state.setSettings);
  const generate = useMusicStore((state) => state.generate);
  const playhead = useEditorStore((state) => state.playhead);
  const frameRate = useEditorStore((state) => state.project.settings.frameRate);
  const selectedClip = useEditorStore((state) =>
    state.selectedClipIds.length === 1
      ? state.project.entities.clips[state.selectedClipIds[0] ?? ""]
      : undefined,
  );

  const [mode, setMode] = useState<MusicMode>("beat");
  const [prompt, setPrompt] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [continueClip, setContinueClip] = useState(false);

  const busy = useIsGenerating("music");
  const hasJobs = useHasJobs("music");
  const continuation = planContinuation(selectedClip, frameRate);
  const plan = "plan" in continuation ? continuation.plan : undefined;
  const continuing = continueClip && plan !== undefined;
  const canSubmit =
    prompt.trim().length > 0 &&
    settings.baseUrl.trim().length > 0 &&
    !busy &&
    // Never fall back to a fresh clip when the user asked to continue one.
    (!continueClip || plan !== undefined);

  const patch = (values: Partial<MusicSettings>) => setSettings({ ...settings, ...values });

  const submit = () => {
    if (!canSubmit) return;
    const wanted = Math.max(1, Math.round(Number(settings.duration) || (mode === "sfx" ? 3 : 15)));
    void generate({
      prompt: prompt.trim(),
      mode,
      lyrics,
      style: settings.style,
      duration: continuing && plan ? Math.min(wanted, maxNewSeconds(plan.source)) : wanted,
      continuation: continuing ? plan : undefined,
    });
  };

  return (
    <div className="scrollbar-slim flex h-full flex-col gap-3 overflow-y-auto p-2">
      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Endpoint URL</span>
        <input
          type="url"
          value={settings.baseUrl}
          onChange={(event) => patch({ baseUrl: event.target.value })}
          placeholder="http://localhost:5000/generate"
          className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
        />
      </label>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Format</span>
          <select
            value={settings.format}
            onChange={(event) => patch({ format: event.target.value as MusicEndpointFormat })}
            className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          >
            <option value="generic">Generic JSON</option>
            <option value="huggingface">Hugging Face</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Model</span>
          <ModelPicker
            value={settings.model}
            options={MUSIC_MODELS}
            onChange={(model) => patch({ model })}
            placeholder="musicgen-small"
          />
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">API key (optional)</span>
        <input
          type="password"
          autoComplete="off"
          value={settings.apiKey}
          onChange={(event) => patch({ apiKey: event.target.value })}
          className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
        />
      </label>

      <Button
        size="sm"
        variant="ghost"
        className="px-1"
        icon={<KeyRound size={12} />}
        onClick={() => useApiKeysStore.getState().setOpen(true)}
      >
        Alle API-Keys verwalten
      </Button>

      <p className="text-text-tertiary text-2xs leading-relaxed">
        Generic sends <code>model, prompt, mode, style, duration</code> and accepts audio bytes, a
        URL, base64 or a job id. Hugging Face sends <code>inputs</code> to the model path. Nothing
        is sent until you press Generate.
      </p>

      <div className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Mode</span>
        <div className="flex gap-1">
          {MODES.map((option) => (
            <Button
              key={option.id}
              size="sm"
              variant={mode === option.id ? "secondary" : "ghost"}
              className="flex-1 px-1"
              onClick={() => setMode(option.id)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </div>

      {mode === "song" && (
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Lyrics (optional)</span>
          <textarea
            value={lyrics}
            rows={3}
            placeholder="Verse 1…\nChorus…"
            onChange={(event) => setLyrics(event.target.value)}
            className="bg-surface-input text-text-primary placeholder:text-text-tertiary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          />
        </label>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Prompt</span>
        <textarea
          value={prompt}
          rows={3}
          placeholder={
            mode === "sfx"
              ? "A soft wooden door creaking shut"
              : mode === "beat"
                ? "Boom-bap drums, dusty piano loop, sub bass"
                : "A bittersweet indie song about leaving a city"
          }
          onChange={(event) => setPrompt(event.target.value)}
          className="bg-surface-input text-text-primary placeholder:text-text-tertiary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
        />
      </label>

      {mode !== "sfx" && (
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Style</span>
          <select
            value={settings.style}
            onChange={(event) => patch({ style: event.target.value })}
            className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          >
            {MUSIC_STYLES.map((style) => (
              <option key={style} value={style}>
                {style}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Duration (s)</span>
        <input
          type="number"
          min={1}
          max={120}
          value={settings.duration}
          onChange={(event) => patch({ duration: event.target.value })}
          className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
        />
      </label>

      <div className="flex flex-col gap-1">
        <label className="text-text-secondary text-2xs flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={continueClip}
            onChange={(event) => setContinueClip(event.target.checked)}
          />
          Continue the selected clip
        </label>
        {continueClip && (
          <p className="text-text-tertiary text-2xs leading-relaxed">
            {plan
              ? `Sends the last ${Math.round(plan.source.endSeconds - plan.source.startSeconds)} s of "${selectedClip?.name}" as context and adds up to ${maxNewSeconds(plan.source)} s right behind it.`
              : "reason" in continuation
                ? continuation.reason
                : ""}
          </p>
        )}
      </div>

      <p className="text-text-tertiary text-2xs leading-relaxed">
        {continuing
          ? "The new audio is stored locally and inserted right behind the selected clip."
          : `The finished audio is stored locally and inserted at the playhead (${playhead} frames).`}
      </p>

      <Button
        size="sm"
        variant="primary"
        className="w-full"
        icon={
          busy ? <LoaderCircle size={13} className="animate-spin" /> : <WandSparkles size={13} />
        }
        disabled={!canSubmit}
        onClick={submit}
      >
        {busy
          ? "Generating…"
          : continuing
            ? "Continue clip"
            : mode === "sfx"
              ? "Generate sound effect"
              : `Generate ${mode}`}
      </Button>

      <GenerationJobList kind="music" />

      {!hasJobs && (
        <p className="text-text-tertiary text-2xs flex items-center gap-1">
          <Music2 size={12} /> Songs, beats and SFX from your own endpoint.
        </p>
      )}
    </div>
  );
}
