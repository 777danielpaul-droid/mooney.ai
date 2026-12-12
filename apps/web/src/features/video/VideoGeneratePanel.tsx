"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Camera, LoaderCircle, Upload, WandSparkles, X } from "lucide-react";
import type { MediaAsset } from "@cutaway/types";
import { Button, IconButton } from "@cutaway/ui";
import { useShallow } from "zustand/react/shallow";
import { useMediaImportContext } from "@/features/media/MediaImportProvider";
import { useEditorStore } from "@/state/editorStore";
import { useVideoStore } from "./videoStore";
import { frameFromPreview, importReferenceAsset } from "./frameFromPreview";
import {
  AGNES_VIDEO_MODELS,
  OPENCODE_VIDEO_MODELS,
  POLLINATIONS_EDIT_MODELS,
  POLLINATIONS_MODELS,
  PROVIDER_LABELS,
  type VideoMode,
  type VideoProviderConfig,
  type VideoProviderId,
  type VideoSettings,
} from "./videoSettings";

const ASPECT_RATIOS = ["adaptive", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
const RESOLUTIONS = ["480p", "720p", "1080p"];

const MODES: { id: VideoMode; label: string }[] = [
  { id: "text", label: "Text" },
  { id: "image", label: "Start frame" },
  { id: "video", label: "Video edit" },
];

/** Left-rail panel: prompt a cloud model and drop the resulting MP4 onto the timeline. */
export function VideoGeneratePanel() {
  useEffect(() => useVideoStore.getState().initSettings(), []);

  const settings = useVideoStore((state) => state.settings);
  const setSettings = useVideoStore((state) => state.setSettings);
  const jobs = useVideoStore((state) => state.jobs);
  const generate = useVideoStore((state) => state.generate);
  const cancel = useVideoStore((state) => state.cancel);
  const dismiss = useVideoStore((state) => state.dismiss);
  const playhead = useEditorStore((state) => state.playhead);

  const assets = useEditorStore(useShallow((state) => Object.values(state.project.entities.media)));
  const { importFromFiles, isImporting, store } = useMediaImportContext();
  const fileRef = useRef<HTMLInputElement>(null);
  const startFileRef = useRef<HTMLInputElement>(null);
  const endFileRef = useRef<HTMLInputElement>(null);
  const clipCount = useEditorStore((state) => Object.keys(state.project.entities.clips).length);

  const [mode, setMode] = useState<VideoMode>("text");
  const [prompt, setPrompt] = useState("");
  const [startFrameId, setStartFrameId] = useState("");
  const [endFrameId, setEndFrameId] = useState("");
  const [sourceVideoId, setSourceVideoId] = useState("");
  const [captureBusy, setCaptureBusy] = useState(false);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);

  const config =
    settings.provider === "custom"
      ? settings.custom
      : settings.provider === "opencode"
        ? settings.opencode
        : settings.provider === "agnes"
          ? settings.agnes
          : settings.pollinations;
  // Video editing needs a reference video; only Pollinations supports it.
  const activeMode: VideoMode =
    (settings.provider === "custom" && mode !== "text") ||
    ((settings.provider === "opencode" || settings.provider === "agnes") && mode === "video")
      ? "text"
      : mode;
  const busy = jobs.some((job) => job.status === "running");
  const hasKey = settings.provider === "custom" || config.apiKey.trim().length > 0;
  const modelSuggestions =
    settings.provider === "agnes"
      ? AGNES_VIDEO_MODELS
      : settings.provider === "opencode"
        ? OPENCODE_VIDEO_MODELS
        : activeMode === "video"
          ? POLLINATIONS_EDIT_MODELS
          : POLLINATIONS_MODELS;

  const patchConfig = (values: Partial<VideoProviderConfig> & { baseUrl?: string }) =>
    setSettings({
      ...settings,
      [settings.provider]: { ...config, ...values },
    } as VideoSettings);

  const images = assets.filter(
    (asset): asset is MediaAsset => asset.kind === "image" || asset.kind === "gif",
  );
  const videos = assets.filter((asset) => asset.kind === "video");
  const canSubmit = prompt.trim().length > 0 && hasKey && !busy;

  const captureFrame = async (target: "start" | "end") => {
    setCaptureBusy(true);
    setCaptureError(null);
    try {
      const assetId = await frameFromPreview(store(), playhead);
      if (target === "start") setStartFrameId(assetId);
      else setEndFrameId(assetId);
      setMode("image");
    } catch (error) {
      setCaptureError(
        error instanceof Error ? error.message : "Could not capture the preview frame.",
      );
    } finally {
      setCaptureBusy(false);
    }
  };

  const uploadFrame = async (file: File, target: "start" | "end") => {
    setUploadBusy(true);
    setCaptureError(null);
    try {
      const assetId = await importReferenceAsset(store(), file);
      if (target === "start") setStartFrameId(assetId);
      else setEndFrameId(assetId);
      setMode("image");
    } catch (error) {
      setCaptureError(error instanceof Error ? error.message : "Could not import the image.");
    } finally {
      setUploadBusy(false);
    }
  };

  const submit = () => {
    if (!canSubmit) return;
    void generate({
      prompt: prompt.trim(),
      mode: activeMode,
      duration: Number(config.duration) || 6,
      aspectRatio: config.aspectRatio,
      resolution: config.resolution,
      ...(activeMode === "image" && startFrameId ? { startFrameId } : {}),
      ...(activeMode === "image" && endFrameId ? { endFrameId } : {}),
      ...(activeMode === "video" && sourceVideoId ? { sourceVideoId } : {}),
    });
  };

  return (
    <div className="scrollbar-slim flex h-full flex-col gap-3 overflow-y-auto p-2">
      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Service</span>
        <select
          aria-label="Video provider"
          value={settings.provider}
          onChange={(event) =>
            setSettings({ ...settings, provider: event.target.value as VideoProviderId })
          }
          className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
        >
          {(Object.keys(PROVIDER_LABELS) as VideoProviderId[]).map((id) => (
            <option key={id} value={id}>
              {PROVIDER_LABELS[id]}
            </option>
          ))}
        </select>
      </label>

      {settings.provider === "custom" && (
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Base URL</span>
          <input
            type="url"
            value={settings.custom.baseUrl}
            onChange={(event) => patchConfig({ baseUrl: event.target.value })}
            placeholder="https://gen.pollinations.ai"
            className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          />
        </label>
      )}

      {settings.provider !== "custom" && (
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">API key</span>
          <input
            type="password"
            autoComplete="off"
            value={config.apiKey}
            onChange={(event) => patchConfig({ apiKey: event.target.value })}
            placeholder={
              settings.provider === "pollinations"
                ? "sk-..."
                : settings.provider === "agnes"
                  ? "Agnes API key"
                  : "oc_sk_..."
            }
            className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          />
        </label>
      )}

      <p className="text-text-tertiary text-2xs leading-relaxed">
        {settings.provider === "agnes" ? (
          <>
            Aktuell <strong>$0/Sekunde</strong> im Trial ({" "}
            <a
              href="https://wiki.agnes-ai.com/en/docs/agnes-video-25-flash.md"
              target="_blank"
              rel="noreferrer"
            >
              Agnes Video 2.5 Flash
            </a>
            ). Key aus dem Agnes-Dashboard — kein Abo nötig. Nur Text- und Startframe-Modus; für
            Startframes wird dein kostenloser Pollinations-Key zum Hochladen des Bildes genutzt
            (Uploads kosten nichts).
          </>
        ) : settings.provider === "pollinations" ? (
          <>
            Achtung: <strong>alle</strong> Pollinations-Videomodelle sind paid-only — kostenlose
            Pollen reichen nicht. Kein Abo, aber Guthaben nötig (z. B. $0.18 für 6s/720p bei LTX
            Fast).{" "}
            <a href="https://enter.pollinations.ai/top-up" target="_blank" rel="noreferrer">
              Guthaben aufladen
            </a>
            . Für kostenlose Generierung Agnes wählen.
          </>
        ) : settings.provider === "opencode" ? (
          <>OpenCode Zen rechnet pro Sekunde ab (ca. $0.02–0.25/s), ohne Abo.</>
        ) : (
          <>
            Beliebiger Endpunkt mit demselben <code>/video/&#123;prompt&#125;</code>-Vertrag.
          </>
        )}
      </p>

      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Model</span>
        <input
          type="text"
          list="known-video-models"
          value={config.model}
          onChange={(event) => patchConfig({ model: event.target.value })}
          className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 font-mono text-xs focus:outline-none"
        />
        <datalist id="known-video-models">
          {modelSuggestions.map((model) => (
            <option key={model} value={model} />
          ))}
        </datalist>
      </label>

      <div className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Mode</span>
        <div className="flex gap-1">
          {MODES.map((option) => (
            <Button
              key={option.id}
              size="sm"
              variant={activeMode === option.id ? "secondary" : "ghost"}
              className="flex-1 px-1"
              disabled={
                (settings.provider === "custom" && option.id !== "text") ||
                ((settings.provider === "opencode" || settings.provider === "agnes") &&
                  option.id === "video")
              }
              onClick={() => setMode(option.id)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </div>

      <div className="flex gap-1">
        <Button
          size="sm"
          variant="secondary"
          className="flex-1 px-1"
          icon={<Camera size={12} />}
          disabled={captureBusy || clipCount === 0 || settings.provider === "custom"}
          onClick={() => void captureFrame("start")}
        >
          {captureBusy ? "Capturing…" : "Use preview frame"}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          className="px-1"
          disabled={captureBusy || clipCount === 0 || settings.provider === "custom"}
          onClick={() => void captureFrame("end")}
        >
          As end
        </Button>
      </div>
      {clipCount === 0 && (
        <p className="text-text-tertiary text-2xs">
          Put a clip on the timeline first — the preview is empty.
        </p>
      )}
      {settings.provider === "custom" && (
        <p className="text-text-tertiary text-2xs">
          Custom endpoints do not accept reference frames.
        </p>
      )}
      {captureError && <p className="text-2xs text-[hsl(0_80%_72%)]">{captureError}</p>}

      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Prompt</span>
        <textarea
          value={prompt}
          rows={4}
          placeholder="A slow drone shot over a neon-lit city at night..."
          onChange={(event) => setPrompt(event.target.value)}
          className="bg-surface-input text-text-primary placeholder:text-text-tertiary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
        />
      </label>

      {activeMode === "image" && (
        <>
          <AssetSelect
            label="Start frame"
            assets={images}
            value={startFrameId}
            onChange={setStartFrameId}
          />
          <Button
            size="sm"
            variant="ghost"
            className="px-1"
            icon={<Upload size={12} />}
            disabled={uploadBusy || settings.provider === "custom"}
            onClick={() => startFileRef.current?.click()}
          >
            {uploadBusy ? "Importing…" : "Upload start frame"}
          </Button>
          <input
            ref={startFileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadFrame(file, "start");
              event.target.value = "";
            }}
          />
          <AssetSelect
            label="End frame (optional)"
            assets={images}
            value={endFrameId}
            onChange={setEndFrameId}
          />
          <Button
            size="sm"
            variant="ghost"
            className="px-1"
            icon={<Upload size={12} />}
            disabled={uploadBusy || settings.provider === "custom"}
            onClick={() => endFileRef.current?.click()}
          >
            Upload end frame
          </Button>
          <input
            ref={endFileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadFrame(file, "end");
              event.target.value = "";
            }}
          />
        </>
      )}
      {activeMode === "video" && (
        <>
          <AssetSelect
            label="Source video"
            assets={videos}
            value={sourceVideoId}
            onChange={setSourceVideoId}
          />
          {settings.provider === "opencode" && (
            <p className="text-2xs text-[hsl(38_90%_65%)]">
              OpenCode Zen does not offer video editing — use Pollinations for this mode.
            </p>
          )}
        </>
      )}

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Duration (s)</span>
          <input
            type="number"
            min={1}
            max={20}
            value={config.duration}
            onChange={(event) => patchConfig({ duration: event.target.value })}
            className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Aspect</span>
          <select
            value={config.aspectRatio}
            onChange={(event) => patchConfig({ aspectRatio: event.target.value })}
            className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          >
            {ASPECT_RATIOS.map((ratio) => (
              <option key={ratio} value={ratio}>
                {ratio}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-2xs">Resolution</span>
        <select
          value={config.resolution}
          disabled={settings.provider === "agnes"}
          onChange={(event) => patchConfig({ resolution: event.target.value })}
          className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
        >
          {RESOLUTIONS.map((resolution) => (
            <option key={resolution} value={resolution}>
              {resolution}
            </option>
          ))}
        </select>
        {settings.provider === "agnes" && (
          <span className="text-text-tertiary text-2xs">Agnes Flash is fixed at 720P.</span>
        )}
      </label>

      <p className="text-text-tertiary text-2xs leading-relaxed">
        Prompt and any selected reference are sent to the chosen service. References are uploaded as
        unlisted files; generation is billed by the provider. The finished MP4 is stored locally and
        inserted at the playhead ({Math.round(playhead)} frames).
      </p>

      {settings.provider === "opencode" && (
        <p className="text-2xs leading-relaxed text-[hsl(38_90%_65%)]">
          OpenCode inference may block cross-origin POST requests from a browser. If generation is
          refused, use Pollinations or a custom endpoint instead.
        </p>
      )}

      <div className="flex gap-1">
        <Button
          size="sm"
          variant="primary"
          className="flex-1"
          icon={
            busy ? <LoaderCircle size={13} className="animate-spin" /> : <WandSparkles size={13} />
          }
          disabled={!canSubmit}
          onClick={submit}
        >
          {busy ? "Generating…" : "Generate video"}
        </Button>
        <IconButton
          size="sm"
          label="Import a reference file"
          disabled={isImporting}
          onClick={() => fileRef.current?.click()}
        >
          <Upload size={13} />
        </IconButton>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="video/*,image/*"
          className="hidden"
          onChange={(event) => {
            if (event.target.files) void importFromFiles(event.target.files);
            event.target.value = "";
          }}
        />
      </div>

      {jobs.length > 0 && (
        <div className="border-border-subtle flex flex-col gap-2 border-t pt-2">
          {jobs.map((job) => (
            <div key={job.id} className="border-border-subtle rounded-xs border p-2">
              <div className="flex items-start gap-1.5">
                <p
                  className="text-text-primary text-2xs min-w-0 flex-1 truncate"
                  title={job.prompt}
                >
                  {job.prompt}
                </p>
                {job.status === "running" ? (
                  <IconButton size="sm" label="Cancel generation" onClick={() => cancel(job.id)}>
                    <X size={12} />
                  </IconButton>
                ) : (
                  <IconButton size="sm" label="Dismiss" onClick={() => dismiss(job.id)}>
                    <X size={12} />
                  </IconButton>
                )}
              </div>
              <p
                className={`text-2xs ${
                  job.status === "failed"
                    ? "text-[hsl(0_80%_72%)]"
                    : job.status === "succeeded"
                      ? "text-accent"
                      : "text-text-tertiary"
                }`}
              >
                {job.status === "failed" && <AlertCircle size={11} className="mr-1 inline" />}
                {job.phase}
                {job.progress !== null && ` · ${job.progress}%`}
              </p>
              {job.status === "running" && job.progress !== null && (
                <div className="bg-surface-raised mt-1 h-1 overflow-hidden rounded-full">
                  <div className="bg-accent h-full" style={{ width: `${job.progress}%` }} />
                </div>
              )}
              {job.error && <p className="text-text-tertiary text-2xs mt-1">{job.error}</p>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AssetSelect({
  label,
  assets,
  value,
  onChange,
}: {
  label: string;
  assets: MediaAsset[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-text-secondary text-2xs">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
      >
        <option value="">None</option>
        {assets.map((asset) => (
          <option key={asset.id} value={asset.id}>
            {asset.name}
          </option>
        ))}
      </select>
      {assets.length === 0 && (
        <span className="text-text-tertiary text-2xs">
          Import a file first with the button below.
        </span>
      )}
    </label>
  );
}
