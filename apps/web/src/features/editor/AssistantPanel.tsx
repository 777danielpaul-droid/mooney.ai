"use client";

import { useEffect, useRef, useState } from "react";
import { Check, LogIn, Send, Settings2, Sparkles, Trash2, TriangleAlert, X } from "lucide-react";
import { Button, IconButton } from "@mooney/ui";
import { isProviderReady, providerLabel } from "./assistantProviders";
import { useAssistantStore, type ChatLine } from "./assistantStore";
import { AssistantSettings } from "./AssistantSettings";

const SUGGESTIONS = [
  "What can Mooney AI Studios do?",
  "Summarize my project",
  "Which shortcuts should I know?",
  "Split the clip under the playhead",
];

/**
 * The assistant drawer: a chat that knows the app and can operate the editor.
 *
 * It overlays the right edge instead of taking a layout slot, so opening it never
 * resizes the preview or the timeline mid-edit.
 */
export function AssistantPanel() {
  const open = useAssistantStore((state) => state.open);
  const setOpen = useAssistantStore((state) => state.setOpen);
  const authStatus = useAssistantStore((state) => state.authStatus);
  const settings = useAssistantStore((state) => state.settings);
  const clearChat = useAssistantStore((state) => state.clearChat);
  const lines = useAssistantStore((state) => state.lines);
  const [showSettings, setShowSettings] = useState(false);

  const ready =
    settings.provider === "puter" ? authStatus === "signedIn" : isProviderReady(settings);

  if (!open) return null;

  return (
    <aside
      aria-label="Assistant"
      className="border-border-default bg-surface-panel fixed top-(--size-toolbar-height) right-0 bottom-0 z-30 flex w-[380px] max-w-full flex-col border-l shadow-xl"
    >
      <header className="border-border-subtle flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <Sparkles size={14} className="text-accent" />
        <h2 className="text-text-primary flex-1 text-sm font-semibold">Assistant</h2>
        {!showSettings && lines.length > 0 && (
          <IconButton size="sm" label="Clear chat" onClick={clearChat}>
            <Trash2 size={14} />
          </IconButton>
        )}
        <IconButton
          size="sm"
          label="AI provider settings"
          active={showSettings}
          onClick={() => setShowSettings(!showSettings)}
        >
          <Settings2 size={14} />
        </IconButton>
        <IconButton size="sm" label="Close assistant" onClick={() => setOpen(false)}>
          <X size={14} />
        </IconButton>
      </header>

      {showSettings ? (
        <AssistantSettings onDone={() => setShowSettings(false)} />
      ) : ready ? (
        <Chat />
      ) : (
        <SignInCard onOpenSettings={() => setShowSettings(true)} />
      )}
    </aside>
  );
}

function SignInCard({ onOpenSettings }: { onOpenSettings: () => void }) {
  const authStatus = useAssistantStore((state) => state.authStatus);
  const authBusy = useAssistantStore((state) => state.authBusy);
  const authError = useAssistantStore((state) => state.authError);
  const signIn = useAssistantStore((state) => state.signIn);
  const settings = useAssistantStore((state) => state.settings);
  const isPuter = settings.provider === "puter";

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
      <Sparkles size={22} className="text-text-tertiary" />
      <p className="text-text-primary text-sm font-medium">Ask about the app. Let it edit.</p>
      <p className="text-text-tertiary max-w-[280px] text-xs leading-relaxed">
        {isPuter ? (
          <>
            The assistant knows what Mooney AI Studios can do and can operate the timeline for you.
            It runs on Puter: sign in with a free Puter account. AI usage is covered by your own
            Puter account. Your footage never leaves this device.
          </>
        ) : (
          <>
            {providerLabel(settings.provider)} is selected but not set up yet. Open the provider
            settings to add your key or endpoint. Your footage never leaves this device.
          </>
        )}
      </p>

      {isPuter ? (
        authStatus === "unavailable" ? (
          <p className="text-text-tertiary text-xs">
            Puter could not be loaded. Check your connection and reload.
          </p>
        ) : (
          <Button
            size="sm"
            variant="primary"
            icon={<LogIn size={14} />}
            disabled={authBusy || authStatus === "loading"}
            onClick={() => void signIn()}
          >
            {authBusy ? "Waiting for sign-in…" : "Sign in with Puter"}
          </Button>
        )
      ) : (
        <Button size="sm" variant="primary" onClick={onOpenSettings}>
          Open AI settings
        </Button>
      )}

      {isPuter && authError && <p className="text-xs text-[hsl(0_80%_72%)]">{authError}</p>}
      {!isPuter && (
        <button
          onClick={onOpenSettings}
          className="text-text-tertiary hover:text-text-secondary text-xs underline"
        >
          Use a different provider
        </button>
      )}
    </div>
  );
}

function Chat() {
  const lines = useAssistantStore((state) => state.lines);
  const busy = useAssistantStore((state) => state.busy);
  const pendingDelete = useAssistantStore((state) => state.pendingDelete);
  const send = useAssistantStore((state) => state.send);
  const confirmPendingDelete = useAssistantStore((state) => state.confirmPendingDelete);
  const cancelPendingDelete = useAssistantStore((state) => state.cancelPendingDelete);
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [lines, busy]);

  const submit = () => {
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    void send(text);
  };

  return (
    <>
      <div className="scrollbar-slim flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-3">
        {lines.length === 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-text-tertiary text-xs">Try asking:</p>
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                onClick={() => void send(suggestion)}
                className="border-border-subtle text-text-secondary hover:bg-surface-raised hover:text-text-primary rounded-sm border px-2.5 py-1.5 text-left text-xs transition-colors"
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}

        {lines.map((line) => (
          <Line key={line.id} line={line} />
        ))}

        {pendingDelete && (
          <div
            role="group"
            aria-label="Confirm clip deletion"
            className="border-border-subtle bg-surface-raised flex flex-col gap-2 rounded-md border p-3 text-xs"
          >
            <p className="text-text-primary font-medium">
              Delete these {pendingDelete.ids.length} clips?
            </p>
            <ul className="text-text-secondary max-h-24 list-inside list-disc overflow-y-auto break-words">
              {pendingDelete.names.map((name, index) => (
                <li key={`${pendingDelete.ids[index]}-${index}`}>{name}</li>
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <Button size="sm" onClick={cancelPendingDelete}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" onClick={confirmPendingDelete}>
                Delete clips
              </Button>
            </div>
          </div>
        )}

        {busy && <p className="text-text-tertiary animate-pulse text-xs">Thinking…</p>}
        <div ref={endRef} />
      </div>

      <div className="border-border-subtle flex shrink-0 items-end gap-2 border-t p-2">
        <textarea
          value={draft}
          rows={2}
          placeholder="Ask or tell it what to do…"
          aria-label="Message the assistant"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          className="bg-surface-input text-text-primary placeholder:text-text-tertiary focus:ring-accent min-h-0 flex-1 resize-none rounded-sm px-2 py-1.5 text-sm focus:ring-1 focus:outline-none"
        />
        <IconButton
          size="sm"
          variant="secondary"
          label="Send (Enter)"
          disabled={busy || draft.trim().length === 0}
          onClick={submit}
        >
          <Send size={14} />
        </IconButton>
      </div>
    </>
  );
}

function Line({ line }: { line: ChatLine }) {
  if (line.role === "action") {
    const Icon = line.failed ? TriangleAlert : Check;
    return (
      <p
        className={`flex items-center gap-1.5 text-xs ${
          line.failed ? "text-[hsl(38_90%_65%)]" : "text-text-tertiary"
        }`}
      >
        <Icon size={12} />
        <span className="font-mono">{line.text}</span>
        {line.failed && <span>(didn&apos;t work)</span>}
      </p>
    );
  }

  if (line.role === "error") {
    return <p className="text-xs text-[hsl(0_80%_72%)]">{line.text}</p>;
  }

  const isUser = line.role === "user";
  return (
    <div
      className={`max-w-[88%] rounded-md px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap ${
        isUser
          ? "bg-accent-muted text-text-primary self-end"
          : "bg-surface-raised text-text-primary self-start"
      }`}
    >
      {line.text}
    </div>
  );
}
