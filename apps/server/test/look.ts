// The look's checks (NFR-19): read the colour tokens out of app.css, find colour literals that are
// not tokens, and compute WCAG 2.x contrast from the token values. Used by look.test.ts only.

export type Theme = "light" | "dark";
export type Rgba = [number, number, number, number];

export const TOKENS_START = "/* tokens:start */";
export const TOKENS_END = "/* tokens:end */";

/** Every CSS named colour (CSS Color 4), lower case. transparent and currentcolor carry no hue and are allowed. */
export const NAMED_COLOURS = new Set(
  (
    "aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood " +
    "cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray " +
    "darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen " +
    "darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue " +
    "firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew " +
    "hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan " +
    "lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray " +
    "lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue " +
    "mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred " +
    "midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid " +
    "palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple " +
    "rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue " +
    "slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white " +
    "whitesmoke yellow yellowgreen"
  ).split(" "),
);

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])/gi;
const FUNC = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;

const stripCssComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Colour literals in a CSS value or declaration list: hex, colour functions, and named colours used as values. */
export function colourLiteralsInCss(css: string): string[] {
  const found: string[] = [];
  const text = stripCssComments(css);
  for (const m of text.matchAll(HEX)) found.push(m[0]);
  for (const m of text.matchAll(FUNC)) found.push(m[0]);
  // Named colours only count where they are a value: after a colon in a declaration. Names inside
  // var(--...) and quoted font names are not values.
  for (const decl of text.matchAll(/:\s*([^;{}]*)/g)) {
    const value = decl[1]!.replace(/var\(--[\w-]+/g, "").replace(/"[^"]*"|'[^']*'/g, "");
    for (const word of value.toLowerCase().match(/(?<![\w-])[a-z]+(?![\w-])/g) ?? []) {
      if (NAMED_COLOURS.has(word)) found.push(word);
    }
  }
  return found;
}

/** The tokens block of app.css, and the rest of the stylesheet. */
export function splitStylesheet(css: string): { tokens: string; rest: string } {
  const start = css.indexOf(TOKENS_START);
  const end = css.indexOf(TOKENS_END);
  if (start < 0 || end < start || css.indexOf(TOKENS_START, start + 1) >= 0) {
    throw new Error("app.css must hold exactly one tokens block");
  }
  return { tokens: css.slice(start, end + TOKENS_END.length), rest: css.slice(0, start) + css.slice(end + TOKENS_END.length) };
}

/** Stray colours in a stylesheet: every colour literal outside the tokens block. */
export function strayColoursInStylesheet(css: string): string[] {
  return colourLiteralsInCss(splitStylesheet(css).rest);
}

/** Stray colours in HTML (or source holding HTML strings): <style> blocks, style="" and colour attributes. */
export function strayColoursInHtml(html: string): string[] {
  const found: string[] = [];
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) found.push(...colourLiteralsInCss(m[1]!));
  for (const m of html.matchAll(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi)) found.push(...colourLiteralsInCss(m[2] ?? m[3] ?? ""));
  for (const m of html.matchAll(/\s(?:bgcolor|color|fill|stroke|stop-color|flood-color)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    const value = (m[2] ?? m[3] ?? "").trim().toLowerCase();
    if (value && !value.startsWith("var(") && value !== "none" && value !== "currentcolor" && value !== "transparent") found.push(value);
  }
  return found;
}

/** Stray colours in client script: any hex or colour function, and named colours written into styles. */
export function strayColoursInScript(js: string): string[] {
  const code = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const found: string[] = [];
  for (const m of code.matchAll(HEX)) found.push(m[0]);
  for (const m of code.matchAll(FUNC)) found.push(m[0]);
  const styleWrites = [
    /\.style\.[\w$]+\s*=\s*(["'`])([\s\S]*?)\1/g, // el.style.color = "red"
    /\.style\.setProperty\([^,]+,\s*(["'`])([\s\S]*?)\1/g, // el.style.setProperty("color", "red")
    /\.style\.cssText\s*\+?=\s*(["'`])([\s\S]*?)\1/g, // el.style.cssText = "color: red"
    /setAttribute\(\s*["'](?:style|fill|stroke|color)["']\s*,\s*(["'`])([\s\S]*?)\1/g,
  ];
  for (const re of styleWrites) {
    for (const m of code.matchAll(re)) {
      const value = m[2]!;
      found.push(...(value.includes(":") ? colourLiteralsInCss(value) : colourLiteralsInCss(`x: ${value}`)));
    }
  }
  found.push(...strayColoursInHtml(code));
  return [...new Set(found)];
}

/** The tokens of one theme: the light set from :root, the dark set from :root under prefers-color-scheme: dark. */
export function readTokens(css: string): Record<Theme, Record<string, string>> {
  const { tokens } = splitStylesheet(css);
  const body = stripCssComments(tokens);
  const darkAt = body.search(/@media\s*\(prefers-color-scheme:\s*dark\)/);
  if (darkAt < 0) throw new Error("no dark tokens under @media (prefers-color-scheme: dark)");
  const decls = (s: string): Record<string, string> =>
    Object.fromEntries([...s.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
  return { light: decls(body.slice(0, darkAt)), dark: decls(body.slice(darkAt)) };
}

/** A token's colour in a theme, following var(--x) references. */
export function resolve(tokens: Record<string, string>, name: string, seen: string[] = []): Rgba {
  const value = tokens[name];
  if (value === undefined) throw new Error(`no token ${name}`);
  const ref = /^var\((--[\w-]+)\)$/.exec(value);
  if (ref) {
    if (seen.includes(ref[1]!)) throw new Error(`token cycle at ${name}`);
    return resolve(tokens, ref[1]!, [...seen, name]);
  }
  return parseColour(value);
}

export function parseColour(value: string): Rgba {
  const v = value.trim().toLowerCase();
  if (v === "transparent") return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(v);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join("") : hex[1]!;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(v);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : Number(fn[4])];
  throw new Error(`not a colour this check reads: ${value}`);
}

/** `top` painted over an opaque `bottom`. */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [top[0] * a + bottom[0] * (1 - a), top[1] * a + bottom[1] * (1 - a), top[2] * a + bottom[2] * (1 - a), 1];
}

/** WCAG 2.x relative luminance of an opaque colour. */
export function luminance([r, g, b]: Rgba): number {
  const lin = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The contrast of a foreground token over a stack of background tokens, listed top first and ending
 * with an opaque one; translucent layers are composited over what they sit on.
 */
export function pairContrast(tokens: Record<string, string>, fg: string, bgStack: string[]): number {
  const layers = bgStack.map((t) => resolve(tokens, t));
  let bg = layers.at(-1)!;
  if (bg[3] !== 1) throw new Error(`the bottom background ${bgStack.at(-1)} must be opaque`);
  for (const layer of layers.slice(0, -1).reverse()) bg = composite(layer, bg);
  return contrast(composite(resolve(tokens, fg), bg), bg);
}
