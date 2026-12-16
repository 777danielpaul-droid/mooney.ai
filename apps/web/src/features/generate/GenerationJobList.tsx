"use client";

import { AlertCircle, X } from "lucide-react";
import { IconButton } from "@mooney/ui";
import { useShallow } from "zustand/react/shallow";
import type { GeneratorKind } from "./contract";
import { isActive, useGenerationStore } from "./generationStore";

/** True while a job of this kind is queued or running. */
export function useIsGenerating(kind: GeneratorKind): boolean {
  return useGenerationStore((state) =>
    state.jobs.some((job) => job.kind === kind && isActive(job)),
  );
}

export function useHasJobs(kind: GeneratorKind): boolean {
  return useGenerationStore((state) => state.jobs.some((job) => job.kind === kind));
}

/** Jobs of one kind with progress, cancel and dismiss; renders nothing when there are none. */
export function GenerationJobList({ kind }: { kind: GeneratorKind }) {
  const jobs = useGenerationStore(
    useShallow((state) => state.jobs.filter((job) => job.kind === kind)),
  );
  const cancel = useGenerationStore((state) => state.cancel);
  const dismiss = useGenerationStore((state) => state.dismiss);

  if (jobs.length === 0) return null;

  return (
    <div className="border-border-subtle flex flex-col gap-2 border-t pt-2">
      {jobs.map((job) => (
        <div key={job.id} className="border-border-subtle rounded-xs border p-2">
          <div className="flex items-start gap-1.5">
            <p className="text-text-primary text-2xs min-w-0 flex-1 truncate" title={job.prompt}>
              {job.tag ? `${job.tag.toUpperCase()} · ` : ""}
              {job.prompt}
            </p>
            <IconButton
              size="sm"
              label={isActive(job) ? "Cancel generation" : "Dismiss"}
              onClick={() => (isActive(job) ? cancel(job.id) : dismiss(job.id))}
            >
              <X size={12} />
            </IconButton>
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
  );
}
