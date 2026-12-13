"use client";

import { useState, type ReactNode } from "react";
import { Check, Eye, EyeOff } from "lucide-react";
import { Button } from "@mooney/ui";
import {
  PROVIDER_OPTIONS,
  isProviderReady,
  type ProviderId,
  type ProviderSettings,
} from "./assistantProviders";
import { useAssistantStore } from "./assistantStore";

const DESCRIPTIONS: Record<ProviderId, string> = {
  puter:
    "Uses your free Puter account. No key needed — sign in from the toolbar or the chat panel.",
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
          <Field
            label="Model"
            value={draft.anthropic.model}
            onChange={(model) => patch("anthropic", { model })}
          />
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
          <Field
            label="Model"
            value={draft.openai.model}
            onChange={(model) => patch("openai", { model })}
          />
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
          <Field
            label="Model"
            value={draft.opencode.model}
            onChange={(model) => patch("opencode", { model })}
            placeholder="glm-5.3"
            hint="Fixed endpoint: https://opencode.ai/inference/openai/v1"
          />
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
          <Field
            label="Model"
            value={draft.opencodeLocal.model}
            onChange={(model) => patch("opencodeLocal", { model })}
            placeholder="opencode/..."
          />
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
          <Field
            label="Model"
            value={draft.ollama.model}
            onChange={(model) => patch("ollama", { model })}
            placeholder="llama3.2"
            hint="Must support tool calling for the assistant to edit the timeline."
          />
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
