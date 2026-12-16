import { randomBytes } from "node:crypto";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { buildApp } from "../apps/server/src/app";
import { sqliteStore } from "../apps/server/src/workspace-store";
import { demoSnapshot } from "../packages/domain/src/demo";
import { sharedDefaults } from "../apps/web/src/data";

const random = () => randomBytes(32).toString("hex");
const origin = "https://example.test";
const canvasOrigin = "https://mcpsmd.instructure.com";
const config = {
  origin,
  production: true,
  canvasOrigin,
  password: random(),
  secret: random(),
  token: random(),
};
const account = canvasOrigin + ":41";
const sample = {
  ...demoSnapshot(),
  demo: false,
  account: { origin: canvasOrigin, id: "41", name: "Student" },
};
const client = { sync: async () => sample };
const task = {
  id: "task-1",
  name: "Chemistry notes",
  courseId: "3",
  date: "2026-12-20",
  time: "17:00",
  endTime: "18:30",
  done: true,
};
const preferences = {
  ...sharedDefaults,
  tasks: [task],
  hidden: ["1"],
  hiddenAssignments: ["2:34"],
  submittedInPerson: ["4:56"],
  gradebookView: "table",
  coursePeriods: { "12": 1 },
  bells: {
    school: "custom",
    day: "custom",
    date: "",
    custom: [{ period: 1, start: 480, end: 530 }],
  },
};
const pending: Awaited<ReturnType<typeof buildApp>>[] = [];
let dir: string | undefined;
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const app of pending.splice(0)) await app.close();
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});
async function setup(path = ":memory:", options = config, fake = client) {
  const store = await sqliteStore(path, options.secret);
  const app = await buildApp({ ...options, store }, fake);
  pending.push(app);
  const login = async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/login",
      headers: { origin },
      payload: { password: options.password },
    });
    expect(res.statusCode).toBe(200);
    return { origin, cookie: String(res.headers["set-cookie"]).split(";")[0] };
  };
  const headers = await login();
  const post = (url: string, payload: object = {}, auth = headers) =>
    app.inject({ method: "POST", url: "/api/" + url, headers: auth, payload });
  return { app, headers, post, login };
}
it("requires a password, a live matching Canvas identity, a valid session and the correct origin", async () => {
  const store = await sqliteStore(":memory:", random());
  await expect(buildApp({ ...config, password: undefined, store })).rejects.toThrow("APP_PASSWORD");
  await store.close();
  const { app, headers, post } = await setup();
  expect((await app.inject("/api/bootstrap")).json().cloud).toBe(false);
  expect((await app.inject({ url: "/api/bootstrap", headers })).json().cloud).toBe(true);
  for (const route of ["preferences", "canvas-key"]) {
    expect((await post(route, {}, { origin, cookie: "" })).statusCode).toBe(401);
    expect(
      (await post(route, {}, { ...headers, origin: "https://another.example" })).statusCode,
    ).toBe(403);
  }
  const first = { revision: 0, account, preferences };
  expect((await post("preferences", first)).statusCode).toBe(409);
  await post("sync");
  expect((await post("preferences", { ...first, account: canvasOrigin + ":42" })).statusCode).toBe(
    409,
  );
  await post("logout");
  expect((await post("preferences", first)).statusCode).toBe(401);
  const demo = await setup(":memory:", { ...config, token: "" });
  await demo.post("sync");
  expect(
    (await demo.post("preferences", { ...first, account: canvasOrigin + ":demo" })).statusCode,
  ).toBe(409);
  const unverified = await setup(":memory:", config, {
    sync: async () => ({ ...sample, account: { ...sample.account, id: "unverified" } }),
  });
  await unverified.post("sync");
  expect(
    (await unverified.post("preferences", { ...first, account: canvasOrigin + ":unverified" }))
      .statusCode,
  ).toBe(409);
});
it("persists encrypted workspace state across logins and restarts and rejects stale writes atomically", async () => {
  dir = await mkdtemp(join(tmpdir(), "bc-sync-"));
  const path = join(dir, "test.sqlite");
  const { app, post, login } = await setup(path);
  const other = await login();
  await post("sync");
  const poll = { revision: 0, account };
  expect((await post("preferences", poll)).json()).toEqual({ revision: 0 });
  const first = await post("preferences", { ...poll, preferences });
  expect(first.statusCode).toBe(200);
  expect(first.headers["cache-control"]).toContain("no-store");
  expect(first.json()).toEqual({ revision: 1 });
  const second = await post("preferences", { ...poll, preferences: sharedDefaults }, other);
  expect(second.json()).toEqual({ revision: 1, preferences });
  expect((await post("preferences", { account, revision: 1 })).json()).toEqual({ revision: 1 });
  const saves = await Promise.all(
    ["light", "dark"].map((theme) =>
      post("preferences", { account, revision: 1, preferences: { ...preferences, theme } }),
    ),
  );
  const winner = saves.findIndex((r) => !r.json().preferences);
  expect(winner).toBeGreaterThanOrEqual(0);
  const latest = { revision: 2, preferences: { ...preferences, theme: ["light", "dark"][winner] } };
  expect(saves[1 - winner].json()).toEqual(latest);
  await post("logout");
  await app.close();
  const raw = await readFile(path);
  expect(raw.includes(task.name)).toBe(false);
  expect(raw.includes(account)).toBe(false);
  const reopened = await setup(path);
  await reopened.post("sync");
  expect((await reopened.post("preferences", poll)).json()).toEqual(latest);
  expect((await reopened.post("preferences", { ...poll, revision: 99 })).statusCode).toBe(412);
});
it("isolates accounts and copies, while an app password change keeps the same owner's data", async () => {
  dir = await mkdtemp(join(tmpdir(), "bc-owner-"));
  const path = join(dir, "test.sqlite");
  const original = await setup(path);
  await original.post("sync");
  const poll = { account, revision: 0 };
  expect((await original.post("preferences", { ...poll, preferences })).json()).toEqual({
    revision: 1,
  });
  await original.app.close();

  const other = await setup(
    path,
    { ...config, token: random() },
    {
      sync: async () => ({ ...sample, account: { ...sample.account, id: "42" } }),
    },
  );
  await other.post("sync");
  expect((await other.post("preferences", poll)).statusCode).toBe(409);
  expect(
    (await other.post("preferences", { ...poll, account: canvasOrigin + ":42" })).json(),
  ).toEqual({ revision: 0 });
  await other.app.close();

  const separate = await setup(path, { ...config, secret: random() });
  await separate.post("sync");
  expect((await separate.post("preferences", poll)).json()).toEqual({ revision: 0 });
  await separate.app.close();

  const owner = await setup(path, { ...config, password: random() });
  await owner.post("sync");
  expect((await owner.post("preferences", poll, original.headers)).statusCode).toBe(401);
  expect((await owner.post("preferences", poll)).json()).toEqual({ revision: 1, preferences });
});

it("only accepts bounded workspace fields and valid schedules", async () => {
  const { post } = await setup();
  await post("sync");
  for (const invalid of [
    { token: random() },
    { offline: true },
    { grades: [] },
    { zone: "unknown" },
    { colors: { "1": "invalid" } },
    { hiddenAssignments: ["2:bad"] },
    { tasks: [task, task] },
    { tasks: [{ ...task, time: "25:00" }] },
    { tasks: [{ ...task, time: undefined }] },
    { tasks: [{ ...task, endTime: "16:30" }] },
    { tasks: [{ ...task, date: "2026-02-30" }] },
    { tasks: [{ ...task, password: random() }] },
    { bells: { ...preferences.bells, custom: [{ period: 1, start: 200, end: 100 }] } },
  ]) {
    const res = await post("preferences", {
      account,
      revision: 0,
      preferences: { ...preferences, ...invalid },
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).not.toContain(task.name);
  }
  const big = await post("preferences", { account, revision: 0, extra: "x".repeat(512 * 1024) });
  expect(big.statusCode).toBe(413);
  expect((await post("preferences", { account, revision: 0 })).json()).toEqual({ revision: 0 });
});
it("verifies and encrypts a replacement key, never returns it, and respects host key changes", async () => {
  dir = await mkdtemp(join(tmpdir(), "bc-key-"));
  const path = join(dir, "test.sqlite");
  const { app, post, headers } = await setup(path);
  await post("sync");
  const token = random();
  let accepted = false,
    id = 41;
  const fetcher = vi.fn(async (url: URL, options: RequestInit) => {
    expect(url.origin).toBe(canvasOrigin);
    expect(options.redirect).toBe("error");
    expect((options.headers as Record<string, string>).Authorization === "Bearer " + token).toBe(
      true,
    );
    return accepted
      ? Response.json(url.pathname.endsWith("/profile") ? { id, name: "Example" } : [])
      : new Response(null, { status: 401 });
  });
  vi.stubGlobal("fetch", fetcher);
  const rejected = await post("canvas-key", { token });
  expect(rejected.statusCode).toBe(400);
  expect(rejected.body.includes(token)).toBe(false);
  accepted = true;
  id = 42;
  expect((await post("canvas-key", { token })).statusCode).toBe(409);
  id = 41;
  expect((await post("canvas-key", { token })).json()).toEqual({ ok: true });
  expect((await app.inject({ url: "/api/snapshot", headers })).json()).toBeNull();
  for (const url of ["bootstrap", "snapshot", "canvas-key"]) {
    const response = await app.inject({ url: "/api/" + url, headers });
    expect(response.body.includes(token)).toBe(false);
    if (url === "canvas-key") expect(response.statusCode).toBe(404);
  }
  await app.close();
  expect((await readFile(path)).includes(token)).toBe(false);
  const reopened = await setup(path);
  const sync = await reopened.post("sync");
  expect(sync.json().account.id).toBe("41");
  expect(sync.json().courses).toEqual([]);
  expect(sync.body.includes(token)).toBe(false);
  expect((await reopened.post("preferences", { account, revision: 0 })).body.includes(token)).toBe(
    false,
  );
  await reopened.app.close();
  const changed = await setup(path, { ...config, token: random() });
  expect((await changed.post("sync")).json().courses.length).toBeGreaterThan(0);
});

it("connects a private copy from demo mode and reloads its encrypted key without a hosting token", async () => {
  dir = await mkdtemp(join(tmpdir(), "bc-first-key-"));
  const path = join(dir, "test.sqlite");
  const empty = { ...config, token: "" };
  const first = await setup(path, empty);
  expect((await first.post("sync")).json().demo).toBe(true);
  vi.stubGlobal("fetch", async (url: URL) =>
    Response.json(url.pathname.endsWith("/profile") ? { id: 41, name: "Example" } : []),
  );
  expect((await first.post("canvas-key", { token: random() })).json()).toEqual({ ok: true });
  expect((await first.post("sync")).json()).toMatchObject({ demo: false, account: { id: "41" } });
  expect((await first.post("preferences", { account, revision: 0 })).json()).toEqual({
    revision: 0,
  });
  await first.app.close();
  const second = await setup(path, empty);
  expect((await second.post("sync")).json()).toMatchObject({ demo: false, account: { id: "41" } });
});

it("does not activate a key when the session signs out during verification", async () => {
  const { app, post } = await setup();
  await post("sync");
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const checking = new Promise<void>((resolve) => {
    started = resolve;
  });
  vi.stubGlobal("fetch", async () => {
    started();
    await wait;
    return Response.json({ id: 41, name: "Example" });
  });
  const saving = post("canvas-key", { token: random() });
  await checking;
  await post("logout");
  release();
  expect((await saving).statusCode).toBe(401);
  expect((await app.inject("/api/bootstrap")).json().authenticated).toBe(false);
});
