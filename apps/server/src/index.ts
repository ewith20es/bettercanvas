import "dotenv/config";
import { buildApp } from "./app";
import { postgresStore, sqliteStore } from "./workspace-store";

const production = process.env.NODE_ENV === "production";
const canvasOrigin = (
  process.env.CANVAS_BASE_URL ?? "https://mcpsmd.instructure.com"
).replace(/\/$/, "");
if (canvasOrigin !== "https://mcpsmd.instructure.com")
  throw new Error(
    "This personal app is configured only for https://mcpsmd.instructure.com.",
  );
const studentvueProvider = process.env.STUDENTVUE_PROXY_PROVIDER ?? "gradedurian";
if (!["gradedurian", "private", "mobile"].includes(studentvueProvider))
  throw new Error("STUDENTVUE_PROXY_PROVIDER must be gradedurian, private, or mobile.");
const secret = process.env.APP_SECRET || process.env.GRADEBOOK_SECRET;
const password = process.env.APP_PASSWORD;
const database = process.env.DATABASE_URL;
if (database && (!secret || secret.length < 32 || !password || password.length < 8))
  throw new Error("Cloud sync needs APP_PASSWORD (8+ characters) and a stable APP_SECRET (32+ characters).");
async function openStore() {
  try {
    if (database) return await postgresStore(database, secret!);
    if (!production && password && password.length >= 8) {
      // Node 22.12 still gates the local adapter behind --experimental-sqlite.
      if (!process.getBuiltinModule("node:sqlite")) return;
      return await sqliteStore(".bettercanvas.sqlite", secret && secret.length >= 32 ? secret : password);
    }
  } catch {
    throw new Error("Unable to open Better Canvas storage. Check database connectivity, permissions and configuration.");
  }
}
const store = await openStore();
const app = await buildApp({
  store,
  studentvueProvider: studentvueProvider as "gradedurian" | "private" | "mobile",
  production,
  canvasOrigin,
  token: process.env.CANVAS_ACCESS_TOKEN,
  password,
  // GRADEBOOK_SECRET is the earlier name for APP_SECRET and still works.
  secret,
  studentvueRelay: process.env.STUDENTVUE_PROXY_PROVIDER === "private" ? {
    url: process.env.STUDENTVUE_RELAY_URL,
    token: process.env.STUDENTVUE_RELAY_TOKEN,
  } : { provider: "gradedurian" },
  origin:
    process.env.APP_ORIGIN ||
    process.env.RENDER_EXTERNAL_URL ||
    "http://127.0.0.1:5173",
});
const address = await app.listen({
  port: Number(process.env.PORT ?? 3001),
  host: production ? "0.0.0.0" : "127.0.0.1",
});
console.log(
  `Better Canvas API ready at ${address} (workspace storage ${store ? "enabled" : "disabled"}).`,
);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
