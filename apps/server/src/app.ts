import Fastify, { type FastifyReply } from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import staticFiles from "@fastify/static";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { demoSnapshot } from "../../../packages/domain/src/demo";
import type { Snapshot } from "../../../packages/domain/src";
import { CanvasClient, CanvasError } from "./canvas";
import { registerGradebook, type SynergyFactory } from "./gradebook-routes";
import { rememberKey } from "./remember";
import { sessionAge, SessionStore } from "./sessions";
import { registerWorkspace } from "./workspace-routes";
import type { WorkspaceStore } from "./workspace-store";
import { StudentVueMobileClient } from "./studentvue-mobile";
import { SynergyClient, SynergyError, type SynergyRelay, type GradebookClient } from "./synergy";

export type Config = {
  origin: string;
  canvasOrigin: string;
  token?: string;
  store?: WorkspaceStore;
  password?: string;
  /** Optional extra key material (32+ chars) for sessions and saved sign-ins. */
  secret?: string;
  studentvueProvider?: "gradedurian" | "private" | "mobile";
  studentvueRelay?: SynergyRelay;
  production: boolean;
};
export async function buildApp(
  config: Config,
  client?: Pick<CanvasClient, "sync"> & Partial<Pick<CanvasClient, "instructions">>,
  synergyFactory?: SynergyFactory,
  webFactory?: (cookie: string) => GradebookClient,
) {
  if ((config.token || config.store) && (!config.password || config.password.length < 8))
    throw new Error(
      "Set APP_PASSWORD to a separate passphrase of at least 8 characters before connecting Canvas.",
    );
  const origin = new URL(config.origin);
  if (config.production && origin.protocol !== "https:")
    throw new Error("Production APP_ORIGIN must be your exact HTTPS app URL.");
  // In production (Render) requests arrive through a proxy, so without this
  // every visitor shares the proxy's address and one person's wrong guesses
  // lock everyone out of login. Trust only the nearest hop: the client address
  // comes from the last X-Forwarded-For entry, which that proxy writes itself,
  // so a visitor cannot spoof a fresh address by sending their own header.
  const app = Fastify({
    logger: false,
    bodyLimit: 8192,
    trustProxy: config.production ? (_address, hop) => hop === 0 : false,
  });
  // Register before routes/plugins: Fastify captures the handler on each route.
  app.setErrorHandler((error, _req, reply) => {
    const code =
      error &&
      typeof error === "object" &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
        ? error.statusCode
        : 500;
    reply.code(code).send({
      error:
        error instanceof SynergyError
          ? error.message
          : code === 429
            ? "Too many attempts. Please wait before trying again."
            : "The request could not be completed. Please try again.",
    });
  });
  await app.register(cookie);
  await app.register(helmet, {
    contentSecurityPolicy: config.production
      ? {
          directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:"],
            fontSrc: ["'self'"],
            connectSrc: ["'self'"],
            objectSrc: ["'none'"],
            frameAncestors: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
          },
        }
      : false,
  });
  await app.register(rateLimit, { global: false });
  const passwordSalt = randomBytes(16),
    passwordHash = config.password
      ? scryptSync(config.password, passwordSalt, 64)
      : null;
  const secret =
    config.secret && config.secret.length >= 32 ? config.secret : undefined;
  const sessions = config.password
    ? new SessionStore(config.password, secret)
    : null;
  const validSession = (value?: string) =>
    !passwordHash || !!sessions?.verify(value);
  const sessionCookie = (reply: FastifyReply, token: string) =>
    reply.setCookie("bc_session", token, {
      httpOnly: true,
      secure: config.production,
      sameSite: "strict",
      path: "/",
      maxAge: sessionAge / 1000,
    });
  let connected = !!config.token;
  let live =
    client ?? new CanvasClient(config.canvasOrigin, config.token ?? "");
  let snapshot: Snapshot | undefined,
    inflight: Promise<Snapshot> | null = null,
    lastAttempt = 0;
  app.addHook("onRequest", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    reply.header("Cache-Control", "no-store, private");
    if (
      !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
      req.headers.origin !== origin.origin
    ) {
      return reply
        .code(403)
        .send({ error: "Request origin was not accepted." });
    }
    const publicPath = req.url.split("?")[0];
    if (
      !["/api/health", "/api/bootstrap", "/api/login"].includes(publicPath) &&
      !validSession(req.cookies.bc_session)
    ) {
      return reply.code(401).send({ error: "Sign in to view your workspace." });
    }
  });
  if (config.store) {
    await registerWorkspace(app, config.store, config.canvasOrigin, config.token, () => snapshot, validSession, (client) => {
      live = client;
      connected = true;
      snapshot = undefined;
      inflight = null;
      lastAttempt = 0;
    });
  }
  const gradebook = registerGradebook(app, {
    enabled: (config.password?.length ?? 0) >= 8,
    session: (token) => sessions?.verify(token)?.id ?? null,
    revoked: (id) => !!sessions?.isRevoked(id),
    factory: synergyFactory ?? ((u, p) => config.studentvueProvider === "mobile"
      ? new StudentVueMobileClient(u, p)
      : new SynergyClient(u, p, fetch, config.studentvueProvider === "private"
        ? (config.studentvueRelay ?? {}) : { provider: "gradedurian" })),
    rememberKey: rememberKey(secret, config.password),
    secure: config.production,
    webFactory,
  });
  app.get("/api/health", async () => ({ ok: true }));
  app.get("/api/bootstrap", async (req, reply) => {
    // Opening the app keeps a signed-in device signed in for another 30 days.
    const session = sessions?.verify(req.cookies.bc_session);
    if (session && sessions!.shouldRenew(session))
      sessionCookie(reply, sessions!.issue(session.id).token);
    return {
      authenticated: validSession(req.cookies.bc_session),
      requiresLogin: !!passwordHash,
      demo: !connected,
      cloud: !!session && !!config.store,
    };
  });
  app.post(
    "/api/login",
    { config: { rateLimit: { max: 5, timeWindow: "15 minutes" } } },
    async (req, reply) => {
      const value = (req.body as { password?: unknown } | null)?.password;
      if (
        !passwordHash ||
        typeof value !== "string" ||
        value.length > 1024 ||
        !timingSafeEqual(scryptSync(value, passwordSalt, 64), passwordHash)
      ) {
        return reply
          .code(401)
          .send({ error: "That passphrase was not accepted." });
      }
      const previous = sessions!.verify(req.cookies.bc_session);
      if (previous) {
        gradebook.forget(previous.id);
        sessions!.revoke(previous);
      }
      sessionCookie(reply, sessions!.issue().token);
      return { ok: true };
    },
  );
  app.post("/api/logout", async (req, reply) => {
    const session = sessions?.verify(req.cookies.bc_session);
    if (session) {
      gradebook.forget(session.id);
      sessions!.revoke(session);
    }
    // Signing out of Better Canvas also forgets the saved StudentVUE sign-in.
    gradebook.forgetLogin(reply);
    reply.clearCookie("bc_session", { path: "/" });
    return { ok: true };
  });
  app.get(
    "/api/snapshot",
    async () => snapshot ?? (!connected ? demoSnapshot() : null),
  );
  app.get<{ Params: { courseId: string; assignmentId: string } }>(
    "/api/courses/:courseId/assignments/:assignmentId/instructions",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      if (!connected || !live.instructions)
        return reply.code(404).send({ error: "Live assignment instructions are unavailable." });
      try {
        const { courseId, assignmentId } = req.params;
        return { text: await live.instructions(courseId, assignmentId) };
      } catch (e) {
        if (e instanceof CanvasError) return reply.code(e.status).send({ error: e.message });
        return reply.code(502).send({ error: "Unable to read the instructions from Canvas." });
      }
    },
  );
  app.post(
    "/api/sync",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (_req, reply) => {
      if (!connected) return demoSnapshot();
      if (!inflight) {
        if (snapshot && Date.now() - lastAttempt < 15000) return snapshot;
        lastAttempt = Date.now();
        inflight = live.sync(snapshot);
      }
      const request = inflight;
      const source = live;
      try {
        const next = await request;
        if (source !== live)
          return reply.code(409).send({ error: "Your Canvas key changed. Refresh again." });
        snapshot = next;
        return snapshot;
      } finally {
        if (request === inflight) inflight = null;
      }
    },
  );
  const root = resolve("dist/web");
  if (existsSync(root)) {
    await app.register(staticFiles, {
      root,
      prefix: "/",
      setHeaders(res, path) {
        if (path.endsWith("sw.js") || path.endsWith("index.html"))
          res.header("Cache-Control", "no-cache");
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/") || !["GET", "HEAD"].includes(req.method))
        return reply.code(404).send({ error: "Not found" });
      return reply.sendFile("index.html");
    });
  }
  return app;
}
