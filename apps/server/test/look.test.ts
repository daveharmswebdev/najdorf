// The look (NFR-19): one set of named colour tokens in app.css, light and dark, carried over from the
// old chess tutor's modern edition; no stray colours; contrast computed from the tokens; visible focus.
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGames } from "../src/games.ts";
import { createServer } from "../src/server.ts";
import { FakeEngines } from "./fake-engine.ts";
import {
  pairContrast,
  readTokens,
  splitStylesheet,
  strayColoursInHtml,
  strayColoursInScript,
  strayColoursInStylesheet,
  type Kind,
  type Theme,
  combinations,
  ringsUnderTints,
  strayColoursInOtherStylesheet,
  TOKENS_END,
  ancestorClasses,
  backgroundStacks,
} from "./look.ts";

const file = (rel: string): string => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");
const CSS = file("public/app.css");
// Every file that can put a colour on the pages, found by listing, so a new one is checked too.
const inDir = (dir: string, ext: string): string[] =>
  readdirSync(new URL(`../${dir}/`, import.meta.url))
    .filter((f) => f.endsWith(ext) && !f.endsWith(".d.ts"))
    .sort()
    .map((f) => `${dir}/${f}`);
const STYLESHEETS = inDir("public", ".css");
const SCRIPTS = inDir("public", ".js");
/** Server sources that write HTML (a page, a fragment, or a style). */
const emitsHtml = (src: string): boolean => /<(?:!DOCTYPE|html|head|body|main|div|p|span|section|table|tr|td|ul|ol|li|a|h[1-6]|style|meta|svg)\b/i.test(src);
const PAGE_SOURCES = inDir("src", ".ts").filter((f) => emitsHtml(file(f)));

let base = "";
let close: () => Promise<void> = async () => {};
beforeAll(async () => {
  const games = createGames({ createEngine: new FakeEngines().factory });
  const server = createServer({ version: "abc1234", games });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = async () => {
    await games.closeAll();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
});
afterAll(() => close());

const PAGES = ["/", "/games/abcdefabcdef", "/games", "/promises"];
const served = async (path: string): Promise<string> => {
  const res = await fetch(`${base}${path}`);
  expect(res.status, path).toBe(200);
  return res.text();
};

describe("NFR-19.a: every colour is a named token", () => {
  it("[NFR-19.a] the files checked are found by listing: every stylesheet and script in public/ and every server source that writes HTML", () => {
    expect(STYLESHEETS).toContain("public/app.css");
    expect(SCRIPTS).toEqual(expect.arrayContaining(["public/app.js", "public/board.js"]));
    expect(PAGE_SOURCES).toEqual(expect.arrayContaining(["src/server.ts", "src/promises.ts"]));
    expect(PAGE_SOURCES).not.toContain("src/material.ts");
  });

  it("[NFR-19.a] app.css alone holds the tokens block; any other stylesheet holds no tokens block and no colour literal", () => {
    for (const sheet of STYLESHEETS.filter((f) => f !== "public/app.css")) expect(strayColoursInOtherStylesheet(file(sheet)), sheet).toEqual([]);
    expect(strayColoursInOtherStylesheet(".x { color: var(--text); }")).toEqual([]);
    expect(strayColoursInOtherStylesheet(".x { color: tomato; border: 1px solid #ccc; }")).toEqual(["tomato", "#ccc"]);
    expect(() => strayColoursInOtherStylesheet(CSS)).toThrow(/only app.css/);
  });

  it("[NFR-19.a] the stylesheet has one tokens block and no colour literal outside it", async () => {
    expect(strayColoursInStylesheet(CSS)).toEqual([]);
    // The stylesheet the server serves is that file.
    expect(await served("/app.css")).toBe(CSS);
  });

  it("[NFR-19.a] the pages' HTML (as served and in its source) has no inline style, <style> or colour attribute with a colour literal", async () => {
    for (const path of PAGES) expect(strayColoursInHtml(await served(path)), path).toEqual([]);
    for (const src of PAGE_SOURCES) expect(strayColoursInHtml(file(src)), src).toEqual([]);
  });

  it("[NFR-19.a] the client scripts, which draw the board's squares and highlights, write no colour literal", () => {
    for (const src of SCRIPTS) expect(strayColoursInScript(file(src)), src).toEqual([]);
  });

  it("[NFR-19.a] the piece drawings colour every fill and stroke with a piece token, and a stray colour in a piece's markup fails the check", async () => {
    expect(SCRIPTS).toContain("public/pieces.js");
    const src = file("public/pieces.js");
    const { PIECES } = await import("../public/pieces.js");
    expect(Object.keys(PIECES).sort()).toEqual([..."BKNPQRbknpqr"].sort());
    for (const [piece, svg] of Object.entries(PIECES)) {
      expect(svg, piece).toMatch(/^<svg class="piece" viewBox="0 0 45 45" aria-hidden="true"/);
      const colours = new Set([...svg.matchAll(/(?:^|[;"\s])(?:fill|stroke)\s*:\s*([^;"]+)/g)].map((m) => m[1]!.trim()));
      colours.delete("none");
      expect([...colours].sort(), piece).toEqual(piece === piece.toUpperCase() ? ["var(--piece-black)", "var(--piece-white)"] : expect.arrayContaining(["var(--piece-black)"]));
      for (const c of colours) expect(["var(--piece-black)", "var(--piece-white)"], piece).toContain(c);
    }
    expect(strayColoursInScript(src)).toEqual([]);
    // The old library's literal colours, put back in any form, fail the check.
    expect(strayColoursInScript(src.replace("stroke:var(--piece-black)", "stroke:#000000"))).toContain("#000000");
    expect(strayColoursInScript(src.replace("fill:var(--piece-white)", "fill:white"))).toContain("white");
    expect(strayColoursInScript(src.replace('<svg class="piece"', '<svg fill="#fff" class="piece"'))).toContain("#fff");
    expect(strayColoursInScript(src.replace("stroke:var(--piece-black)", "stroke:rgb(0, 0, 0)"))).toContain("rgb(");
  });

  it("[NFR-19.a] every stylesheet and script the server serves is a file this check reads, byte for byte", async () => {
    for (const f of [...STYLESHEETS, ...SCRIPTS]) expect(await served(f.slice("public".length)), f).toBe(file(f));
    // Nothing else under public/ is served: the piece set's licence is kept beside it, not as a page asset.
    expect((await fetch(`${base}/pieces-LICENSE`)).status).toBe(404);
  });

  it("[NFR-19.a] the board's squares, highlights, edge and focus ring are drawn with board tokens", () => {
    const { rest } = splitStylesheet(CSS);
    const rule = (selector: string): string => {
      const at = rest.indexOf(`${selector} {`);
      expect(at, selector).toBeGreaterThanOrEqual(0);
      return rest.slice(at, rest.indexOf("}", at));
    };
    expect(rule(".square.light")).toContain("var(--board-light)");
    expect(rule(".square.dark")).toContain("var(--board-dark)");
    expect(rule(".square.dark")).toMatch(/background-image:\s*repeating-linear-gradient\(135deg, var\(--board-hatch\) 0 1px, transparent 1px 6px\)/);
    expect(rule(".square.light .coord")).toContain("var(--board-coord-light)");
    expect(rule(".square.dark .coord")).toContain("var(--board-coord-dark)");
    expect(rule(".square.last")).toMatch(/var\(--board-last-ring\)[\s\S]*var\(--board-last\)/);
    expect(rule(".square.selected")).toMatch(/var\(--board-selected-ring\)[\s\S]*var\(--board-selected-tint\)/);
    expect(rule("#board")).toContain("var(--board-edge)");
    expect(rule(".square:focus-visible")).toContain("var(--board-focus)");
  });

  it("[NFR-19.a] the tokens block holds only the :root custom properties, light and dark; a rule placed inside it fails the check", () => {
    const inside = CSS.replace(TOKENS_END, `.x { color: red; background: #fff; }\n${TOKENS_END}`);
    expect(() => strayColoursInStylesheet(inside)).toThrow(/tokens block/);
    const rootRule = CSS.replace("color-scheme: light dark;", "color-scheme: light dark;\n  color: #fff;");
    expect(() => strayColoursInStylesheet(rootRule)).toThrow(/tokens block/);
    const darkRule = CSS.replace(TOKENS_END, `@media (prefers-color-scheme: dark) { body { background: black; } }\n${TOKENS_END}`);
    expect(() => strayColoursInStylesheet(darkRule)).toThrow(/tokens block/);
  });

  it("[NFR-19.a] system colours and colour-changing filters count as stray colours", () => {
    expect(strayColoursInStylesheet(`${CSS}\n.x { color: CanvasText; background: Canvas; }`)).toEqual(["CanvasText", "Canvas"]);
    expect(strayColoursInStylesheet(`${CSS}\n.x { border-color: ButtonBorder; outline-color: Highlight; }`)).toEqual(["ButtonBorder", "Highlight"]);
    expect(strayColoursInStylesheet(`${CSS}\n.x:hover { filter: brightness(1.15); }`)).toEqual(["filter: brightness(1.15)"]);
    expect(strayColoursInStylesheet(`${CSS}\n.x { backdrop-filter: invert(1) hue-rotate(90deg); }`)).toEqual(["backdrop-filter: invert(1) hue-rotate(90deg)"]);
    expect(strayColoursInStylesheet(`${CSS}\n.x { transition: background .2s; filter: none; }`)).toEqual([]);
    expect(strayColoursInHtml(`<p style="color: GrayText">x</p>`)).toEqual(["GrayText"]);
  });

  it("[NFR-19.a] a script colour passed through a variable, Object.assign, a bracketed style property, or a theme-color meta tag is caught", () => {
    expect(strayColoursInScript(`const c = "red";\nel.style.color = c;`)).toEqual(expect.arrayContaining(["red", "style write: el.style.color = c"]));
    expect(strayColoursInScript(`const c = "#eedab5"; paint(c);`)).toEqual(["#eedab5"]);
    expect(strayColoursInScript(`const c = 'rgb(1, 2, 3)'; paint(c);`)).toEqual(["rgb(1, 2, 3)"]);
    expect(strayColoursInScript("const c = `ButtonFace`; paint(c);")).toEqual(["ButtonFace"]);
    expect(strayColoursInScript(`Object.assign(el.style, { background: "var(--board-light)" });`)).toEqual(["style write: Object.assign(el.style"]);
    expect(strayColoursInScript(`el.style["color"] = "var(--text)";`)).toEqual(["style write: el.style["]);
    expect(strayColoursInScript(`el.style.setProperty("color", pick);`)).toEqual(["style write: el.style.setProperty(\"color\", pick)"]);
    // The game's own words for the two sides are not colours unless written into a style.
    expect(strayColoursInScript(`if (game.color === "white") side = "black";`)).toEqual([]);
    expect(strayColoursInScript(`el.style.color = "var(--text)";`)).toEqual([]);
    expect(strayColoursInHtml(`<meta name="theme-color" content="#f7f4ec">`)).toEqual(["#f7f4ec"]);
    expect(strayColoursInHtml(`<meta content="#1a1916" name="theme-color" media="(prefers-color-scheme: dark)">`)).toEqual(["#1a1916"]);
  });

  it("[NFR-19.a] the check fails on a stray colour literal in a stylesheet, an inline style, a colour attribute or a script", () => {
    const [before, after] = [CSS.slice(0, CSS.indexOf("body {")), CSS.slice(CSS.indexOf("body {"))];
    expect(strayColoursInStylesheet(`${CSS}\n.x { color: #b00020; }`)).toEqual(["#b00020"]);
    expect(strayColoursInStylesheet(`${CSS}\n.x { box-shadow: 0 0 0 1px rgba(0, 0, 0, .5); }`)).toEqual(["rgba("]);
    expect(strayColoursInStylesheet(`${CSS}\n.x { border: 1px solid red; }`)).toEqual(["red"]);
    expect(strayColoursInStylesheet(`${before}.x { background: hsl(0 0% 50%); }\n${after}`)).toEqual(["hsl("]);
    expect(strayColoursInStylesheet(`${CSS}\n.x { color: var(--text); font-family: "Tan Sans", serif; }`)).toEqual([]);
    expect(() => strayColoursInStylesheet(".x { color: var(--text); }")).toThrow(/tokens block/);
    expect(strayColoursInHtml(`<p style="color: navy">x</p>`)).toEqual(["navy"]);
    expect(strayColoursInHtml(`<style>.x { background: #fff }</style>`)).toEqual(["#fff"]);
    expect(strayColoursInHtml(`<rect fill="#a3261e"/>`)).toEqual(["#a3261e"]);
    expect(strayColoursInHtml(`<p style="color: var(--text)">White to move</p>`)).toEqual([]);
    expect(strayColoursInScript(`cell.style.background = "gold";`)).toEqual(["gold"]);
    expect(strayColoursInScript(`cell.style.setProperty("--x", "#eedab5");`)).toEqual(["#eedab5"]);
    expect(strayColoursInScript(`const c = "rgb(1, 2, 3)";`)).toEqual(["rgb(1, 2, 3)"]);
    expect(strayColoursInScript(`cell.style.background = "var(--board-light)"; // see #board`)).toEqual([]);
  });
});

// The old chess tutor's modern edition (chess-tutor apps/web/src/styles.css lines 5-55 and
// apps/web/src/board-theme.ts PALETTES), for the tokens carried over unchanged.
const OLD: Record<string, { light: string; dark: string }> = {
  "--bg": { light: "#f7f4ec", dark: "#1a1916" },
  "--surface": { light: "#fffdf8", dark: "#23211d" },
  "--surface-2": { light: "#f3eee3", dark: "#2d2a25" },
  "--border": { light: "#e2daca", dark: "#36322c" },
  "--border-strong": { light: "#cfc6b4", dark: "#4a453c" },
  "--text": { light: "#1f1d1a", dark: "#ece6da" },
  "--muted": { light: "#5f5a50", dark: "#a9a295" },
  "--accent": { light: "#a3261e", dark: "#e58a7f" },
  "--accent-soft-bg": { light: "#f1e3df", dark: "#4a2723" },
  "--accent-soft-text": { light: "#7e1d17", dark: "#f2b3ab" },
  "--primary-bg": { light: "#1f1d1a", dark: "#ece6da" },
  "--primary-text": { light: "#fffdf8", dark: "#1a1916" },
  "--error": { light: "#b3261e", dark: "#ff8a80" },
  "--shadow": { light: "rgba(31, 29, 26, 0.18)", dark: "rgba(0, 0, 0, 0.45)" },
  "--piece-white": { light: "#fffdf8", dark: "#fffdf8" },
  "--piece-black": { light: "#1f1d1a", dark: "#1f1d1a" },
  // board-theme.ts: lightSquare, darkSquare, edge, arrow.
  "--board-light": { light: "#f6f1e6", dark: "#cbc0a9" },
  "--board-dark": { light: "#dcd1bc", dark: "#968871" },
  "--board-edge": { light: "#cfc6b4", dark: "#3a362f" },
  "--board-arrow": { light: "#a3261e", dark: "#b8382b" },
  // board-theme.ts: the dark squares' hatch colour (#31).
  "--board-hatch": { light: "rgba(31, 29, 26, 0.16)", dark: "rgba(20, 19, 17, 0.22)" },
};
// Carried over in the light theme only: in dark the old values fail NFR-19.d (see the token comments).
const OLD_LIGHT_ONLY: Record<string, string> = {
  "--board-last": "rgba(163, 38, 30, 0.16)", // lastMove
  "--board-selected-tint": "rgba(31, 29, 26, 0.10)", // selectedTint
};
const norm = (v: string): string => v.toLowerCase().replace(/\s+/g, "").replace(/0\.(\d)/g, ".$1").replace(/(\.\d*?)0+\)/, "$1)");

describe("NFR-19.b: the old modern-edition palette, light and dark", () => {
  const tokens = readTokens(CSS);

  it("[NFR-19.b] every colour token has a light value and a dark value", () => {
    const colours = Object.keys(tokens.light).filter((t) => !t.startsWith("--font-"));
    expect(colours.length).toBeGreaterThan(20);
    expect(Object.keys(tokens.dark).sort()).toEqual(colours.sort());
  });

  it("[NFR-19.b] the tokens hold the old chess tutor's modern-edition values in light and dark", () => {
    for (const [name, old] of Object.entries(OLD)) {
      expect(norm(tokens.light[name] ?? "missing"), `${name} light`).toBe(norm(old.light));
      expect(norm(tokens.dark[name] ?? "missing"), `${name} dark`).toBe(norm(old.dark));
    }
    for (const [name, old] of Object.entries(OLD_LIGHT_ONLY)) expect(norm(tokens.light[name] ?? "missing"), name).toBe(norm(old));
  });

  it("[NFR-19.b] the old font stacks, with local fallbacks and no web font from another site", async () => {
    expect(tokens.light["--font-serif"]).toBe(`"Newsreader", Georgia, "Times New Roman", serif`);
    expect(tokens.light["--font-sans"]).toBe(`"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`);
    expect(CSS).not.toMatch(/@import|@font-face|url\(\s*["']?https?:/);
    for (const path of PAGES) expect(await served(path), path).not.toMatch(/<link[^>]+href="https?:/);
  });
});

describe("NFR-19.c: the device's light or dark setting, no switch", () => {
  it("[NFR-19.c] the dark values sit under @media (prefers-color-scheme: dark) and the page declares both schemes", () => {
    const { tokens } = splitStylesheet(CSS);
    const at = tokens.search(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{/);
    expect(at).toBeGreaterThan(0);
    // Every dark value is in that block, and the light :root comes before it.
    const dark = readTokens(CSS).dark;
    for (const [name, value] of Object.entries(dark)) expect(tokens.slice(at), name).toContain(`${name}: ${value};`);
    expect(tokens.slice(0, at)).toMatch(/:root\s*\{[\s\S]*color-scheme:\s*light dark;/);
    // Nothing else in the stylesheet picks a theme.
    expect(splitStylesheet(CSS).rest.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/prefers-color-scheme|data-theme|\.theme|\.dark-mode|\.light-mode/);
  });

  it("[NFR-19.c] no page has a theme switch and no script stores or sets a theme", async () => {
    for (const path of PAGES) {
      const html = await served(path);
      // The markup (tags and attributes) of every page; the promise board's text quotes NFR-19 itself.
      const markup = [...html.matchAll(/<[^>]*>/g)].map((m) => m[0]).join("");
      expect(markup, path).not.toMatch(/theme|dark|light|color-scheme/i);
      if (path !== "/promises") expect(html, path).not.toMatch(/theme|dark mode|light mode|color-scheme/i);
    }
    for (const src of SCRIPTS) {
      const js = file(src);
      expect(js, src).not.toMatch(/theme|prefers-color-scheme|matchMedia|colorScheme|color-scheme|localStorage|sessionStorage|document\.cookie/i);
    }
  });
});

interface Pair {
  fg: string;
  /** Background tokens top first, ending with an opaque one. */
  bg: string[];
  kind: Kind;
  where: string;
}

// Every foreground/background pair the stylesheet uses. Text: 4.5:1; non-text marks that carry
// meaning (control borders, focus rings, board highlights, status bars, dots): 3:1.
// The squares' backgrounds are read from the stylesheet's .square.light and .square.dark rules: each
// colour, and each colour under its pattern layers (the dark squares' hatch, a 1px line every 6px in
// the old board-theme.ts). Whatever sits on a square is measured on the plain colour and on a pattern line.
const squareBgs = (css: string): string[][] => [".square.light", ".square.dark"].flatMap((s) => backgroundStacks(splitStylesheet(css).rest, s));
const SQUARE_BGS = squareBgs(CSS);
const BOARD_SQUARES = SQUARE_BGS.filter((sq) => sq.length === 1);

/** The board's pairs for a set of square backgrounds: pieces, rings and focus on every square state. */
function boardPairs(bgs: string[][]): Pair[] {
  const plain = bgs.filter((sq) => sq.length === 1);
  const patterned = bgs.filter((sq) => sq.length > 1);
  return [
    // Pieces held to the text ratio on every plain square state (as when they were glyphs).
    ...plain.flatMap((sq): Pair[] => [
      { fg: "--piece-black", bg: sq, kind: "text", where: "piece on a square" },
      { fg: "--piece-black", bg: ["--board-last", ...sq], kind: "text", where: "piece on a last-move square" },
      { fg: "--piece-black", bg: ["--board-selected-tint", ...sq], kind: "text", where: "piece on the selected square" },
    ]),
    // The pieces are drawings (pieces.js): their outline, in --piece-black, is a mark where it crosses a pattern line.
    ...patterned.flatMap((sq): Pair[] => [
      { fg: "--piece-black", bg: sq, kind: "non-text", where: "piece outline on a pattern line" },
      { fg: "--piece-black", bg: ["--board-last", ...sq], kind: "non-text", where: "piece outline on a pattern line, last move" },
      { fg: "--piece-black", bg: ["--board-selected-tint", ...sq], kind: "non-text", where: "piece outline on a pattern line, selected" },
    ]),
    // A square shows one highlight at a time (.selected's box-shadow replaces .last's).
    ...bgs.flatMap((sq): Pair[] => [
      { fg: "--board-last-ring", bg: sq, kind: "non-text", where: "last-move ring next to a plain square" },
      { fg: "--board-last-ring", bg: ["--board-last", ...sq], kind: "non-text", where: "last-move ring on its own tint" },
      { fg: "--board-selected-ring", bg: sq, kind: "non-text", where: "selected ring next to a plain square" },
      { fg: "--board-selected-ring", bg: ["--board-selected-tint", ...sq], kind: "non-text", where: "selected ring on its own tint" },
      { fg: "--board-focus", bg: sq, kind: "non-text", where: "square focus ring" },
      { fg: "--board-focus", bg: ["--board-last", ...sq], kind: "non-text", where: "focus ring on a last-move square" },
      { fg: "--board-focus", bg: ["--board-selected-tint", ...sq], kind: "non-text", where: "focus ring on the selected square" },
    ]),
  ];
}

const PAIRS: Pair[] = [
  ...["--bg", "--surface"].flatMap((bg): Pair[] => [
    { fg: "--text", bg: [bg], kind: "text", where: "body text, headings, inputs" },
    { fg: "--muted", bg: [bg], kind: "text", where: "notes, footer, legends, captures, IDs" },
    { fg: "--accent", bg: [bg], kind: "text", where: "links" },
    { fg: "--error", bg: [bg], kind: "text", where: "error message" },
    { fg: "--muted", bg: [bg], kind: "non-text", where: "control borders (buttons, select)" },
    { fg: "--accent", bg: [bg], kind: "non-text", where: "focus ring" },
  ]),
  { fg: "--text", bg: ["--surface-2"], kind: "text", where: "button hover, table head" },
  { fg: "--muted", bg: ["--surface-2"], kind: "text", where: "disabled button" },
  { fg: "--primary-text", bg: ["--primary-bg"], kind: "text", where: "primary button" },
  { fg: "--accent", bg: ["--surface-2"], kind: "non-text", where: "focus ring on a hovered button" },
  { fg: "--accent-soft-text", bg: ["--accent-soft-bg"], kind: "text", where: "latest move" },
  // The promise board's status bars, between the --surface card and the page (muted and accent on --bg are above).
  { fg: "--text", bg: ["--surface"], kind: "non-text", where: "status bar: proven" },
  { fg: "--muted", bg: ["--surface"], kind: "non-text", where: "status bar: signed off" },
  { fg: "--accent", bg: ["--surface"], kind: "non-text", where: "status bar: not yet proven" },
  { fg: "--text", bg: ["--bg"], kind: "non-text", where: "status bar: proven, against the page" },
  { fg: "--primary-bg", bg: ["--surface"], kind: "non-text", where: "primary button's edge in its card" },
  // The Bot and You rows' colour dots: the ring stands out from the page, and each dot's fill from the ring.
  { fg: "--side-dot-ring", bg: ["--bg"], kind: "non-text", where: "colour dot's ring on the page" },
  { fg: "--piece-white", bg: ["--side-dot-ring"], kind: "non-text", where: "White's dot inside its ring" },
  { fg: "--piece-black", bg: ["--side-dot-ring"], kind: "non-text", where: "Black's dot inside its ring" },
  ...boardPairs(SQUARE_BGS),
];
// Where each rule's colours sit, when the rule does not paint its own background: the backgrounds
// that element is shown on (top first). Board squares: plain, last move, selected, on either square colour.
const ON_PAGE = [["--bg"]];
const ON_CARD = [["--surface"]];
const ON_PAGE_OR_CARD = [["--bg"], ["--surface"]];
const SQUARE_STATES = SQUARE_BGS.flatMap((sq) => [sq, ["--board-last", ...sq], ["--board-selected-tint", ...sq]]);
const CONTEXTS: Record<string, string[][]> = {
  a: ON_PAGE_OR_CARD, // footer and page links; test links on promise cards
  ":focus-visible": ON_PAGE_OR_CARD, // the ring sits 2px outside the control, on the page or its card
  ".note": ON_PAGE_OR_CARD, // in the start card; on the promise board's page
  legend: ON_CARD, // in the start card
  'input[type="radio"]': ON_CARD,
  select: ON_PAGE_OR_CARD, // border, outside the select
  button: ON_PAGE_OR_CARD, // border, outside the button: controls in the side card, promotion on the page
  'button[type="submit"]': ON_CARD, // its border is its fill; it sits in the start card
  "#info": ON_PAGE,
  ".material": ON_PAGE,
  ".material .balance": ON_PAGE,
  "#comments": ON_CARD,
  "#message.error": ON_CARD, // in the status card
  footer: ON_PAGE,
  ".saved-games th": ON_CARD,
  ".promises .id": ON_PAGE_OR_CARD, // in a requirement heading on the page; in a criterion card
  ".promises .criterion": ON_PAGE, // its status bar, outside the card
  ".promises .criterion.proven": ON_PAGE_OR_CARD, // the bar between the page and the card
  ".promises .criterion.signed-off": ON_PAGE_OR_CARD,
  ".promises .criterion.not-proven": ON_PAGE_OR_CARD,
  // The page shell and the game page's rows and cards (#31).
  ".app-name": ON_PAGE, // in the top bar, which paints --bg
  ".top-bar-summary": ON_PAGE,
  ".headline-label": ON_PAGE,
  ".headline-deck": ON_PAGE,
  ".muted": ON_CARD, // "No moves yet." in the Moves card
  ".panel h2": ON_CARD,
  ".new-game > label": ON_CARD,
  ".switch .switch-option span": [["--surface"]], // the switch paints --surface under both halves
  ".switch .switch-option input:focus-visible + span": ON_CARD, // the ring sits 2px outside the half, on the card
  ".side-dot": ON_PAGE, // the dot's ring, on the page beside the board
  "#moves .move-no": ON_CARD,
  ".square": SQUARE_STATES,
  ".square:focus-visible": SQUARE_STATES,
  ".square.last": SQUARE_BGS,
  ".square.selected": SQUARE_BGS,
};
// Rules that paint only a background: the text colours set elsewhere that sit on it.
const INHERITED: Record<string, string[]> = {
  "button:not(.square):hover:not(:disabled)": ["--text"],
  'button[type="submit"]:hover:not(:disabled)': ["--primary-text"],
  ".panel": ["--text"],
  ".top-bar": ["--text", "--muted"],
  ".button:hover": ["--text"],
  ".switch .switch-option input:not(:checked):hover + span": ["--text"],
  // The coordinates sit on the squares (decorative, below); the pieces are drawings, measured above.
  ".square.light": ["--board-coord-light"],
  ".square.dark": ["--board-coord-dark"],
  ".promises .criterion": ["--text"],
};
// Elements whose fill is a mark of its own (combinations: markElements).
const MARK_ELEMENTS = [".side-dot"];
// Colour uses that carry no meaning of their own, so no contrast promise: dividers, the board's frame, shadows.
// The board's coordinates keep the old app's values, which are under 4.5:1 (see the coordinates test
// below and the finding for Dave in #31): listed here until he decides, never silently changed.
const DECORATIVE = new Set(["--border", "--border-strong", "--board-edge", "--shadow", "--board-coord-light", "--board-coord-dark"]);
// The coordinates' measured contrast with the old values, pinned so a change to them is seen.
const COORDINATES: { fg: string; bg: string[]; light: number; dark: number }[] = [
  { fg: "--board-coord-light", bg: ["--board-light"], light: 3.59, dark: 4.12 },
  { fg: "--board-coord-dark", bg: ["--board-dark"], light: 4.77, dark: 4.34 },
  { fg: "--board-coord-dark", bg: ["--board-hatch", "--board-dark"], light: 3.52, dark: 3.02 },
];

describe("NFR-19.d: contrast computed from the tokens", () => {
  const tokens = readTokens(CSS);
  const below = (theme: Theme, kind: Kind, min: number) =>
    PAIRS.filter((p) => p.kind === kind)
      .map((p) => ({ ...p, ratio: pairContrast(tokens[theme], p.fg, p.bg) }))
      .filter((p) => p.ratio < min);
  it("[NFR-19.d] every text pair is at least 4.5:1 in the light theme", () => expect(below("light", "text", 4.5)).toEqual([]));
  it("[NFR-19.d] every text pair is at least 4.5:1 in the dark theme", () => expect(below("dark", "text", 4.5)).toEqual([]));
  it("[NFR-19.d] every non-text mark that carries meaning is at least 3:1 in the light theme", () => expect(below("light", "non-text", 3)).toEqual([]));
  it("[NFR-19.d] every non-text mark that carries meaning is at least 3:1 in the dark theme", () => expect(below("dark", "non-text", 3)).toEqual([]));

  const covered = (css: string) => {
    const { combos, undeclared } = combinations(splitStylesheet(css).rest, CONTEXTS, INHERITED, DECORATIVE, MARK_ELEMENTS);
    const key = (c: { fg: string; bg: string[]; kind: Kind }): string => `${c.kind} ${c.fg} on ${c.bg.join(" over ")}`;
    const listed = new Set(PAIRS.map(key));
    return { combos, undeclared, missing: [...new Set(combos.filter((c) => !listed.has(key(c))).map((c) => `${c.selector}: ${key(c)}`))] };
  };

  it("[NFR-19.d] every (colour, background) combination the stylesheet uses, rule by rule, is a measured pair", () => {
    const { combos, undeclared, missing } = covered(CSS);
    expect(undeclared).toEqual([]);
    expect(missing).toEqual([]);
    expect(combos.filter((c) => c.kind === "text").length).toBeGreaterThan(20);
    expect(combos.filter((c) => c.kind === "non-text").length).toBeGreaterThan(20);
  });

  it("[NFR-19.d] the combination check fails on a rule that adds an unmeasured pair or a colour with no known background", () => {
    expect(covered(`${CSS}\n.x { color: var(--muted); background: var(--accent-soft-bg); }`).missing).toEqual([
      ".x: text --muted on --accent-soft-bg",
    ]);
    expect(covered(`${CSS}\n.x { border: 1px solid var(--accent-soft-text); background: var(--surface-2); }`).missing).toEqual([
      ".x: non-text --accent-soft-text on --surface-2",
    ]);
    expect(covered(`${CSS}\n.x { box-shadow: inset 0 0 0 2px var(--accent), inset 0 0 0 100vmax var(--board-last); }`).undeclared).toEqual([".x"]);
    expect(covered(`${CSS}\n.y { color: var(--text); }`).undeclared).toEqual([".y"]);
    // A token used as a background elsewhere is no free pass as a mark.
    expect(covered(`${CSS}\n.square.light { background: var(--board-light); border: 2px solid var(--surface); }`).missing).toContain(".square.light: non-text --surface on --board-light");
  });

  it("[NFR-19.d] board rings are painted on top of their tints, so the measured ring over its tint is what shows", () => {
    expect(ringsUnderTints(splitStylesheet(CSS).rest)).toEqual([]);
    // The order at fcc9904 (tint first) hid the ring under the translucent tint.
    expect(ringsUnderTints(".square.last { box-shadow: inset 0 0 0 100vmax var(--board-last), inset 0 0 0 2px var(--board-last-ring); }")).toEqual([".square.last"]);
    expect(ringsUnderTints(".square.selected { box-shadow: inset 0 0 0 100vmax var(--board-selected-tint), inset 0 0 0 4px var(--board-selected-ring); }")).toEqual([".square.selected"]);
  });
});

describe("NFR-19.d: the board's hatch, pieces and coordinates", () => {
  const tokens = readTokens(CSS);
  const key = (p: { fg: string; bg: string[]; kind: Kind }): string => `${p.kind} ${p.fg} on ${p.bg.join(" over ")}`;
  const listed = new Set(PAIRS.map(key));

  it("[NFR-19.d] a background pattern is a layer of its own: a mark on a hatched square is measured on the hatch line as well as the plain square", () => {
    const css = `.h { background-color: var(--board-dark); background-image: repeating-linear-gradient(135deg, var(--board-hatch) 0 1px, transparent 1px 6px); border: 1px solid var(--text); }`;
    const { combos } = combinations(css, {}, {}, new Set());
    expect(combos.map((c) => c.bg)).toEqual([["--board-dark"], ["--board-hatch", "--board-dark"]]);
    // A ring drawn on a square whose rule paints the hatch is measured over the hatch too.
    const { combos: rings } = combinations(".r { box-shadow: inset 0 0 0 2px var(--text); }", { ".r": SQUARE_BGS }, {}, new Set());
    expect(rings.map((c) => c.bg)).toContainEqual(["--board-hatch", "--board-dark"]);
  });

  it("[NFR-19.d] the squares' backgrounds are read from the stylesheet, the dark squares' hatch included, so a new pattern or colour on a square changes what is measured", () => {
    for (const theme of ["light", "dark"] as const) expect(tokens[theme]["--board-hatch"], theme).toMatch(/^rgba\(/);
    expect(SQUARE_BGS).toEqual([["--board-light"], ["--board-dark"], ["--board-hatch", "--board-dark"]]);
    // The review's probe: a pattern added to the light squares, whose only text (the coordinates) is
    // decorative, still changes the measured set: rings, focus and pieces are measured over it.
    const probe = `.square.light { background: var(--board-light); background-image: repeating-linear-gradient(135deg, var(--board-hatch) 0 1px, transparent 1px 6px); }`;
    const probed = squareBgs(`${CSS}\n${probe}`);
    expect(probed).toContainEqual(["--board-hatch", "--board-light"]);
    expect(boardPairs(probed).map(key)).toContain("non-text --board-last-ring on --board-last over --board-hatch over --board-light");
    // A pattern that hides a ring fails the 3:1 check.
    const hiding = squareBgs(`${CSS}\n${probe.replace("var(--board-hatch)", "var(--board-last-ring)")}`);
    const fails = boardPairs(hiding).filter((p) => p.kind === "non-text" && pairContrast(tokens.light, p.fg, p.bg) < 3);
    expect(fails.map(key)).toContain("non-text --board-last-ring on --board-last-ring over --board-light");
  });

  it("[NFR-19.d] the colour dots' fills are measured: each against its ring, and the ring against the page", () => {
    const covered = (css: string) => combinations(splitStylesheet(css).rest, CONTEXTS, INHERITED, DECORATIVE, MARK_ELEMENTS);
    const dots = covered(CSS).combos.filter((c) => c.selector.startsWith(".side-dot")).map(key);
    expect(dots.sort()).toEqual([
      "non-text --piece-black on --side-dot-ring",
      "non-text --piece-white on --side-dot-ring",
      "non-text --side-dot-ring on --bg",
    ]);
    for (const d of dots) expect(listed.has(d), d).toBe(true);
    // A dot painted in a colour that does not stand out from its ring fails: here --muted, under 3:1 against the ring.
    const grey = covered(`${CSS}\n.side-dot[data-piece="grey"] { background: var(--muted); }`).combos.filter((c) => c.selector === '.side-dot[data-piece="grey"]');
    expect(grey.map(key)).toEqual(["non-text --muted on --side-dot-ring"]);
    expect(Math.min(...(["light", "dark"] as const).map((t) => pairContrast(tokens[t], "--muted", ["--side-dot-ring"])))).toBeLessThan(3);
    // The dots' old ring (--muted) is under 3:1 against the black dot in the light theme and the white dot in the dark.
    expect(pairContrast(tokens.light, "--piece-black", ["--muted"])).toBeLessThan(3);
    expect(pairContrast(tokens.dark, "--piece-white", ["--muted"])).toBeLessThan(3);
    // With no ring and no context, a dot's fill has nothing to be measured against.
    expect(combinations(".d.x { background: var(--piece-black); }", {}, {}, new Set(), [".d"]).undeclared).toEqual([".d.x"]);
  });

  it("[NFR-19.d] the game page's elements named by id are measured where the page puts them: in a card, or on the page", async () => {
    const html = await served("/");
    for (const selector of Object.keys(CONTEXTS).filter((s) => s.startsWith("#"))) {
      const id = /^#([\w-]+)/.exec(selector)![1]!;
      const ancestors = ancestorClasses(html, id);
      expect(ancestors, selector).not.toBeNull();
      expect(CONTEXTS[selector], selector).toEqual(ancestors!.some((c) => c.includes("panel")) ? ON_CARD : ON_PAGE);
    }
  });
});

describe("the board's coordinates (old values, a finding for Dave)", () => {
  const tokens = readTokens(CSS);
  it("keep the old app's colours, whose contrast is recorded here: 3.0 to 4.8:1, below the 4.5:1 for text on some squares", () => {
    expect(norm(tokens.light["--board-coord-light"]!)).toBe("#8a7d63");
    expect(norm(tokens.light["--board-coord-dark"]!)).toBe("#5f5648");
    expect(norm(tokens.dark["--board-coord-light"]!)).toBe("#5e5444");
    expect(norm(tokens.dark["--board-coord-dark"]!)).toBe("#2a2620");
    for (const c of COORDINATES) {
      for (const theme of ["light", "dark"] as const) {
        expect(pairContrast(tokens[theme], c.fg, c.bg), `${c.fg} on ${c.bg.join(" over ")} (${theme})`).toBeCloseTo(c[theme], 2);
      }
    }
  });
});

describe("NFR-19.e: visible keyboard focus", () => {
  const { rest } = splitStylesheet(CSS);
  const body = rest.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1]!.split(",").map((s) => s.trim()), decls: m[2]! }));

  it("[NFR-19.e] every control gets a visible :focus-visible outline in a token colour", () => {
    const outline = (decls: string): string | undefined => /(?:^|;)\s*outline\s*:\s*([^;]+)/.exec(decls)?.[1]?.trim();
    // The rule every focusable element falls under, and the board squares' own.
    const global = rules.find((r) => r.selectors.includes(":focus-visible"));
    expect(global, "a :focus-visible rule").toBeDefined();
    expect(outline(global!.decls)).toMatch(/^[2-9]px solid var\(--accent\)$/);
    const square = rules.find((r) => r.selectors.includes(".square:focus-visible"));
    expect(outline(square!.decls)).toMatch(/^[2-9]px (?:solid|dashed) var\(--board-focus\)$/);
    // No rule takes the outline away or hides a control's focus.
    for (const r of rules) {
      expect(r.decls, r.selectors.join(", ")).not.toMatch(/outline(?:-style|-width)?\s*:\s*(?:none|0)\b/);
      if (r.selectors.some((s) => /focus/.test(s))) expect(r.decls).not.toMatch(/outline-color\s*:\s*transparent/);
    }
  });

  it("[NFR-19.e] the controls on every page are ones the :focus-visible rule reaches (buttons, links, selects, radios, squares)", async () => {
    const tags = new Set<string>();
    for (const path of PAGES) for (const m of (await served(path)).matchAll(/<(button|a|select|input|textarea)\b/g)) tags.add(m[1]!);
    for (const src of SCRIPTS) for (const m of file(src).matchAll(/createElement\("(\w+)"\)/g)) tags.add(m[1]!);
    // Every focusable tag in use is one of these, which :focus-visible (no element filter) covers;
    // nothing sets tabindex="-1" on a control or removes focusability.
    expect([...tags].filter((t) => ["button", "a", "select", "input", "textarea"].includes(t)).sort()).toEqual(["a", "button", "input", "select"]);
    for (const path of PAGES) expect(await served(path), path).not.toMatch(/tabindex="-1"/);
  });
});
