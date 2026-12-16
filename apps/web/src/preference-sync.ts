import type {
  PreferenceReply,
  PreferenceVersion,
  SharedPreferences,
} from "../../../packages/domain/src/preferences";
import { api, ApiError, forgetLocalPrefs, readLocal, saveLocal, type Preferences } from "./data";
import type { Task } from "./tasks";

// UI objects and the server schema can emit fields in different orders.
// Optional fields set to undefined also disappear in transit.
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => equal(item, b[i]))
    );
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>;
  return (
    Object.keys(left).every((key) => equal(left[key], right[key])) &&
    Object.keys(right).every((key) => Object.hasOwn(left, key) || right[key] === undefined)
  );
}

// Reapply only the edits made since this browser last saw the server version.
// When both changed the same field, the newer server version takes precedence.
function choose<T>(base: T, local: T, remote: T) {
  return equal(base, remote) ? local : remote;
}
function mergeList(base: string[], local: string[], remote: string[]) {
  const before = new Set(base),
    here = new Set(local),
    there = new Set(remote);
  return [...new Set([...remote, ...local])].filter((id) =>
    choose(before.has(id), here.has(id), there.has(id)),
  );
}
function mergeMap<T>(base: Record<string, T>, local: Record<string, T>, remote: Record<string, T>) {
  const result = { ...remote };
  for (const id of new Set([...Object.keys(base), ...Object.keys(local)])) {
    const value = choose(base[id], local[id], remote[id]);
    if (value === undefined) delete result[id];
    else result[id] = value;
  }
  return result;
}
function mergeTasks(base: Task[], local: Task[], remote: Task[]) {
  const before = new Map(base.map((t) => [t.id, t]));
  const here = new Map(local.map((t) => [t.id, t]));
  const there = new Map(remote.map((t) => [t.id, t]));
  const schedule = ({ date, time, endTime }: Task) => ({ date, time, endTime });
  const tasks: Task[] = [];
  for (const id of new Set([...there.keys(), ...here.keys()])) {
    const b = before.get(id),
      l = here.get(id),
      r = there.get(id);
    if (b && l && r) {
      tasks.push({
        id,
        name: choose(b.name, l.name, r.name),
        courseId: choose(b.courseId, l.courseId, r.courseId),
        ...choose(schedule(b), schedule(l), schedule(r)),
        done: choose(b.done, l.done, r.done),
      });
    } else {
      // A task removed remotely cannot be resurrected by a stale offline edit.
      const task = choose(b, l, r);
      if (task) tasks.push(task);
    }
  }
  return tasks;
}
export function mergePreferences(
  b: SharedPreferences,
  l: SharedPreferences,
  r: SharedPreferences,
): SharedPreferences {
  return {
    tasks: mergeTasks(b.tasks, l.tasks, r.tasks),
    hidden: mergeList(b.hidden, l.hidden, r.hidden),
    hiddenAssignments: mergeList(b.hiddenAssignments, l.hiddenAssignments, r.hiddenAssignments),
    submittedInPerson: mergeList(b.submittedInPerson, l.submittedInPerson, r.submittedInPerson),
    nicknames: mergeMap(b.nicknames, l.nicknames, r.nicknames),
    colors: mergeMap(b.colors, l.colors, r.colors),
    zone: choose(b.zone, l.zone, r.zone),
    theme: choose(b.theme, l.theme, r.theme),
    courseView: choose(b.courseView, l.courseView, r.courseView),
    coursePeriods: mergeMap(b.coursePeriods, l.coursePeriods, r.coursePeriods),
    canvasTokenExpiry: choose(b.canvasTokenExpiry, l.canvasTokenExpiry, r.canvasTokenExpiry),
    gradebookView: choose(b.gradebookView, l.gradebookView, r.gradebookView),
    bells: choose(b.bells, l.bells, r.bells),
  };
}

export type CloudStatus =
  "local" | "checking" | "pending" | "saved" | "failed" | "invalid" | "reconnect";
type SyncEvents = {
  change: (prefs: Preferences, status: CloudStatus) => void;
  expired: () => void;
  storageError: () => void;
};

// Own a single request sequence per active account. Canvas refreshes must never
// reload an older copy of preferences on top of a pending edit.
export class PreferenceSync {
  prefs: Preferences;
  private base: PreferenceVersion;
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private lifetime = new AbortController();
  private status: CloudStatus;
  private cached: Preferences;
  constructor(
    readonly account: string,
    readonly enabled: boolean,
    private events: SyncEvents,
  ) {
    const local = readLocal(account);
    this.prefs = this.cached = local.prefs;
    this.base = local.base;
    this.status = enabled ? "checking" : "local";
  }

  private get shared() {
    const { offline, ...shared } = this.prefs;
    return shared;
  }
  get dirty() {
    return !equal(this.shared, this.base.preferences);
  }
  private publish(status: CloudStatus, persist = false) {
    this.status = status;
    if (persist) {
      try {
        // Keep pending edits through a reload. After acknowledgement, only
        // devices explicitly trusted for offline use need a permanent copy.
        if (this.enabled && !this.prefs.offline && !this.dirty) {
          // A different tab may have queued another edit since this save began.
          if (equal(this.cached, readLocal(this.account).prefs)) forgetLocalPrefs(this.account);
        } else {
          saveLocal(this.account, this.prefs, this.base, this.dirty);
          this.cached = this.prefs;
        }
      } catch {
        this.events.storageError();
      }
    }
    this.events.change(this.prefs, status);
  }
  update(patch: Partial<Preferences>) {
    if (this.lifetime.signal.aborted) return;
    this.prefs = { ...this.prefs, ...patch };
    this.publish(this.enabled && this.dirty ? "pending" : this.status, true);
    if (!this.enabled) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.sync(), 350);
  }
  sync(manual = false) {
    clearTimeout(this.timer);
    if (!this.enabled || this.lifetime.signal.aborted) return Promise.resolve();
    if (manual && !this.running) this.publish(this.dirty ? "pending" : "checking");
    return (this.running ??= this.exchange().finally(() => {
      this.running = undefined;
    }));
  }
  private async exchange() {
    try {
      // A stale write returns the latest document; merge, then retry against
      // that revision. Bound retries under continuous contention.
      for (let attempt = 0; attempt < 4; attempt++) {
        const { revision, preferences } = this.base;
        const sent = this.dirty ? this.shared : undefined;
        const result = await api<PreferenceReply>(
          "preferences",
          "POST",
          { account: this.account, revision, preferences: sent },
          AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(20000)]),
        );
        if (this.lifetime.signal.aborted) return;
        if (result.preferences && result.revision > revision) {
          const next = this.dirty
            ? mergePreferences(preferences, this.shared, result.preferences)
            : result.preferences;
          this.prefs = { ...next, offline: this.prefs.offline };
          this.base = { revision: result.revision, preferences: result.preferences };
        } else if (sent && result.revision === revision + 1) {
          // Acknowledge exactly what was sent, even if the user kept typing.
          this.base = { revision: result.revision, preferences: sent };
        } else if (sent || result.revision !== revision) {
          throw new Error("Unexpected sync revision");
        }
        this.publish(this.dirty ? "pending" : "saved", !!result.preferences || !!sent);
        if (!this.dirty) return;
      }
      this.publish("pending");
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      if (error instanceof ApiError && error.status === 401) return this.events.expired();
      if (error instanceof ApiError && error.status === 409) return this.publish("reconnect");
      this.publish(
        error instanceof ApiError && [400, 412, 413].includes(error.status) ? "invalid" : "failed",
      );
    }
  }
  stop() {
    clearTimeout(this.timer);
    this.lifetime.abort();
  }
}
