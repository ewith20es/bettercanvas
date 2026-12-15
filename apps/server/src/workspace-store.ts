import { createCipheriv, createDecipheriv, createHmac, randomBytes, scryptSync } from "node:crypto";
import postgres from "postgres";

// Both adapters use the same conditional writes. Revision 0 means no document.
// A stale browser can neither replace a newer row nor recreate a missing one.
const schema = `CREATE TABLE IF NOT EXISTS bettercanvas_workspace (
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL
)`;
const select = "SELECT revision, payload FROM bettercanvas_workspace WHERE id = $1";
const insert = `INSERT INTO bettercanvas_workspace (id, revision, payload)
  VALUES ($1, 1, $2) ON CONFLICT (id) DO NOTHING RETURNING revision`;
const update = `UPDATE bettercanvas_workspace SET revision = revision + 1, payload = $2
  WHERE id = $1 AND revision = $3 RETURNING revision`;

type Query = (sql: string, args: (string | number)[]) => Promise<Record<string, unknown>[]>;

export class WorkspaceStore {
  private readonly key: Buffer;
  constructor(secret: string, private query: Query, readonly close: () => Promise<void>) {
    this.key = scryptSync(secret, "bettercanvas:workspace:v1", 32);
  }

  private id(name: string) {
    return createHmac("sha256", this.key).update(name).digest("hex");
  }

  async read(name: string) {
    const id = this.id(name);
    const [row] = await this.query(select, [id]);
    if (!row) return null;
    const revision = Number(row.revision);
    const bytes = Buffer.from(String(row.payload), "base64");
    const cipher = createDecipheriv("aes-256-gcm", this.key, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from(`${id}:${revision}`));
    cipher.setAuthTag(bytes.subarray(12, 28));
    const data: unknown = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString());
    return { revision, data };
  }

  async write(name: string, expected: number, data: unknown) {
    const id = this.id(name);
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(`${id}:${expected + 1}`));
    const body = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
    const rows = expected === 0
      ? await this.query(insert, [id, payload])
      : await this.query(update, [id, payload, expected]);
    return rows.length === 1;
  }
}

export async function postgresStore(url: string, secret: string) {
  const host = new URL(url).hostname;
  const local = ["127.0.0.1", "[::1]", "localhost"].includes(host);
  const sql = postgres(url, {
    ssl: local ? undefined : "verify-full",
    max: 3, connect_timeout: 10, query_timeout: 15, idle_timeout: 20,
    onnotice: false,
  });
  try {
    await sql.unsafe(schema);
    return new WorkspaceStore(secret, (query, args) => sql.unsafe(query, args), () => sql.end());
  } catch (error) {
    await sql.end();
    throw error;
  }
}

// Only use a local file on a persistent machine. Render Free discards local files.
export async function sqliteStore(path: string, secret: string) {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path);
  db.exec(schema);
  return new WorkspaceStore(secret, async (query, args) =>
    db.prepare(query).all(Object.fromEntries(args.map((value, i) => [`$${i + 1}`, value]))),
    async () => db.close(),
  );
}
