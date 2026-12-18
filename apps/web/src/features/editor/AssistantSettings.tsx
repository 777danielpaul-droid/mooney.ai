"use client";

import { useState, type ReactNode } from "react";
import { Check, Eye, EyeOff, KeyRound } from "lucide-react";
import { Button, ModelPicker } from "@mooney/ui";
import {
  PROVIDER_OPTIONS,
  isProviderReady,
  type ProviderId,
  type ProviderSettings,
} from "./assistantProviders";
import { useAssistantStore } from "./assistantStore";
import { useApiKeysStore } from "@/features/settings/apiKeysStore";

const MODEL_OPTIONS: Record<Exclude<ProviderId, "puter">, string[]> = {
  groq: [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
  ],
  anthropic: [
    "claude-sonnet-5-5",
    "claude-opus-5-5",
    "claude-haiku-5-5",
    "claude-sonnet-4-6",
    "claude-opus-4-8",
  ],
  openai: ["gpt-5.4-mini", "gpt-5.4", "gpt-6.1-sol", "gpt-6.3-astra", "gpt-5.6-luna", "gpt-5-nano"],
  opencode: [
    "glm-5.3",
    "glm-5.3-flash",
    "kimi-k3",
    "kimi-k2.6",
    "minimax-m3",
    "gpt-6.1-sol",
    "claude-sonnet-5-5",
    "big-pickle",
  ],
  opencodeLocal: ["opencode/big-pickle", "opencode/muse-spark-1.3-contributor-free"],
  ollama: ["llama3.2", "qwen3:8b", "gpt-oss:20b", "mistral", "llama3.1"],
};

const FREE_MODELS: Partial<Record<ProviderId, string[]>> = {
  // Groq's free tier covers these (rate-limited quota on your own account).
  groq: MODEL_OPTIONS.groq,
  // OpenCode's free-tier models only work inside OpenCode itself, so none here.
  // Local servers cost nothing to run.
  opencodeLocal: MODEL_OPTIONS.opencodeLocal,
  ollama: MODEL_OPTIONS.ollama,
};

const DESCRIPTIONS: Record<ProviderId, string> = {
  puter:
    "Uses your free Puter account. No key needed — sign in from the toolbar or the chat panel.",
  groq: "Trage deinen eigenen Groq-Key ein (kostenlos erstellbar). Er wird direkt vom Browser an api.groq.com gesendet; die Kontingente laufen über deinen Groq-Account.",
  opencode:
    "Uses an OpenCode Console key sent straight to opencode.ai. Free-tier chat models only work inside OpenCode, so pick a paid model here.",
  opencodeLocal:
    "Connects to an OpenAI-compatible bridge in front of a local opencode serve (for example npx opencode-wrap). A plain opencode serve does not offer /v1/chat/completions.",
  ollama:
    "Runs on your machine. Start it with ollama serve and pull a model first. If the browser is blocked, restart Ollama with OLLAMA_ORIGINS set to this page's origin.",
  anthropic: "Sends your Anthropic API key directly from the browser to Anthropic.",
  openai:
    "OpenAI, or any OpenAI-compatible endpoint (OpenRouter, Groq, vLLM, ...). Change the base URL to switch services.",
};

/**
 * Inline provider settings for the assistant drawer. Keys are kept in this
 * browser only; there is no Mooney AI Studios server in the middle.
 */
export function AssistantSettings({ onDone }: { onDone: () => void }) {
  const settings = useAssistantStore((state) => state.settings);
  const setSettings = useAssistantStore((state) => state.setSettings);
  const authStatus = useAssistantStore((state) => state.authStatus);
  // The drawer opens after the store has loaded settings from localStorage.
  const [draft, setDraft] = useState<ProviderSettings>(settings);

  const ready = draft.provider === "puter" ? authStatus === "signedIn" : isProviderReady(draft);
  const patch = <K extends keyof ProviderSettings>(key: K, values: Partial<ProviderSettings[K]>) =>
    setDraft((current) => {
      const section = current[key] as Record<string, unknown>;
      return {
        ...current,
        [key]: { ...section, ...(values as Record<string, unknown>) },
      } as ProviderSettings;
    });

  const save = () => {
    setSettings(draft);
    onDone();
  };

  return (
    <div className="scrollbar-slim flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-text-primary text-xs font-semibold">AI provider</h3>
        <span className={`text-[11px] ${ready ? "text-accent" : "text-[hsl(38_90%_65%)]"}`}>
          {ready ? "Ready" : "Setup needed"}
        </span>
      </div>
      <Button
        size="sm"
        variant="ghost"
        icon={<KeyRound size={13} />}
        onClick={() => {
          onDone();
          useApiKeysStore.getState().setOpen(true);
        }}
      >
        Alle API-Keys verwalten
      </Button>

      <label className="flex flex-col gap-1">
        <span className="text-text-secondary text-xs">Service</span>
        <select
          value={draft.provider}
          onChange={(event) =>
            setDraft((current) => ({ ...current, provider: event.target.value as ProviderId }))
          }
          className="bg-surface-input text-text-primary focus:ring-accent w-full rounded-sm px-2 py-1.5 text-xs focus:ring-1 focus:outline-none"
        >
          {PROVIDER_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <p className="text-text-tertiary text-[11px] leading-relaxed">
        {DESCRIPTIONS[draft.provider]}
      </p>

      {draft.provider === "groq" && (
        <>
          <SecretField
            label="Groq API key"
            value={draft.groq.apiKey}
            onChange={(apiKey) => patch("groq", { apiKey })}
            placeholder="gsk_..."
            hint={
              <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer">
                console.groq.com/keys
              </a>
            }
          />
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary text-xs">Model</span>
            <ModelPicker
              value={draft.groq.model}
              options={MODEL_OPTIONS.groq}
              freeOptions={FREE_MODELS.groq}
              onChange={(model) => patch("groq", { model })}
              placeholder="llama-3.3-70b-versatile"
            />
            <span className="text-text-tertiary text-[11px] leading-relaxed">
              Muss Tool-Calling unterstützen, damit der Assistent die Timeline bearbeiten kann.
            </span>
          </label>
        </>
      )}

      {draft.provider === "anthropic" && (
        <>
          <SecretField
            label="API key"
            value={draft.anthropic.apiKey}
            onChange={(apiKey) => patch("anthropic", { apiKey })}
            placeholder="sk-ant-..."
            hint={
              <a
                href="https://console.anthropic.com/settings/keys"
                target="_blank"
                rel="noreferrer"
              >
                console.anthropic.com/settings/keys
              </a>
            }
          />
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary text-xs">Model</span>
            <ModelPicker
              value={draft.anthropic.model}
              options={MODEL_OPTIONS.anthropic}
              onChange={(model) => patch("anthropic", { model })}
              placeholder="Claude-Modell wählen"
            />
          </label>
        </>
      )}

      {draft.provider === "openai" && (
        <>
          <SecretField
            label="API key"
            value={draft.openai.apiKey}
            onChange={(apiKey) => patch("openai", { apiKey })}
            placeholder="sk-..."
          />
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary text-xs">Model</span>
            <ModelPicker
              value={draft.openai.model}
              options={MODEL_OPTIONS.openai}
              onChange={(model) => patch("openai", { model })}
              placeholder="OpenAI-Modell wählen"
            />
          </label>
          <Field
            label="Base URL"
            value={draft.openai.baseUrl}
            onChange={(baseUrl) => patch("openai", { baseUrl })}
            placeholder="https://api.openai.com/v1"
            hint="Use e.g. https://openrouter.ai/api/v1 for OpenRouter."
          />
        </>
      )}

      {draft.provider === "opencode" && (
        <>
          <SecretField
            label="OpenCode API key"
            value={draft.opencode.apiKey}
            onChange={(apiKey) => patch("opencode", { apiKey })}
            placeholder="sk-..."
            hint={
              <a href="https://opencode.ai/console/api" target="_blank" rel="noreferrer">
                opencode.ai/console/api — personal API keys
              </a>
            }
          />
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary text-xs">Model</span>
            <ModelPicker
              value={draft.opencode.model}
              options={MODEL_OPTIONS.opencode}
              onChange={(model) => patch("opencode", { model })}
              placeholder="glm-5.3"
            />
            <span className="text-text-tertiary text-[11px] leading-relaxed">
              Fixed endpoint: https://opencode.ai/inference/openai/v1
            </span>
          </label>
        </>
      )}

      {draft.provider === "opencodeLocal" && (
        <>
          <Field
            label="Base URL"
            value={draft.opencodeLocal.baseUrl}
            onChange={(baseUrl) => patch("opencodeLocal", { baseUrl })}
            placeholder="http://localhost:8000/v1"
            hint="The OpenAI-compatible endpoint of your local bridge."
          />
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary text-xs">Model</span>
            <ModelPicker
              value={draft.opencodeLocal.model}
              options={MODEL_OPTIONS.opencodeLocal}
              freeOptions={FREE_MODELS.opencodeLocal}
              onChange={(model) => patch("opencodeLocal", { model })}
              placeholder="opencode/..."
            />
          </label>
          <SecretField
            label="API key (optional)"
            value={draft.opencodeLocal.apiKey}
            onChange={(apiKey) => patch("opencodeLocal", { apiKey })}
            hint="Only if the bridge requires a bearer token."
          />
        </>
      )}

      {draft.provider === "ollama" && (
        <>
          <Field
            label="Base URL"
            value={draft.ollama.baseUrl}
            onChange={(baseUrl) => patch("ollama", { baseUrl })}
            placeholder="http://localhost:11434/v1"
          />
          <label className="flex flex-col gap-1">
            <span className="text-text-secondary text-xs">Model</span>
            <ModelPicker
              value={draft.ollama.model}
              options={MODEL_OPTIONS.ollama}
              freeOptions={FREE_MODELS.ollama}
              onChange={(model) => patch("ollama", { model })}
              placeholder="llama3.2"
            />
            <span className="text-text-tertiary text-[11px] leading-relaxed">
              Must support tool calling for the assistant to edit the timeline.
            </span>
          </label>
          <SecretField
            label="API key (cloud models only)"
            value={draft.ollama.apiKey}
            onChange={(apiKey) => patch("ollama", { apiKey })}
            hint="Leave empty for a local Ollama server."
          />
        </>
      )}

      <div className="mt-auto flex flex-col gap-2 pt-2">
        <p className="text-text-tertiary text-[11px] leading-relaxed">
          Keys stay in this browser&apos;s localStorage and go only to the service you select. No
          footage is uploaded for AI chat.
        </p>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="primary"
            icon={<Check size={14} />}
            disabled={!ready && draft.provider !== "puter"}
            onClick={save}
          >
            Save
          </Button>
          <Button size="sm" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-text-secondary text-xs">{label}</span>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="bg-surface-input text-text-primary placeholder:text-text-tertiary focus:ring-accent w-full rounded-sm px-2 py-1.5 text-xs focus:ring-1 focus:outline-none"
      />
      {hint && <span className="text-text-tertiary text-[11px] leading-relaxed">{hint}</span>}
    </label>
  );
}

function SecretField({
  label,
  value,
  onChange,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  hint?: ReactNode;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <label className="flex flex-col gap-1">
      <span className="text-text-secondary text-xs">{label}</span>
      <span className="relative block">
        <input
          type={visible ? "text" : "password"}
          value={value}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
          className="bg-surface-input text-text-primary placeholder:text-text-tertiary focus:ring-accent w-full rounded-sm px-2 py-1.5 pr-7 text-xs focus:ring-1 focus:outline-none"
        />
        <button
          type="button"
          aria-label={visible ? "Hide key" : "Show key"}
          title={visible ? "Hide key" : "Show key"}
          onClick={(event) => {
            event.preventDefault();
            setVisible(!visible);
          }}
          className="text-text-tertiary hover:text-text-primary absolute top-1/2 right-1.5 -translate-y-1/2"
        >
          {visible ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
      </span>
      {hint && <span className="text-text-tertiary text-[11px] leading-relaxed">{hint}</span>}
    </label>
  );
}
