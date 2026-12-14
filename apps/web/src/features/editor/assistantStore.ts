"use client";

import { create } from "zustand";
import {
  errorMessage,
  getPuter,
  pickModel,
  textOf,
  waitForPuter,
  type PuterMessage,
  type PuterUser,
} from "./assistantPuter";
import { buildSystemPrompt } from "./assistantKnowledge";
import {
  TOOL_SPECS,
  deleteClipIds,
  deleteClipNames,
  runTool,
  toolLabel,
} from "./assistantTools";
import {
  DEFAULT_SETTINGS,
  chatWithProvider,
  isProviderReady,
  loadSettings,
  providerLabel,
  saveSettings,
  type ChatResult,
  type ProviderSettings,
} from "./assistantProviders";

/**
 * Assistant state: Puter sign-in, the AI provider, the chat transcript, and the
 * tool-calling loop.
 *
 * Kept out of `editorStore` on purpose — none of this belongs in the project
 * document or its undo history. The assistant edits the project only by calling
 * the same editor-store actions the UI does (see `assistantTools.ts`).
 */

export type AuthStatus = "loading" | "signedOut" | "signedIn" | "unavailable";

export interface ChatLine {
  id: number;
  role: "user" | "assistant" | "action" | "error";
  text: string;
  /** For "action" lines: the tool reported a problem. */
  failed?: boolean;
}

interface AssistantState {
  open: boolean;
  authStatus: AuthStatus;
  authBusy: boolean;
  authError: string | null;
  user: PuterUser | null;
  settings: ProviderSettings;
  lines: ChatLine[];
  busy: boolean;
  pendingDelete: { ids: string[]; names: string[] } | null;

  setOpen: (open: boolean) => void;
  initAuth: () => Promise<void>;
  initSettings: () => void;
  setSettings: (settings: ProviderSettings) => void;
  signIn: () => Promise<void>;
  signOut: () => void;
  send: (text: string) => Promise<void>;
  clearChat: () => void;
  confirmPendingDelete: () => void;
  cancelPendingDelete: () => void;
}

/** Hard cap on model <-> tool round trips per user message. */
const MAX_STEPS = 6;
/** Messages kept in the model's context; older turns are dropped at a turn boundary. */
const MAX_HISTORY = 40;

/** What the model sees. Separate from `lines`, which is what the user sees. */
let apiHistory: PuterMessage[] = [];
let nextLineId = 1;

function trimHistory(): void {
  if (apiHistory.length <= MAX_HISTORY) return;
  // Cut only in front of a user message, so a tool call never loses its result.
  const from = apiHistory.length - MAX_HISTORY;
  const cut = apiHistory.findIndex((message, index) => index >= from && message.role === "user");
  apiHistory = cut === -1 ? [] : apiHistory.slice(cut);
}

export const useAssistantStore = create<AssistantState>()((set, get) => {
  const addLine = (role: ChatLine["role"], text: string, failed?: boolean) =>
    set((state) => ({
      lines: [...state.lines, { id: nextLineId++, role, text, ...(failed ? { failed } : {}) }],
    }));

  return {
    open: false,
    authStatus: "loading",
    authBusy: false,
    authError: null,
    user: null,
    settings: DEFAULT_SETTINGS,
    lines: [],
    busy: false,
    pendingDelete: null,

    setOpen: (open) => set({ open }),

    initAuth: async () => {
      const puter = await waitForPuter();
      if (!puter) {
        set({ authStatus: "unavailable" });
        return;
      }
      try {
        if (puter.auth.isSignedIn()) {
          const user = await puter.auth.getUser();
          set({ authStatus: "signedIn", user });
        } else {
          set({ authStatus: "signedOut", user: null });
        }
      } catch {
        set({ authStatus: "signedOut", user: null });
      }
    },

    initSettings: () => {
      set({ settings: loadSettings() });
    },

    setSettings: (settings) => {
      // A turn started by one model can leave tool calls in a format another
      // provider rejects, so switching providers starts a fresh conversation.
      const switched = get().settings.provider !== settings.provider;
      if (switched) apiHistory = [];
      saveSettings(settings);
      set(switched ? { settings, lines: [], pendingDelete: null } : { settings });
    },

    // Must call `puter.auth.signIn()` before any `await`: it opens a popup, which
    // browsers only allow inside the click that started it.
    signIn: async () => {
      const puter = getPuter();
      if (!puter) {
        set({ authError: "Puter is still loading. Try again in a moment." });
        return;
      }
      set({ authBusy: true, authError: null });
      try {
        await puter.auth.signIn();
        const user = await puter.auth.getUser();
        set({ authStatus: "signedIn", user });
      } catch (error) {
        set({ authError: errorMessage(error) });
      } finally {
        set({ authBusy: false });
      }
    },

    signOut: () => {
      void getPuter()?.auth.signOut();
      apiHistory = [];
      set({
        authStatus: "signedOut",
        user: null,
        lines: [],
        authError: null,
        pendingDelete: null,
      });
    },

    clearChat: () => {
      apiHistory = [];
      set({ lines: [], pendingDelete: null });
    },

    confirmPendingDelete: () => {
      const pendingDelete = get().pendingDelete;
      if (!pendingDelete) return;
      set({ pendingDelete: null });
      const result = runTool(
        "delete_clips",
        { clip_ids: pendingDelete.ids },
        { confirmed: true },
      );
      addLine("action", "delete clips confirmed", result.includes('"ok":false'));
    },

    cancelPendingDelete: () => {
      if (!get().pendingDelete) return;
      set({ pendingDelete: null });
      addLine("action", "delete clips cancelled");
    },

    send: async (text) => {
      const prompt = text.trim();
      if (!prompt || get().busy) return;

      const settings = get().settings;
      const puter = getPuter();
      if (settings.provider === "puter") {
        if (!puter || get().authStatus !== "signedIn") {
          addLine(
            "error",
            "Sign in with Puter or choose a different AI provider in the assistant settings.",
          );
          return;
        }
      } else if (!isProviderReady(settings)) {
        addLine("error", `Set up ${providerLabel(settings.provider)} in the AI settings first.`);
        return;
      }

      trimHistory();
      const checkpoint = apiHistory.length;
      apiHistory.push({ role: "user", content: prompt });
      addLine("user", prompt);
      set({ busy: true });

      try {
        for (let step = 0; step < MAX_STEPS; step++) {
          let result: ChatResult;

          if (settings.provider === "puter" && puter) {
            const model = await pickModel(puter);
            const response = await puter.ai.chat(
              // The system prompt is rebuilt every step so it carries the live
              // project state, including edits the previous tool call just made.
              [{ role: "system", content: buildSystemPrompt() }, ...apiHistory],
              { ...(model ? { model } : {}), normalize: true, tools: TOOL_SPECS },
            );
            result = { message: response.message, finishReason: response.finish_reason };
          } else {
            result = await chatWithProvider(settings, {
              system: buildSystemPrompt(),
              history: apiHistory,
              tools: TOOL_SPECS,
            });
          }

          const { message, finishReason: finish } = result;
          const calls = message.tool_calls ?? [];
          const reply = textOf(message.content);

          if (calls.length === 0) {
            apiHistory.push(message);
            addLine("assistant", reply || "(no reply)");
            return;
          }

          // Arguments of a cut-off reply can be incomplete JSON; never run those.
          if (finish && finish !== "stop" && finish !== "tool_calls") {
            throw new Error("The reply was cut off. Please try again.");
          }

          apiHistory.push(message);
          if (reply) addLine("assistant", reply);

          for (const call of calls) {
            let result: string;
            if (call.function.name === "delete_clips") {
              const ids = deleteClipIds(call.function.arguments);
              if (get().pendingDelete) {
                result = JSON.stringify({
                  ok: false,
                  error: "A deletion is already awaiting confirmation.",
                });
              } else if (ids.length > 0) {
                set({ pendingDelete: { ids, names: deleteClipNames(ids) } });
                result = JSON.stringify({
                  ok: false,
                  confirmation_required: true,
                });
              } else {
                result = runTool(call.function.name, call.function.arguments);
              }
            } else {
              result = runTool(call.function.name, call.function.arguments);
            }
            addLine("action", toolLabel(call.function.name), result.includes('"ok":false'));
            apiHistory.push({ role: "tool", tool_call_id: call.id, content: result });
          }
        }

        addLine("assistant", "I stopped after several steps. Tell me how to continue.");
      } catch (error) {
        // Roll the model's context back to before this turn: a dangling tool call
        // with no result would make every later request invalid.
        apiHistory = apiHistory.slice(0, checkpoint);
        addLine("error", errorMessage(error));
      } finally {
        set({ busy: false });
      }
    },
  };
});
