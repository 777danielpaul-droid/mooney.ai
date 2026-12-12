"use client";

import { useEffect } from "react";
import { LogIn, LogOut, Sparkles } from "lucide-react";
import { Button, IconButton } from "@cutaway/ui";
import { isProviderReady, providerLabel } from "./assistantProviders";
import { useAssistantStore } from "./assistantStore";

/**
 * Toolbar controls for the assistant: the panel toggle and the active provider.
 *
 * Puter sign-in is only one option now; keys and endpoints are configured in the
 * assistant panel. The editor itself never needs an account — it stays local-first.
 */
export function AssistantToolbarControls() {
  const open = useAssistantStore((state) => state.open);
  const setOpen = useAssistantStore((state) => state.setOpen);
  const authStatus = useAssistantStore((state) => state.authStatus);
  const authBusy = useAssistantStore((state) => state.authBusy);
  const user = useAssistantStore((state) => state.user);
  const signIn = useAssistantStore((state) => state.signIn);
  const signOut = useAssistantStore((state) => state.signOut);
  const initAuth = useAssistantStore((state) => state.initAuth);
  const initSettings = useAssistantStore((state) => state.initSettings);
  const settings = useAssistantStore((state) => state.settings);

  const isPuter = settings.provider === "puter";
  const ready = isPuter ? authStatus === "signedIn" : isProviderReady(settings);

  useEffect(() => {
    initSettings();
    void initAuth();
  }, [initAuth, initSettings]);

  return (
    <>
      <IconButton
        size="sm"
        label={open ? "Close assistant" : "Open assistant"}
        active={open}
        onClick={() => setOpen(!open)}
      >
        <Sparkles size={14} />
      </IconButton>

      {isPuter ? (
        authStatus === "signedIn" && user ? (
          <div className="flex items-center gap-1">
            <span
              className="text-text-secondary max-w-28 truncate text-xs"
              title={`Signed in to Puter as ${user.username}`}
            >
              {user.username}
            </span>
            <IconButton size="sm" label="Sign out of Puter" onClick={signOut}>
              <LogOut size={14} />
            </IconButton>
          </div>
        ) : authStatus === "unavailable" ? null : (
          <Button
            size="sm"
            variant="ghost"
            icon={<LogIn size={14} />}
            disabled={authBusy || authStatus === "loading"}
            onClick={() => void signIn()}
          >
            Sign in
          </Button>
        )
      ) : (
        <span
          className={`max-w-28 truncate text-xs ${
            ready ? "text-text-secondary" : "text-[hsl(38_90%_65%)]"
          }`}
          title={`${providerLabel(settings.provider)} — ${
            ready ? "ready" : "needs setup in the assistant settings"
          }`}
        >
          {providerLabel(settings.provider)}
        </span>
      )}
    </>
  );
}
