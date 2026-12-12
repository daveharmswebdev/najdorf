// The placeholder server (#4): Render's health check and a page showing the live version.
// No criterion yet; slice 1 replaces the page with the game.
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server.ts";

let close: (() => Promise<void>) | undefined;

async function start(version: string): Promise<string> {
  const server = createServer({ version });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  close = () => new Promise((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await close?.();
  close = undefined;
});

describe("placeholder server", () => {
  it("answers the health check with ok and the running version", async () => {
    const base = await start("abc1234");
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(await res.json()).toEqual({ ok: true, version: "abc1234" });
  });

  it("serves a page saying the app is being rebuilt, with the version", async () => {
    const base = await start("abc1234");
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/html/);
    const html = await res.text();
    expect(html).toContain("Najdorf");
    expect(html).toContain("being rebuilt");
    expect(html).toContain("abc1234");
  });

  it("escapes the version in the page", async () => {
    const base = await start("<script>x</script>");
    const html = await (await fetch(`${base}/`)).text();
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("answers 404 for anything else, and 405 for a non-GET", async () => {
    const base = await start("abc1234");
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/api/health`, { method: "POST" })).status).toBe(405);
  });
});
