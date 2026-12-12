// Entry point. Render sets PORT and RENDER_GIT_COMMIT; locally it serves on 3000 as "dev".
import { createEngine } from "@najdorf/engine";
import { createGames } from "./games.ts";
import { createServer } from "./server.ts";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";
const version = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? "dev";

const games = createGames({ createEngine: () => createEngine() });
const server = createServer({ version, games });
server.listen(port, host, () => console.log(`najdorf ${version} listening on http://${host}:${port}`));

// Render sends SIGTERM before replacing an instance: stop taking requests, close every engine, exit cleanly.
process.on("SIGTERM", () => {
  const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
  void Promise.all([stopped, games.closeAll()]).finally(() => process.exit(0));
});
