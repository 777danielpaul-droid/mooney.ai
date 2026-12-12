"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  // The AItoys.tech solid button: cyan-blue gradient with a lit top edge.
  primary:
    "bg-[linear-gradient(120deg,hsl(205_100%_72%),hsl(212_100%_72%)_55%,hsl(196_100%_70%))] " +
    "text-accent-text shadow-[inset_0_1px_0_hsl(0_0%_100%/0.55)] hover:brightness-110",
  secondary:
    "bg-surface-raised text-text-primary border border-border-default hover:bg-surface-overlay " +
    "hover:border-border-strong",
  ghost: "text-text-secondary hover:bg-accent-muted hover:text-text-primary",
  danger: "bg-danger text-white hover:opacity-90",
};

// `cut cut-sm` clips the 45-degree corners. Clipping also removes anything
// painted outside the box, which is why focus uses an inset ring below.
const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "cut cut-sm h-6 px-2 text-xs gap-1",
  md: "cut cut-sm h-8 px-3 text-sm gap-1.5",
};

export function Button({
  variant = "secondary",
  size = "md",
  icon,
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap",
        "duration-fast transition-colors",
        "focus-visible:ring-accent focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset",
        "disabled:pointer-events-none disabled:opacity-40",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className,
      )}
      {...props}
    >
      {icon}
      {children}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Required: icon-only controls are invisible to screen readers without it. */
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
}

export function IconButton({
  label,
  variant = "ghost",
  size = "md",
  active,
  className,
  children,
  ...props
}: IconButtonProps) {
  return (
    <button
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        "duration-fast transition-colors",
        "focus-visible:ring-accent focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset",
        "disabled:pointer-events-none disabled:opacity-40",
        VARIANT_CLASSES[variant],
        size === "sm" ? "cut cut-sm h-6 w-6" : "cut cut-sm h-8 w-8",
        active && "bg-accent-muted text-accent",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
