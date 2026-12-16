"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Eye, EyeOff, KeyRound, X } from "lucide-react";
import { Button, IconButton } from "@mooney/ui";
import { PROVIDER_OPTIONS } from "@/features/editor/assistantProviders";
import { PROVIDER_LABELS } from "@/features/video/videoSettings";
import {
  API_KEY_SERVICES,
  FUNCTIONS,
  providerService,
  useApiKeysStore,
  type ApiKeyId,
  type FunctionAssignment,
  type FunctionId,
  type KeySource,
} from "./apiKeysStore";

/** Central management for every API key, with per-function overrides. */
export function ApiKeysDialog() {
  const open = useApiKeysStore((state) => state.open);
  const setOpen = useApiKeysStore((state) => state.setOpen);
  const keys = useApiKeysStore((state) => state.keys);
  const assignments = useApiKeysStore((state) => state.assignments);
  const setKey = useApiKeysStore((state) => state.setKey);
  const clearKey = useApiKeysStore((state) => state.clearKey);
  const setAssignment = useApiKeysStore((state) => state.setAssignment);

  useEffect(() => useApiKeysStore.getState().init(), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  if (!open) return null;

  const groups = [...new Set(API_KEY_SERVICES.map((service) => service.group))];
  const configured = API_KEY_SERVICES.filter((service) => keys[service.id].trim()).length;

  return createPortal(
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="API keys"
        className="border-border-default bg-surface-panel max-h-[88vh] w-[580px] max-w-full overflow-y-auto rounded-md border p-4 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-text-primary flex items-center gap-2 text-sm font-semibold">
            <KeyRound size={15} className="text-accent" /> API keys
          </h2>
          <IconButton size="sm" label="Close" onClick={() => setOpen(false)}>
            <X size={14} />
          </IconButton>
        </div>

        <p className="text-text-tertiary text-2xs mb-4 leading-relaxed">
          Shared keys are the default. Each function can use a different provider and a different
          key source — changes apply immediately. Keys stay in this browser only.
        </p>

        <section className="mb-4">
          <h3 className="text-2xs text-text-tertiary mb-2 font-medium tracking-wide uppercase">
            Functions ({configured} keys stored)
          </h3>
          <div className="flex flex-col gap-2">
            {FUNCTIONS.map((fn) => (
              <FunctionRow
                key={fn.id}
                fn={fn.id}
                label={fn.label}
                hint={fn.hint}
                assignment={assignments[fn.id]}
                keys={keys}
                onChange={(patch) => setAssignment(fn.id, patch)}
              />
            ))}
          </div>
        </section>

        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <section key={group}>
              <h3 className="text-2xs text-text-tertiary mb-2 font-medium tracking-wide uppercase">
                {group}
              </h3>
              <div className="flex flex-col gap-2">
                {API_KEY_SERVICES.filter((service) => service.group === group).map((service) => (
                  <KeyRow
                    key={service.id}
                    id={service.id}
                    label={service.label}
                    hint={service.hint}
                    url={service.url}
                    value={keys[service.id]}
                    onChange={(value) => setKey(service.id, value)}
                    onClear={() => clearKey(service.id)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between">
          <p className="text-text-tertiary text-2xs">Kein Server speichert diese Keys.</p>
          <Button size="sm" variant="primary" onClick={() => setOpen(false)}>
            Fertig
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function providerOptions(fn: FunctionId): { id: string; label: string }[] {
  if (fn === "chat")
    return PROVIDER_OPTIONS.map((option) => ({ id: option.id, label: option.label }));
  if (fn === "video") {
    return (Object.keys(PROVIDER_LABELS) as (keyof typeof PROVIDER_LABELS)[]).map((id) => ({
      id,
      label: PROVIDER_LABELS[id],
    }));
  }
  return [{ id: "custom", label: "Custom Endpoint" }];
}

function mask(value: string): string {
  if (!value.trim()) return "leer";
  if (value.length <= 10) return "••••••";
  return `${value.slice(0, 5)}••••${value.slice(-4)}`;
}

function FunctionRow({
  fn,
  label,
  hint,
  assignment,
  keys,
  onChange,
}: {
  fn: FunctionId;
  label: string;
  hint: string;
  assignment: FunctionAssignment;
  keys: Record<ApiKeyId, string>;
  onChange: (patch: Partial<FunctionAssignment>) => void;
}) {
  const [visible, setVisible] = useState(false);
  const options = providerOptions(fn);
  const sharedService = providerService(fn, assignment.provider);
  const resolved =
    assignment.source.kind === "custom"
      ? assignment.source.key
      : assignment.source.kind === "service"
        ? keys[assignment.source.id]
        : sharedService
          ? keys[sharedService]
          : "";

  const sourceValue =
    assignment.source.kind === "custom"
      ? "custom"
      : assignment.source.kind === "service"
        ? `service:${assignment.source.id}`
        : "shared";

  const changeSource = (value: string) => {
    if (value === "shared") onChange({ source: { kind: "shared" } });
    else if (value === "custom") {
      const previous = assignment.source.kind === "custom" ? assignment.source.key : "";
      onChange({ source: { kind: "custom", key: previous } });
    } else if (value.startsWith("service:")) {
      onChange({ source: { kind: "service", id: value.slice(8) as ApiKeyId } });
    }
  };

  const changeSourceKey = (key: KeySource) => (key.kind === "custom" ? key.key : "");

  return (
    <div className="border-border-subtle rounded-xs border p-2">
      <div className="mb-1.5 flex items-center gap-2">
        <span className="text-text-primary flex-1 text-xs font-medium">{label}</span>
        <span
          className={`text-2xs flex items-center gap-1 ${resolved ? "text-accent" : "text-text-tertiary"}`}
        >
          {resolved && <Check size={11} />}
          {mask(resolved)}
        </span>
      </div>
      <p className="text-text-tertiary text-2xs mb-2">{hint}</p>

      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Provider</span>
          <select
            value={assignment.provider}
            onChange={(event) => onChange({ provider: event.target.value })}
            className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          >
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-text-secondary text-2xs">Key-Quelle</span>
          <select
            value={sourceValue}
            onChange={(event) => changeSource(event.target.value)}
            className="bg-surface-input text-text-primary rounded-xs px-2 py-1.5 text-xs focus:outline-none"
          >
            <option value="shared">
              {sharedService ? `Geteilt (${sharedService})` : "Geteilt / keiner nötig"}
            </option>
            {API_KEY_SERVICES.filter((service) => keys[service.id].trim()).map((service) => (
              <option key={service.id} value={`service:${service.id}`}>
                {service.label}
              </option>
            ))}
            <option value="custom">Eigener Key …</option>
          </select>
        </label>
      </div>

      {assignment.source.kind === "custom" && (
        <div className="mt-2 flex items-center gap-1">
          <input
            type={visible ? "text" : "password"}
            value={changeSourceKey(assignment.source)}
            placeholder="Key für diese Funktion"
            autoComplete="off"
            onChange={(event) => onChange({ source: { kind: "custom", key: event.target.value } })}
            className="bg-surface-input text-text-primary flex-1 rounded-xs px-2 py-1.5 font-mono text-xs focus:outline-none"
          />
          <IconButton size="sm" label="Key anzeigen" onClick={() => setVisible(!visible)}>
            {visible ? <EyeOff size={13} /> : <Eye size={13} />}
          </IconButton>
        </div>
      )}
    </div>
  );
}

function KeyRow({
  id,
  label,
  hint,
  url,
  value,
  onChange,
  onClear,
}: {
  id: ApiKeyId;
  label: string;
  hint: string;
  url?: string;
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
}) {
  const [visible, setVisible] = useState(false);
  const ready = value.trim().length > 0;

  return (
    <div className="border-border-subtle rounded-xs border p-2">
      <div className="mb-1 flex items-center gap-2">
        <span className="text-text-primary flex-1 text-xs font-medium">{label}</span>
        <span
          className={`text-2xs flex items-center gap-1 ${ready ? "text-accent" : "text-text-tertiary"}`}
        >
          {ready && <Check size={11} />}
          {ready ? "aktiv" : "leer"}
        </span>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="text-text-tertiary text-2xs underline"
          >
            Key holen
          </a>
        )}
      </div>
      <p className="text-text-tertiary text-2xs mb-1.5">{hint}</p>
      <div className="flex items-center gap-1">
        <input
          id={`api-key-${id}`}
          type={visible ? "text" : "password"}
          value={value}
          autoComplete="off"
          placeholder="—"
          onChange={(event) => onChange(event.target.value)}
          className="bg-surface-input text-text-primary flex-1 rounded-xs px-2 py-1.5 font-mono text-xs focus:outline-none"
        />
        <IconButton
          size="sm"
          label={visible ? "Key verbergen" : "Key anzeigen"}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff size={13} /> : <Eye size={13} />}
        </IconButton>
        <IconButton size="sm" label="Key löschen" disabled={!ready} onClick={onClear}>
          <X size={13} />
        </IconButton>
      </div>
    </div>
  );
}
