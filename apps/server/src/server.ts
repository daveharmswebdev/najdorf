// The placeholder server (#4): what the Render URL shows until slice 1 brings the game.
// GET /api/health is Render's health check; GET / is a plain page with the running version.
import { createServer as createHttpServer, type Server } from "node:http";

export interface ServerOptions {
  /** The running version: the deployed commit, or "dev" locally. */
  version: string;
}

const escape = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function page(version: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Najdorf</title>
<style>
  body { font: 18px/1.5 system-ui, sans-serif; max-width: 36rem; margin: 15vh auto; padding: 0 1.5rem; color: #222; }
  h1 { font-size: 2rem; margin: 0 0 .5rem; }
  p.version { color: #666; font-size: .9rem; }
</style>
</head>
<body>
<h1>Najdorf</h1>
<p>The chess tutor is being rebuilt, one promise at a time. The first playable game arrives here soon.</p>
<p class="version">Version ${escape(version)}</p>
</body>
</html>
`;
}

export function createServer({ version }: ServerOptions): Server {
  return createHttpServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path !== "/" && path !== "/api/health") {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found\n");
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" }).end("Method not allowed\n");
      return;
    }
    if (path === "/api/health") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ ok: true, version }));
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(version));
  });
}
