"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";

export interface ModelPickerProps {
  value: string;
  onChange: (value: string) => void;
  /** Known models for the currently selected provider. */
  options: readonly string[];
  /** Models from `options` that cost nothing; they get a "Free" badge. */
  freeOptions?: readonly string[];
  placeholder?: string;
  id?: string;
  className?: string;
}

/**
 * A text input that opens its known models on click/focus.
 *
 * Free typing stays possible — a provider can always offer models this list
 * does not know yet — but the common case is one click and a pick from the
 * catalog instead of remembering an exact model id. Opening always shows the
 * full list; it only narrows once the user actually types.
 */
export function ModelPicker({
  value,
  onChange,
  options,
  freeOptions,
  placeholder,
  id,
  className,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const openAll = () => {
    setTyped(false);
    setOpen(true);
  };

  const query = typed ? value.trim().toLowerCase() : "";
  const visible = query
    ? options.filter((option) => option.toLowerCase().includes(query))
    : options;

  return (
    <div ref={rootRef} className="relative">
      <input
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onFocus={openAll}
        onClick={openAll}
        onChange={(event) => {
          onChange(event.target.value);
          setTyped(true);
          setOpen(true);
        }}
        className={cn(
          "bg-surface-input text-text-primary placeholder:text-text-tertiary rounded-xs py-1.5 pr-7 pl-2 font-mono text-xs focus:outline-none",
          className,
        )}
      />
      <button
        type="button"
        aria-label="Verfügbare Modelle anzeigen"
        title="Verfügbare Modelle anzeigen"
        onClick={() => {
          setTyped(false);
          setOpen((current) => !current);
        }}
        className="text-text-tertiary hover:text-text-primary absolute top-1/2 right-1.5 -translate-y-1/2 px-1 text-xs leading-none"
      >
        <span aria-hidden="true">▾</span>
      </button>

      {open && (
        <ul
          role="listbox"
          className="border-border-default bg-surface-overlay absolute top-full right-0 left-0 z-30 mt-1 max-h-52 overflow-y-auto rounded-sm border p-1 shadow-lg"
        >
          {visible.length === 0 ? (
            <li className="text-text-tertiary text-2xs px-2 py-1.5">Keine bekannten Modelle</li>
          ) : (
            visible.map((option) => (
              <li key={option} role="option" aria-selected={option === value}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(option);
                    setOpen(false);
                  }}
                  className={cn(
                    "hover:bg-accent-muted text-text-secondary hover:text-text-primary flex w-full items-center justify-between gap-2 rounded-xs px-2 py-1.5 text-left font-mono text-xs transition-colors",
                    option === value && "text-accent",
                  )}
                >
                  <span className="truncate">{option}</span>
                  {freeOptions?.includes(option) && (
                    <span className="bg-accent-muted text-accent shrink-0 rounded-xs px-1.5 py-0.5 font-sans text-[10px] font-semibold tracking-wide uppercase">
                      Free
                    </span>
                  )}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
