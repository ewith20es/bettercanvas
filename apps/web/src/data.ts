import Dexie, { type Table } from "dexie";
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
const db = new Dexie("bettercanvas-v1") as Dexie & {
  snapshots: Table<{ key: string; value: Snapshot }>;
};
db.version(1).stores({ snapshots: "key" });
export function accountKey(s: Snapshot) {
  return `${s.account.origin}:${s.account.id}`;
}
export function readLocal(key: string): { prefs: Preferences; base: PreferenceVersion } {
  const base = { revision: 0, preferences: sharedDefaults };
  try {
    const raw = JSON.parse(localStorage.getItem(`bc:prefs:${key}`) ?? "{}");
    // Upgrade pre-sync browsers, including the two legacy gradebook settings.
    const { offline, synced, ...saved } = raw;
    const current = preferenceSchema.parse({
      ...sharedDefaults,
      bells: readBellPreference(key),
      gradebookView: localStorage.getItem("bc:gradebookView") === "table" ? "table" : "card",
      ...saved,
    });
    return {
      prefs: { ...current, offline: offline === true },
      base: Number.isSafeInteger(synced?.revision) && synced.revision > 0
        ? { revision: synced.revision, preferences: preferenceSchema.parse(synced.preferences ?? current) }
        : base,
    };
  } catch {
    return { prefs: { ...defaults }, base };
  }
}
export function saveLocal(key: string, prefs: Preferences, base: PreferenceVersion, dirty: boolean) {
  // One atomic write keeps unsent edits and their merge base together across reloads.
  const synced = dirty ? base : { revision: base.revision };
  localStorage.setItem(`bc:prefs:${key}`, JSON.stringify({ ...prefs, synced }));
}
export async function saveCache(value: Snapshot) {
  await db.transaction("rw", db.snapshots, async () => {
    await db.snapshots.clear();
    await db.snapshots.put({ key: accountKey(value), value });
  });
}
export async function readCache() {
  return (await db.snapshots.toArray())[0]?.value ?? null;
}
export async function clearCache() {
  await db.snapshots.clear();
}
export async function clearLocalData() {
  await clearCache();
  for (const key of Object.keys(localStorage))
    if (key.startsWith("bc:")) localStorage.removeItem(key);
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
  const response = await fetch(`/api/${path}`, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    signal,
    ...(method !== "GET"
      ? {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body ?? {}),
        }
      : {}),
  });
  if (!response.ok) {
    const value = await response.json().catch(() => ({}));
    throw new ApiError(
      response.status,
      value.error ?? "Unable to update. Please try again.",
    );
  }
  return response.json();
}
