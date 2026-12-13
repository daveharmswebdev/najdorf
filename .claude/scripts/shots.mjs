// Usage: node .claude/scripts/shots.mjs <base-url> <game-id> <out-dir> (from /land step 5; written in #31).
// Screenshots of the running app with headless Chrome over the DevTools protocol: each page at 1440
// and 320 px, light and dark; prints document.documentElement.scrollWidth and the squares' sizes.
import { spawn } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
const [base, gameId, outDir] = process.argv.slice(2);
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const profile = mkdtempSync(`${outDir}/../chrome-`);
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9333", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 50; i++) {
  try {
    const list = await (await fetch("http://127.0.0.1:9333/json")).json();
    const page = list.find((t) => t.type === "page");
    if (page) { ws = new WebSocket(page.webSocketDebuggerUrl); break; }
  } catch {}
  await sleep(200);
}
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true })).result?.result?.value;
await send("Page.enable");
const pages = [["game", `/games/${gameId}`], ["new", "/"], ["saved", "/games"], ["promises", "/promises"]];
let failed = false;
for (const [name, path] of pages) {
  for (const width of [1440, 320]) {
    for (const scheme of ["light", "dark"]) {
      await send("Emulation.setDeviceMetricsOverride", { width, height: width === 320 ? 640 : 1000, deviceScaleFactor: width === 320 ? 2 : 1, mobile: width === 320 });
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      await send("Page.navigate", { url: base + path });
      // Wait until the page has drawn: the board has its squares (game pages) or the document is complete.
      for (let i = 0; i < 50; i++) {
        const ready = await evaluate(`document.readyState === "complete" && (!document.getElementById("board") || document.querySelectorAll("#board .square").length === 64) && !/Reconnecting|Starting/.test(document.getElementById("message")?.textContent ?? "")`);
        if (ready) break;
        await sleep(100);
      }
      await sleep(300);
      const facts = await evaluate(`JSON.stringify({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth, heading: document.getElementById("headline")?.textContent, message: document.getElementById("message")?.textContent ?? null, squares: [...new Set([...document.querySelectorAll("#board .square")].map((s) => { const r = s.getBoundingClientRect(); return Math.round(r.width * 10) / 10 + "x" + Math.round(r.height * 10) / 10; }))] })`);
      const f = JSON.parse(facts);
      const ok = f.scrollWidth <= width;
      if (!ok) failed = true;
      console.log(`${name} ${width} ${scheme}: scrollWidth ${f.scrollWidth} <= ${width} ${ok ? "ok" : "OVERFLOW"}; squares ${f.squares.join(",") || "-"}; heading "${f.heading}"; message "${f.message}"`);
      const height = await evaluate("document.documentElement.scrollHeight");
      const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
      writeFileSync(`${outDir}/${name}-${width}-${scheme}.png`, Buffer.from(shot.result.data, "base64"));
    }
  }
}
ws.close();
chrome.kill();
process.exit(failed ? 1 : 0);
