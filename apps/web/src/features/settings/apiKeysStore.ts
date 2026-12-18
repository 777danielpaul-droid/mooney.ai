"use client";

import { create } from "zustand";
import {
  loadSettings as loadAssistantSettings,
  type ProviderId as ChatProviderId,
} from "@/features/editor/assistantProviders";
import { useAssistantStore } from "@/features/editor/assistantStore";
import { loadVideoSettings, type VideoProviderId } from "@/features/video/videoSettings";
import { useVideoStore } from "@/features/video/videoStore";
import { loadMusicSettings } from "@/features/music/musicSettings";
import { useMusicStore } from "@/features/music/musicStore";

/**
 * One place for every secret — with per-function overrides.
 *
 * A shared key is the default for each AI function, but Chat, Video and Music
 * can each choose a different provider and a different key source (another
 * stored service key or a one-off custom key). Existing keys are migrated from
 * the old per-feature settings on first load.
 */

export type ApiKeyId =
  | "groq"
  | "anthropic"
  | "openai"
  | "google"
  | "opencode"
  | "ollama"
  | "pollinations"
  | "agnes"
  | "videoCustom"
  | "musicCustom";

export type FunctionId = "chat" | "video" | "music";

export type KeySource =
  { kind: "shared" } | { kind: "service"; id: ApiKeyId } | { kind: "custom"; key: string };

export interface FunctionAssignment {
  provider: string;
  source: KeySource;
}

export const API_KEY_SERVICES: {
  id: ApiKeyId;
  label: string;
  group: string;
  hint: string;
  url?: string;
}[] = [
  {
    id: "groq",
    label: "Groq",
    group: "Assistant",
    hint: "Schneller Chat-Assistent mit eigenem Groq-Kontingent",
    url: "https://console.groq.com/keys",
  },
  {
    id: "opencode",
    label: "OpenCode Zen",
    group: "Assistant + Video",
    hint: "Chat-Assistent und Video-Generierung",
    url: "https://opencode.ai/console/api",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    group: "Assistant",
    hint: "Claude-Modelle im Chat",
    url: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "openai",
    label: "OpenAI / kompatibel",
    group: "Assistant",
    hint: "OpenAI, OpenRouter, Groq …",
    url: "https://platform.openai.com/api-keys",
  },
  {
    id: "google",
    label: "Google / Gemini",
    group: "Beliebig",
    hint: "Gemini- oder Lyria-kompatible Endpunkte (z. B. Musik)",
    url: "https://aistudio.google.com/apikey",
  },
  {
    id: "ollama",
    label: "Ollama Cloud",
    group: "Assistant",
    hint: "Nur für Cloud-Modelle; lokal leer lassen",
    url: "https://ollama.com/settings/keys",
  },
  {
    id: "pollinations",
    label: "Pollinations",
    group: "Video",
    hint: "Video-Generierung und Upload von Referenzbildern",
    url: "https://enter.pollinations.ai/keys",
  },
  {
    id: "agnes",
    label: "Agnes AI",
    group: "Video",
    hint: "Agnes Video 2.5 Flash (aktuell kostenlos)",
    url: "https://apihub.agnes-ai.com",
  },
  {
    id: "videoCustom",
    label: "Custom Video-Endpoint",
    group: "Video",
    hint: "Bearer-Key für deinen eigenen Video-Endpunkt",
  },
  {
    id: "musicCustom",
    label: "Custom Music-Endpoint",
    group: "Musik",
    hint: "Bearer-Key für deinen lokalen MusicGen-Server",
  },
];

export const FUNCTIONS: { id: FunctionId; label: string; hint: string }[] = [
  { id: "chat", label: "Chat-Assistent", hint: "Antworten und Tool-Calls im Assistant" },
  { id: "video", label: "AI Video", hint: "Videos aus Prompt oder Startframe" },
  { id: "music", label: "AI Music", hint: "Songs, Beats und SFX über deinen Endpoint" },
];

type KeyMap = Record<ApiKeyId, string>;
type Assignments = Record<FunctionId, FunctionAssignment>;

const EMPTY_KEYS: KeyMap = {
  groq: "",
  anthropic: "",
  openai: "",
  google: "",
  opencode: "",
  ollama: "",
  pollinations: "",
  agnes: "",
  videoCustom: "",
  musicCustom: "",
};

const DEFAULT_ASSIGNMENTS: Assignments = {
  chat: { provider: "puter", source: { kind: "shared" } },
  video: { provider: "agnes", source: { kind: "shared" } },
  music: { provider: "custom", source: { kind: "shared" } },
};

const STORAGE_KEY = "mooney:api-keys";

interface Persisted {
  keys: KeyMap;
  assignments: Assignments;
}

function loadState(): Persisted {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { keys: { ...EMPTY_KEYS }, assignments: { ...DEFAULT_ASSIGNMENTS } };
    const saved = JSON.parse(raw) as Partial<Persisted> & Partial<KeyMap>;
    const keys = { ...EMPTY_KEYS };
    for (const id of Object.keys(EMPTY_KEYS) as ApiKeyId[]) {
      const value = saved.keys?.[id] ?? saved[id];
      if (typeof value === "string") keys[id] = value;
    }
    const assignments = { ...DEFAULT_ASSIGNMENTS };
    for (const id of Object.keys(DEFAULT_ASSIGNMENTS) as FunctionId[]) {
      const savedAssignment = saved.assignments?.[id];
      if (
        savedAssignment &&
        typeof savedAssignment.provider === "string" &&
        savedAssignment.source
      ) {
        assignments[id] = savedAssignment;
      }
    }
    return { keys, assignments };
  } catch {
    return { keys: { ...EMPTY_KEYS }, assignments: { ...DEFAULT_ASSIGNMENTS } };
  }
}

function saveState(state: Persisted): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Private mode or quota: values still work for this session.
  }
}

/** Migrates keys from the old feature settings; central values win. */
function collectExistingKeys(current: KeyMap): KeyMap {
  const assistant = loadAssistantSettings();
  const video = loadVideoSettings();
  const music = loadMusicSettings();
  return {
    groq: current.groq || assistant.groq.apiKey,
    anthropic: current.anthropic || assistant.anthropic.apiKey,
    openai: current.openai || assistant.openai.apiKey,
    google: current.google,
    opencode: current.opencode || assistant.opencode.apiKey || video.opencode.apiKey,
    ollama: current.ollama || assistant.ollama.apiKey,
    pollinations: current.pollinations || video.pollinations.apiKey,
    agnes: current.agnes || video.agnes.apiKey,
    videoCustom: current.videoCustom || video.custom.apiKey,
    musicCustom: current.musicCustom || music.apiKey,
  };
}

function currentAssignments(): Assignments {
  return {
    chat: { provider: useAssistantStore.getState().settings.provider, source: { kind: "shared" } },
    video: { provider: useVideoStore.getState().settings.provider, source: { kind: "shared" } },
    music: { provider: "custom", source: { kind: "shared" } },
  };
}

/** Which central service a provider uses by default. */
export function providerService(fn: FunctionId, provider: string): ApiKeyId | null {
  if (fn === "chat") {
    if (provider === "groq") return "groq";
    if (provider === "anthropic") return "anthropic";
    if (provider === "openai") return "openai";
    if (provider === "opencode") return "opencode";
    if (provider === "ollama") return "ollama";
    return null;
  }
  if (fn === "video") {
    if (provider === "agnes") return "agnes";
    if (provider === "pollinations") return "pollinations";
    if (provider === "opencode") return "opencode";
    if (provider === "custom") return "videoCustom";
    return null;
  }
  return "musicCustom";
}

function resolveKey(fn: FunctionId, assignment: FunctionAssignment, keys: KeyMap): string {
  if (assignment.source.kind === "custom") return assignment.source.key;
  if (assignment.source.kind === "service") return keys[assignment.source.id];
  const service = providerService(fn, assignment.provider);
  return service ? keys[service] : "";
}

/** Writes the chosen providers and keys into every feature store. */
function distribute(keys: KeyMap, assignments: Assignments): void {
  const chatKey = resolveKey("chat", assignments.chat, keys);
  const assistant = useAssistantStore.getState();
  const chatProvider = assignments.chat.provider as ChatProviderId;
  assistant.setSettings({
    ...assistant.settings,
    provider: chatProvider,
    groq: { ...assistant.settings.groq, apiKey: chatKey },
    anthropic: { ...assistant.settings.anthropic, apiKey: chatKey },
    openai: { ...assistant.settings.openai, apiKey: chatKey },
    opencode: { ...assistant.settings.opencode, apiKey: chatKey },
    ollama: { ...assistant.settings.ollama, apiKey: chatKey },
    opencodeLocal: { ...assistant.settings.opencodeLocal, apiKey: chatKey },
  });

  const videoKey = resolveKey("video", assignments.video, keys);
  const video = useVideoStore.getState();
  const videoProvider = assignments.video.provider as VideoProviderId;
  video.setSettings({
    ...video.settings,
    provider: videoProvider,
    agnes: { ...video.settings.agnes, apiKey: videoKey },
    pollinations: { ...video.settings.pollinations, apiKey: videoKey },
    opencode: { ...video.settings.opencode, apiKey: videoKey },
    custom: { ...video.settings.custom, apiKey: videoKey },
  });

  const music = useMusicStore.getState();
  music.setSettings({ ...music.settings, apiKey: resolveKey("music", assignments.music, keys) });
}

interface ApiKeysState {
  open: boolean;
  initialized: boolean;
  keys: KeyMap;
  assignments: Assignments;
  setOpen: (open: boolean) => void;
  init: () => void;
  setKey: (id: ApiKeyId, value: string) => void;
  clearKey: (id: ApiKeyId) => void;
  setAssignment: (fn: FunctionId, patch: Partial<FunctionAssignment>) => void;
}

export const useApiKeysStore = create<ApiKeysState>()((set, get) => ({
  open: false,
  initialized: false,
  keys: { ...EMPTY_KEYS },
  assignments: { ...DEFAULT_ASSIGNMENTS },

  setOpen: (open) => set({ open }),

  init: () => {
    if (get().initialized) return;
    const saved = loadState();
    const keys = collectExistingKeys(saved.keys);
    const assignments = saved.assignments.chat.provider ? saved.assignments : currentAssignments();
    set({ keys, assignments, initialized: true });
    saveState({ keys, assignments });
    distribute(keys, assignments);
  },

  setKey: (id, value) => {
    const state = get();
    const keys = { ...state.keys, [id]: value };
    set({ keys });
    saveState({ keys, assignments: state.assignments });
    distribute(keys, state.assignments);
  },

  clearKey: (id) => get().setKey(id, ""),

  setAssignment: (fn, patch) => {
    const state = get();
    const assignment = { ...state.assignments[fn], ...patch };
    const assignments = { ...state.assignments, [fn]: assignment };
    set({ assignments });
    saveState({ keys: state.keys, assignments });
    distribute(state.keys, assignments);
  },
}));
