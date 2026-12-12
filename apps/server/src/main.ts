// Entry point. Render sets PORT and RENDER_GIT_COMMIT; locally it serves on 3000 as "dev".
import { createServer } from "./server.ts";

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? "0.0.0.0";
const version = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? "dev";

const server = createServer({ version });
server.listen(port, host, () => console.log(`najdorf ${version} listening on http://${host}:${port}`));

// Render sends SIGTERM before replacing an instance: stop taking requests and exit cleanly.
process.on("SIGTERM", () => server.close(() => process.exit(0)));
