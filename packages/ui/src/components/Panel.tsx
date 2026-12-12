"use client";

import type { ReactNode } from "react";
import { cn } from "../lib/cn";

export interface PanelProps {
  title?: string;
  /** Rendered at the right edge of the header — usually icon buttons. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Omits the header entirely, for panels that supply their own chrome. */
  bare?: boolean;
}

/**
 * The standard dock panel: a titled, scrollable surface.
 *
 * Every docked region uses this so headers, padding, and scroll behaviour stay
 * identical across the app — the thing that makes a UI feel designed rather
 * than assembled.
 */
export function Panel({ title, actions, children, className, bare }: PanelProps) {
  return (
    <section className={cn("bg-surface-panel flex h-full min-h-0 flex-col", className)}>
      {!bare && (
        <header
          className={cn(
            "border-border-subtle relative flex h-9 shrink-0 items-center justify-between gap-2 border-b px-3",
            // Lit top edge, like the glass cards on AItoys.tech.
            "before:pointer-events-none before:absolute before:inset-x-[8%] before:top-0 before:h-px",
            "before:bg-[linear-gradient(90deg,transparent,hsl(262_100%_78%/0.7)_28%,hsl(210_100%_95%/0.9)_50%,hsl(214_100%_74%/0.75)_72%,transparent)]",
          )}
        >
          <h2 className="eyebrow truncate">{title}</h2>
          {actions && <div className="flex shrink-0 items-center gap-0.5">{actions}</div>}
        </header>
      )}
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </section>
  );
}
