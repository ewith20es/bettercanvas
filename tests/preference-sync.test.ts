import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PreferenceSync, mergePreferences } from "../apps/web/src/preference-sync";
import { readLocal, sharedDefaults as defaults } from "../apps/web/src/data";
import { preferenceSchema, type SharedPreferences } from "../packages/domain/src/preferences";

const account = "https://mcpsmd.instructure.com:41";
const task = {
  id: "task-1",
  name: "Study",
  courseId: "",
  date: "2026-12-18",
  time: "15:00",
  endTime: "16:00",
  done: false,
};
const events = { change: vi.fn(), expired: vi.fn(), storageError: vi.fn() };
const records = new Map<string, string>();
const prefsKey = "bc:prefs:" + account;
const storage = {
  getItem: (k: string) => records.get(k) ?? null,
  setItem: (k: string, v: string) => records.set(k, v),
  removeItem: (k: string) => records.delete(k),
};
let revision = 0;
let remote: SharedPreferences;
const request = vi.fn(async (_url: string, options: RequestInit) => {
  const body = JSON.parse(String(options.body));
  if (body.revision < revision) return Response.json({ revision, preferences: remote });
  if (body.preferences) {
    remote = preferenceSchema.parse(body.preferences);
    revision++;
  }
  return Response.json({ revision });
});
beforeEach(() => {
  vi.clearAllMocks();
  records.clear();
  revision = 0;
  remote = defaults;
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("migrates old account data, timed tasks and gradebook settings without exporting device trust", async () => {
  const bells = {
    school: "custom",
    day: "custom",
    date: "",
    custom: [{ period: 1, start: 400, end: 520 }],
  };
  records.set(
    prefsKey,
    JSON.stringify({ offline: true, tasks: [task], hiddenAssignments: ["1:42"], theme: "dark" }),
  );
  records.set("bc:bells:" + account, JSON.stringify(bells));
  records.set("bc:gradebookView", "table");
  const first = new PreferenceSync(account, true, events);
  await first.sync();
  expect(remote).toEqual({
    ...defaults,
    tasks: [task],
    hiddenAssignments: ["1:42"],
    theme: "dark",
    bells,
    gradebookView: "table",
  });
  expect(first.prefs.offline).toBe(true);
  expect(first.dirty).toBe(false);
  expect(readLocal(account).base.revision).toBe(1);
  records.clear();
  const next = new PreferenceSync(account, true, events);
  await next.sync();
  expect(next.prefs).toEqual({ ...remote, offline: false });
  expect(records.has(prefsKey)).toBe(false);
  await next.sync();
  expect(JSON.parse(String(request.mock.lastCall![1].body))).toEqual({ account, revision: 1 });
  expect(revision).toBe(1);
  first.stop();
  next.stop();
});

it("recovers valid legacy changes when an unrelated setting is malformed", async () => {
  records.set(
    prefsKey,
    JSON.stringify({
      tasks: [task],
      zone: "old time zone",
      submittedInPerson: ["3:41"],
      colors: { "5": "invalid" },
      unknown: "unused",
    }),
  );
  const app = new PreferenceSync(account, true, events);
  await app.sync();
  expect(remote).toEqual({ ...defaults, tasks: [task], submittedInPerson: ["3:41"] });
  expect(app.dirty).toBe(false);
  app.stop();
});

it("debounces edits and persists unsent changes across an offline reload, merging concurrent devices", async () => {
  vi.useFakeTimers();
  const phone = new PreferenceSync(account, true, events);
  phone.update({ tasks: [task], nicknames: { "3": "Sci" }, hiddenAssignments: ["1:42"] });
  phone.update({ nicknames: { "3": "Science" } });
  expect(request).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(400);
  expect(revision).toBe(1);
  expect(request).toHaveBeenCalledTimes(1);
  request.mockRejectedValueOnce(new TypeError("Offline"));
  phone.update({ tasks: [{ ...task, done: true }], submittedInPerson: ["2:9"], offline: true });
  await phone.sync();
  expect(events.change).toHaveBeenLastCalledWith(expect.anything(), "failed");
  phone.stop();
  const laptopEdits = {
    ...remote,
    tasks: [{ ...task, name: "New title", time: "14:45" }],
    nicknames: { "3": "Science", "5": "Math" },
    hiddenAssignments: [],
  };
  remote = laptopEdits;
  revision++;
  const reloaded = new PreferenceSync(account, true, events);
  expect(reloaded.dirty).toBe(true);
  await reloaded.sync();
  expect(remote).toEqual({
    ...laptopEdits,
    tasks: [{ ...laptopEdits.tasks[0], done: true }],
    submittedInPerson: ["2:9"],
  });
  expect(reloaded.prefs).toEqual({ ...remote, offline: true });
  expect(revision).toBe(3);
  reloaded.stop();
});

it("handles independent adds, removals, task schedules and newer conflicting cloud edits", () => {
  const another = { ...task, id: "task-2" },
    added = { ...task, id: "task-3" };
  const base = {
    ...defaults,
    tasks: [task, another],
    hidden: ["2"],
    submittedInPerson: ["3:1"],
    coursePeriods: { "3": 4 },
  };
  const local = {
    ...base,
    tasks: [{ ...task, name: "Renamed", endTime: "16:15" }, { ...another, done: true }, added],
    hidden: ["5"],
    submittedInPerson: ["3:1", "1:2"],
    coursePeriods: {},
    theme: "dark" as const,
  };
  const newer = {
    ...base,
    tasks: [{ ...task, time: "17:00", endTime: "18:00" }],
    hidden: ["2", "4"],
    submittedInPerson: [],
    coursePeriods: { "3": 4, "5": 1 },
    theme: "system" as const,
  };
  const result = mergePreferences(base, local, newer);
  expect(result.tasks).toEqual([{ ...newer.tasks[0], name: "Renamed" }, added]);
  expect(result.hidden).toEqual(["4", "5"]);
  expect(result.submittedInPerson).toEqual(["1:2"]);
  expect(result.coursePeriods).toEqual({ "5": 1 });
  expect(result.theme).toEqual("system");
  expect(preferenceSchema.safeParse(result).success).toBe(true);
});

it("keeps changes typed during a save and never sends two writes at once", async () => {
  const client = new PreferenceSync(account, true, events);
  let unblock!: () => void;
  const barrier = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  request.mockImplementationOnce(async () => {
    await barrier;
    return Response.json({ revision: ++revision });
  });
  client.update({ nicknames: { "5": "Ma" } });
  const first = client.sync();
  client.update({ nicknames: { "5": "Math" } });
  const second = client.sync();
  expect(request).toHaveBeenCalledTimes(1);
  unblock();
  await Promise.all([first, second]);
  expect(remote.nicknames).toEqual({ "5": "Math" });
  expect(request).toHaveBeenCalledTimes(2);
  expect(client.dirty).toBe(false);
  client.stop();
});

it("never restores a deleted task when another device changed an unrelated field", async () => {
  const client = new PreferenceSync(account, true, events);
  client.update({ tasks: [{ name: "Study", courseId: "", date: "", id: "task-4", done: false }] });
  await client.sync();
  revision++;
  remote = { ...remote, theme: "dark" };
  client.update({ tasks: [] });
  await client.sync();
  expect(remote.tasks).toHaveLength(0);
  expect(client.prefs.theme).toBe("dark");
  client.stop();
});

it("ignores late responses after logout, handles session expiry, and never uploads from local mode", async () => {
  const local = new PreferenceSync(account, false, events);
  local.update({ theme: "dark" });
  await local.sync();
  local.stop();
  expect(request).not.toHaveBeenCalled();
  const app = new PreferenceSync(account, true, events);
  request.mockResolvedValueOnce(Response.json({ error: "Signed out" }, { status: 401 }));
  await app.sync();
  expect(events.expired).toHaveBeenCalledOnce();
  request.mockResolvedValueOnce(
    Response.json({ revision: 4, preferences: { ...defaults, tasks: [task] } }),
  );
  const late = app.sync();
  app.stop();
  records.clear();
  await late;
  expect(records.size).toBe(0);
  expect(app.prefs.tasks).toHaveLength(0);
});

it("can push edits even when browser storage is unavailable", async () => {
  vi.stubGlobal("localStorage", {
    getItem() {
      throw new Error();
    },
    setItem() {
      throw new Error();
    },
  });
  const app = new PreferenceSync(account, true, events);
  app.update({ tasks: [task] });
  await app.sync();
  expect(events.storageError).toHaveBeenCalled();
  expect(remote.tasks).toEqual([task]);
  app.stop();
});

it("leaves another tab's pending save intact when an earlier write returns", async () => {
  const first = new PreferenceSync(account, true, events);
  const second = new PreferenceSync(account, true, events);
  first.update({ hiddenAssignments: ["3:4"] });
  const original = first.sync();
  second.update({ tasks: [task] });
  await original;
  expect(readLocal(account).prefs.tasks).toEqual([task]);
  await second.sync();
  expect(remote.tasks).toEqual([task]);
  expect(remote.hiddenAssignments).toEqual(["3:4"]);
  expect(records.has(prefsKey)).toBe(false);
  first.stop();
  second.stop();
});

it("keeps a timed task queued through startup while Canvas is being reverified", async () => {
  const first = new PreferenceSync(account, true, events);
  first.update({ tasks: [task] });
  request.mockResolvedValueOnce(Response.json({}, { status: 409 }));
  await first.sync();
  expect(events.change).toHaveBeenLastCalledWith(expect.anything(), "reconnect");
  expect(readLocal(account).prefs.tasks).toEqual([task]);
  first.stop();
  const retry = new PreferenceSync(account, true, events);
  await retry.sync();
  expect(remote.tasks).toEqual([task]);
  expect(records.has(prefsKey)).toBe(false);
  retry.stop();
});
