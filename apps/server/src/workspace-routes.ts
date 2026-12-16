import { createHash } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { preferenceSchema } from "../../../packages/domain/src/preferences";
import type { Snapshot } from "../../../packages/domain/src";
import { CanvasClient, CanvasError } from "./canvas";
import type { WorkspaceStore } from "./workspace-store";

const syncBody = z.strictObject({
  account: z.string().max(200),
  revision: z.int().nonnegative().max(2147483647),
  preferences: preferenceSchema.optional(),
});
const keyBody = z.strictObject({
  token: z
    .string()
    .trim()
    .min(1)
    .max(2048)
    .regex(/^[!-~]+$/),
});
const savedKey = keyBody.extend({ accountId: z.string(), environment: z.string() });

export async function registerWorkspace(
  app: FastifyInstance,
  store: WorkspaceStore,
  origin: string,
  environmentToken: string | undefined,
  snapshot: () => Snapshot | undefined,
  validSession: (token?: string) => boolean,
  activate: (client: CanvasClient) => void,
) {
  app.addHook("onClose", () => store.close());
  // Replacing the host's environment variable must still override an in-app
  // replacement. Never duplicate the hosting token in the preferences database.
  const environment = createHash("sha256")
    .update(environmentToken ?? "")
    .digest("hex");
  const keyName = `canvas-key:${origin}`;
  const stored = await store.read(keyName);
  let keyRevision = stored?.revision ?? 0;
  const saved = stored && savedKey.parse(stored.data);
  let accountId: string | undefined;
  if (saved && saved.environment === environment) {
    accountId = saved.accountId;
    activate(new CanvasClient(origin, saved.token));
  }

  // This route only accepts a replacement. No endpoint reads a key back out.
  app.post(
    "/api/canvas-key",
    {
      config: { rateLimit: { max: 5, timeWindow: "15 minutes" } },
    },
    async (req, reply) => {
      const input = keyBody.safeParse(req.body);
      if (!input.success)
        return reply.code(400).send({ error: "Enter a valid Canvas access token." });
      const expected = keyRevision;
      const client = new CanvasClient(origin, input.data.token);
      let id: string;
      try {
        id = (await client.profile()).id;
      } catch (error) {
        if (error instanceof CanvasError && [401, 403].includes(error.status))
          return reply
            .code(400)
            .send({ error: "Canvas rejected that key. Check it and try again." });
        return reply
          .code(502)
          .send({ error: "Could not verify the key with Canvas. Try again later." });
      }
      // Verification may outlive the session that initiated it.
      if (!validSession(req.cookies.bc_session))
        return reply.code(401).send({ error: "Sign in again to save a Canvas key." });
      const current = accountId ?? snapshot()?.account.id;
      if (current && current !== "unverified" && current !== id)
        return reply.code(409).send({ error: "Use a key for the same Canvas account." });
      if (!(await store.write(keyName, expected, { ...input.data, environment, accountId: id })))
        return reply
          .code(409)
          .send({ error: "The key changed while you were saving. Refresh and try again." });
      keyRevision = expected + 1;
      accountId = id;
      activate(client);
      return { ok: true };
    },
  );

  app.post(
    "/api/preferences",
    {
      bodyLimit: 512 * 1024,
      config: { rateLimit: { max: 150, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      const data = snapshot();
      if (!data || data.demo || data.account.id === "unverified" || data.account.origin !== origin)
        return reply.code(409).send({ error: "Refresh Canvas to verify your account first." });
      const parsed = syncBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: "Invalid workspace data." });
      const { account, revision, preferences } = parsed.data;
      // The browser must match the active identity and cannot select another row.
      const owner = `${origin}:${data.account.id}`;
      if (account !== owner)
        return reply.code(409).send({ error: "Canvas account changed. Refresh your workspace." });
      const name = `preferences:${owner}`;
      if (preferences && (await store.write(name, revision, preferences)))
        return { revision: revision + 1 };
      const current = await store.read(name, revision);
      const latest = current?.revision ?? 0;
      if (latest < revision || (preferences && latest === revision))
        return reply.code(412).send({ error: "Could not confirm the latest saved version." });
      if (!current || latest === revision) return { revision: latest };
      return { revision: latest, preferences: preferenceSchema.parse(current.data) };
    },
  );
}
