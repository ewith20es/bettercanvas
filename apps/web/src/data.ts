import type { Table } from "dexie";
import type { Snapshot } from "../../../packages/domain/src";
import { DEFAULT_TOKEN_EXPIRY } from "./token-expiry";
import { emptyBellPreference, readBellPreference } from "./bell-schedules";
import {
  preferenceSchema,
  type PreferenceVersion,
  type SharedPreferences,
} from "../../../packages/domain/src/preferences";
export type Preferences = SharedPreferences & { offline: boolean };
export const sharedDefaults: SharedPreferences = {
  tasks: [],
  hidden: [],
  hiddenAssignments: [],
  submittedInPerson: [],
  nicknames: {},
  colors: {},
  zone: "America/New_York",
  theme: "light",
  courseView: "gallery",
  coursePeriods: {},
  canvasTokenExpiry: DEFAULT_TOKEN_EXPIRY,
  gradebookView: "card",
  bells: emptyBellPreference,
};
export const defaults: Preferences = { ...sharedDefaults, offline: false };
// Devices using only cloud sync don't need to load the IndexedDB library.
async function openCache() {
  const { default: Dexie } = await import("dexie");
  const db = new Dexie("bettercanvas-v1");
  db.version(1).stores({ snapshots: "key" });
  const snapshots: Table<{ key: string; value: Snapshot }> = db.table("snapshots");
  return { db, snapshots };
}
let cache: ReturnType<typeof openCache> | undefined;
const offlineCache = () => (cache ??= openCache());
export function accountKey(s: Snapshot) {
  return `${s.account.origin}:${s.account.id}`;
}

// Old browser data was not validated. A stale timezone or other malformed
// setting must not make unrelated tasks and completion marks disappear.
function importPreferences(saved: Record<string, unknown>, fallback: SharedPreferences) {
  const prefs = { ...fallback };
  const fields = preferenceSchema.shape;
  for (const name of Object.keys(fields) as (keyof SharedPreferences)[]) {
    if (!Object.hasOwn(saved, name)) continue;
    const value = fields[name].safeParse(saved[name]);
    if (value.success) Object.assign(prefs, { [name]: value.data });
  }
  return prefs;
}

export function readLocal(key: string): { prefs: Preferences; base: PreferenceVersion } {
  const base = { revision: 0, preferences: sharedDefaults };
  try {
    const raw = JSON.parse(localStorage.getItem(`bc:prefs:${key}`) ?? "{}");
    // Upgrade pre-sync browsers, including the two legacy gradebook settings.
    const { offline, synced, ...saved } = raw;
    const previous =
      synced?.preferences === undefined
        ? undefined
        : preferenceSchema.safeParse(synced.preferences);
    const current = importPreferences(
      {
        bells: readBellPreference(key),
        gradebookView: localStorage.getItem("bc:gradebookView") === "table" ? "table" : "card",
        ...saved,
      },
      previous?.data ?? sharedDefaults,
    );
    return {
      prefs: { ...current, offline: offline === true },
      base:
        Number.isSafeInteger(synced?.revision) &&
        synced.revision > 0 &&
        (!previous || previous.success)
          ? {
              revision: synced.revision,
              preferences: previous?.data ?? current,
            }
          : base,
    };
  } catch {
    return { prefs: { ...defaults }, base };
  }
}
export function saveLocal(
  key: string,
  prefs: Preferences,
  base: PreferenceVersion,
  dirty: boolean,
) {
  // One atomic write keeps unsent edits and their merge base together across reloads.
  const synced = dirty ? base : { revision: base.revision };
  localStorage.setItem(`bc:prefs:${key}`, JSON.stringify({ ...prefs, synced }));
}
export function forgetLocalPrefs(key: string) {
  localStorage.removeItem(`bc:prefs:${key}`);
  localStorage.removeItem(`bc:bells:${key}`);
  localStorage.removeItem("bc:gradebookView");
}
export async function saveCache(value: Snapshot) {
  const { db, snapshots } = await offlineCache();
  await db.transaction("rw", snapshots, async () => {
    await snapshots.clear();
    await snapshots.put({ key: accountKey(value), value });
  });
}
export async function readCache() {
  const { snapshots } = await offlineCache();
  return (await snapshots.toArray())[0]?.value ?? null;
}
export async function clearCache() {
  const { snapshots } = await offlineCache();
  await snapshots.clear();
}
export async function clearLocalData() {
  try {
    await clearCache();
  } finally {
    for (const key of Object.keys(localStorage))
      if (key.startsWith("bc:")) localStorage.removeItem(key);
  }
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  method = "GET",
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const payload = method === "GET" ? undefined : JSON.stringify(body ?? {});
  const response = await fetch(`/api/${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    signal,
    // Let small queued edits finish when a phone backgrounds the app.
    keepalive: path === "preferences" && !!payload && new Blob([payload]).size < 60000,
    ...(method !== "GET"
      ? {
          headers: { "Content-Type": "application/json" },
          body: payload,
        }
      : {}),
  });
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    throw new ApiError(response.status, value.error ?? "Unable to update. Please try again.");
  }
  return response.json();
}
