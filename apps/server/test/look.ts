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

/** CSS system colours (CSS Color 4, current and deprecated), lower case: they follow the browser, not the tokens. */
export const SYSTEM_COLOURS = new Set(
  (
    "accentcolor accentcolortext activetext buttonborder buttonface buttontext canvas canvastext field fieldtext graytext " +
    "highlight highlighttext linktext mark marktext selecteditem selecteditemtext visitedtext activeborder activecaption " +
    "appworkspace background buttonhighlight buttonshadow captiontext inactiveborder inactivecaption inactivecaptiontext " +
    "infobackground infotext menu menutext scrollbar threeddarkshadow threedface threedhighlight threedlightshadow " +
    "threedshadow window windowframe windowtext"
  ).split(" "),
);

const HEX = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])/gi;
const FUNC = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(/gi;
const EXACT_COLOUR = /^(?:#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\([^()]*\))$/i;
/** Filters that change the colours under them, so the colour shown is no longer a token. */
const COLOUR_FILTER = /\b(?:brightness|contrast|hue-rotate|invert|saturate|sepia|grayscale|opacity|drop-shadow)\(/i;
/** Properties whose values name properties, fonts, areas or content, never colours ("transition: background"). */
const NOT_A_COLOUR_VALUE = /^(?:transition(?:-property)?|will-change|animation(?:-name)?|grid-area|grid-template-areas|content|font|font-family|counter-reset|counter-increment|container(?:-name)?|quotes)$/;

const stripCssComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** A stylesheet's rules: each selector of each innermost rule, with its declarations. Text without braces is one declaration list. */
export function cssRules(css: string): { selector: string; decls: [string, string][] }[] {
  const text = stripCssComments(css);
  const list = (body: string): [string, string][] =>
    body
      .split(";")
      .map((d) => d.trim())
      .filter((d) => d.includes(":"))
      .map((d) => [d.slice(0, d.indexOf(":")).trim().toLowerCase(), d.slice(d.indexOf(":") + 1).trim()]);
  if (!text.includes("{")) return [{ selector: "", decls: list(text) }];
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap((m) =>
    m[1]!.split(",").map((selector) => ({ selector: selector.trim(), decls: list(m[2]!) })),
  );
}

/** Colour literals in one declaration's value: hex, colour functions, named and system colours, colour-changing filters. */
function colourLiteralsInDecl(prop: string, value: string): string[] {
  const found: string[] = [];
  for (const m of value.matchAll(HEX)) found.push(m[0]);
  for (const m of value.matchAll(FUNC)) found.push(m[0]);
  if (!NOT_A_COLOUR_VALUE.test(prop)) {
    // Names inside var(--...) and quoted font names are not values.
    const bare = value.replace(/var\(--[\w-]+/g, "").replace(/"[^"]*"|'[^']*'/g, "");
    for (const word of bare.match(/(?<![\w-])[a-z]+(?![\w-])/gi) ?? []) {
      if (NAMED_COLOURS.has(word.toLowerCase()) || SYSTEM_COLOURS.has(word.toLowerCase())) found.push(word);
    }
  }
  if ((prop === "filter" || prop === "backdrop-filter") && COLOUR_FILTER.test(value)) found.push(`${prop}: ${value}`);
  return found;
}

/** Colour literals in CSS (a stylesheet or a declaration list). */
export function colourLiteralsInCss(css: string): string[] {
  // Rules are de-duplicated per declaration block, not per selector.
  const seen = new Set<[string, string][]>();
  const found: string[] = [];
  for (const { decls } of cssRules(css)) {
    if (seen.has(decls)) continue;
    seen.add(decls);
    for (const [prop, value] of decls) found.push(...colourLiteralsInDecl(prop, value));
  }
  return found;
}

/**
 * The tokens block of app.css, and the rest of the stylesheet. The block may hold only a :root of
 * custom properties (and color-scheme), then the same under @media (prefers-color-scheme: dark).
 */
export function splitStylesheet(css: string): { tokens: string; rest: string } {
  const start = css.indexOf(TOKENS_START);
  const end = css.indexOf(TOKENS_END);
  if (start < 0 || end < start || css.indexOf(TOKENS_START, start + 1) >= 0 || css.indexOf(TOKENS_END, end + 1) >= 0) {
    throw new Error("app.css must hold exactly one tokens block");
  }
  const tokens = css.slice(start, end + TOKENS_END.length);
  const inner = stripCssComments(tokens);
  const shape = /^\s*:root\s*\{([^{}]*)\}\s*@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^{}]*)\}\s*\}\s*$/.exec(inner);
  if (!shape) throw new Error("the tokens block may hold only :root { … } and @media (prefers-color-scheme: dark) { :root { … } }");
  const decls = (body: string): string[] => body.split(";").map((d) => d.trim()).filter(Boolean);
  const bad = [
    ...decls(shape[1]!).filter((d) => !/^--[\w-]+\s*:\s*\S/.test(d) && !/^color-scheme\s*:\s*light dark$/.test(d)),
    ...decls(shape[2]!).filter((d) => !/^--[\w-]+\s*:\s*\S/.test(d)),
  ];
  if (bad.length > 0) throw new Error(`the tokens block may hold only custom properties: ${bad.join("; ")}`);
  return { tokens, rest: css.slice(0, start) + css.slice(end + TOKENS_END.length) };
}

/** Stray colours in app.css: every colour literal outside its tokens block. */
export function strayColoursInStylesheet(css: string): string[] {
  return colourLiteralsInCss(splitStylesheet(css).rest);
}

/** Stray colours in any other stylesheet: it may not hold a tokens block (app.css is the one place) or any colour literal. */
export function strayColoursInOtherStylesheet(css: string): string[] {
  if (css.includes(TOKENS_START) || css.includes(TOKENS_END)) throw new Error("only app.css may hold the tokens block");
  return colourLiteralsInCss(css);
}

/** Stray colours in HTML (or source holding HTML strings): <style> blocks, style="", colour attributes, theme-color metas. */
export function strayColoursInHtml(html: string): string[] {
  const found: string[] = [];
  const attr = (tag: string, name: string): string | undefined => {
    const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag);
    return m ? (m[1] ?? m[2]) : undefined;
  };
  for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) found.push(...colourLiteralsInCss(m[1]!));
  for (const m of html.matchAll(/\sstyle\s*=\s*("([^"]*)"|'([^']*)')/gi)) found.push(...colourLiteralsInCss(m[2] ?? m[3] ?? ""));
  for (const m of html.matchAll(/\s(?:bgcolor|color|fill|stroke|stop-color|flood-color|lighting-color)\s*=\s*("([^"]*)"|'([^']*)')/gi)) {
    const value = (m[2] ?? m[3] ?? "").trim().toLowerCase();
    if (value && !value.startsWith("var(") && value !== "none" && value !== "currentcolor" && value !== "transparent") found.push(value);
  }
  // <meta name="theme-color" content="…"> (and the TileColor kind) paints the browser's frame with a literal.
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (/color/i.test(attr(m[0], "name") ?? "")) found.push((attr(m[0], "content") ?? "").trim());
  }
  return found;
}

/**
 * The sides' names in the game ("white", "black") are game data, not colours, as string literals.
 * Any style the script writes must be a literal (checked below), so a side's name can't reach a style.
 */
const GAME_WORDS = new Set(["white", "black"]);
const STRING_LITERAL = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const isLiteral = (expr: string): boolean => new RegExp(`^(?:${STRING_LITERAL.source})$`).test(expr.trim());
const unquote = (lit: string): string => lit.trim().slice(1, -1);

/**
 * Stray colours in client script. Every string literal that is a colour (hex, colour function, named
 * or system colour) is stray, and so is one holding a hex or colour function. A style may be written
 * only as a literal (el.style.x = "var(--token)", setProperty(name, "…")); a style written from a
 * variable, through Object.assign or a bracketed property is reported as a style write.
 */
export function strayColoursInScript(js: string): string[] {
  const code = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
  const found: string[] = [];
  for (const m of code.matchAll(STRING_LITERAL)) {
    const value = unquote(m[0]).trim();
    const lower = value.toLowerCase();
    if (EXACT_COLOUR.test(value) || ((NAMED_COLOURS.has(lower) || SYSTEM_COLOURS.has(lower)) && !GAME_WORDS.has(lower))) {
      found.push(value);
      continue;
    }
    for (const h of value.matchAll(HEX)) found.push(h[0]);
    for (const f of value.matchAll(FUNC)) found.push(f[0]);
  }
  const OBJ = String.raw`[\w$]+(?:\.[\w$]+|\[[^\]]*\])*`;
  const cssOf = (value: string): string[] => (value.includes(":") ? colourLiteralsInCss(value) : colourLiteralsInDecl("x", value));
  // el.style.color = …, el.style.cssText = …, el.style = …
  for (const m of code.matchAll(new RegExp(String.raw`${OBJ}\.style(?:\.[\w$]+)?\s*\+?=(?!=)\s*([^;\n]+)`, "g"))) {
    if (isLiteral(m[1]!)) found.push(...cssOf(unquote(m[1]!)));
    else found.push(`style write: ${m[0].trim()}`);
  }
  for (const m of code.matchAll(new RegExp(String.raw`${OBJ}\.style\[`, "g"))) found.push(`style write: ${m[0]}`);
  for (const m of code.matchAll(new RegExp(String.raw`Object\.assign\(\s*${OBJ}\.style`, "g"))) found.push(`style write: ${m[0]}`);
  for (const m of code.matchAll(new RegExp(String.raw`${OBJ}\.style\.setProperty\(([^,()]+),([^()]*)\)`, "g"))) {
    if (isLiteral(m[2]!)) found.push(...cssOf(unquote(m[2]!)));
    else found.push(`style write: ${m[0]}`);
  }
  for (const m of code.matchAll(/setAttribute\(\s*["'](?:style|fill|stroke|color|bgcolor)["']\s*,([^()]*)\)/g)) {
    if (isLiteral(m[1]!)) found.push(...cssOf(unquote(m[1]!)));
    else found.push(`style write: ${m[0]}`);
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

const vars = (value: string): string[] => [...value.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]!);
/** A box-shadow's layers, first (topmost) first. */
const shadowLayers = (value: string): string[] => value.split(/,(?![^(]*\))/).map((l) => l.trim());
/** A shadow layer that fills the box (a tint), not a ring. */
const isFillLayer = (layer: string): boolean => /\b100vmax\b/.test(layer);
const MARK_PROPS = /^(?:border(?:-[a-z]+)*|outline(?:-color)?|accent-color|text-decoration(?:-color)?|caret-color|column-rule(?:-color)?)$/;

/** Rules whose box-shadow paints a tint over a ring (the first layer is on top): the ring is hidden under the tint. */
export function ringsUnderTints(css: string): string[] {
  const bad: string[] = [];
  for (const { selector, decls } of cssRules(css)) {
    for (const [prop, value] of decls) {
      if (prop !== "box-shadow") continue;
      const layers = shadowLayers(value);
      const firstFill = layers.findIndex(isFillLayer);
      if (firstFill >= 0 && layers.slice(firstFill + 1).some((l) => !isFillLayer(l) && vars(l).length > 0)) bad.push(selector);
    }
  }
  return bad;
}

export type Kind = "text" | "non-text";
export interface Combination {
  selector: string;
  fg: string;
  /** Background tokens, top first, ending with an opaque one. */
  bg: string[];
  kind: Kind;
}

/**
 * The (foreground, background) combinations a stylesheet uses, rule by rule. A rule's text colours
 * (color, and `inherited[selector]` for rules that only paint a background under text set elsewhere)
 * and its marks (borders, outlines, accent-color, box-shadow rings) are measured against the
 * background the rule paints (background, and box-shadow tints over it), or, when it paints none or
 * only a translucent tint, against `contexts[selector]`: the backgrounds that element sits on. A
 * background-image's token colours (a pattern such as the dark squares' hatch) are a layer over the
 * background: what sits on it is measured both on the plain background and on the pattern. Marks
 * are also measured against the context outside them when the rule paints its own background.
 * Selectors with a colour and no background to measure it on are returned as `undeclared`.
 *
 * `markElements` are elements whose painted fill is itself a mark that carries meaning (the Bot and
 * You rows' colour dots). Any rule on one of them (the element's selector, or it with a class,
 * attribute or state added) that paints a background measures that fill, as a mark, against the ring
 * the element draws round it (its border), or, with no ring, against the element's context; with
 * neither it is `undeclared`.
 */
export function combinations(
  css: string,
  contexts: Record<string, string[][]>,
  inherited: Record<string, string[]>,
  decorative: Set<string>,
  markElements: string[] = [],
): { combos: Combination[]; undeclared: string[] } {
  const combos: Combination[] = [];
  const undeclared: string[] = [];
  const rules = cssRules(css);
  const borders = (decls: [string, string][]): string[] =>
    decls.filter(([prop]) => /^border(?:-color)?$/.test(prop)).flatMap(([, value]) => vars(value)).filter((v) => !decorative.has(v));
  const markBase = (selector: string): string | undefined =>
    markElements.find((b) => selector === b || (selector.startsWith(b) && /^[.[:]/.test(selector.slice(b.length))));
  for (const { selector, decls } of rules) {
    const base = markBase(selector);
    if (base) {
      const fills = decls.filter(([prop]) => prop === "background" || prop === "background-color").flatMap(([, value]) => vars(value));
      if (fills.length > 0) {
        const own = borders(decls);
        const rings = own.length > 0 ? own : rules.filter((r) => r.selector === base).flatMap((r) => borders(r.decls));
        const against = rings.length > 0 ? rings.map((r) => [r]) : (contexts[base] ?? contexts[selector] ?? []);
        if (against.length === 0) undeclared.push(selector);
        for (const fill of fills) for (const bg of against) combos.push({ selector, fg: fill, bg, kind: "non-text" });
      }
    }
    const text: string[] = [];
    const marks: string[] = [];
    const tints: string[] = [];
    const backgrounds: string[] = [];
    const patterns: string[] = [];
    for (const [prop, value] of decls) {
      if (prop === "color") text.push(...vars(value));
      else if (prop === "background" || prop === "background-color") backgrounds.push(...vars(value));
      else if (prop === "background-image") patterns.push(...vars(value));
      else if (prop === "box-shadow") for (const l of shadowLayers(value)) (isFillLayer(l) ? tints : marks).push(...vars(l));
      else if (MARK_PROPS.test(prop)) marks.push(...vars(value));
    }
    // Text set elsewhere sits on this rule's background; a rule that paints none (a media-query
    // override of padding, say) adds nothing.
    if (tints.length + backgrounds.length + patterns.length > 0) text.push(...(inherited[selector] ?? []));
    const realMarks = marks.filter((m) => !decorative.has(m));
    const realText = text.filter((t) => !decorative.has(t));
    if (realText.length === 0 && realMarks.length === 0) continue;
    const own = [...tints, ...backgrounds];
    const ctx = contexts[selector] ?? [];
    const stacks = backgrounds.length > 0 ? [own] : own.length > 0 ? ctx.map((c) => [...own, ...c]) : ctx;
    // A pattern needs the background it is drawn over; on its own it has nothing to measure against.
    if (patterns.length > 0 && backgrounds.length === 0) undeclared.push(selector);
    if (patterns.length > 0 && backgrounds.length > 0) stacks.push([...tints, ...patterns, ...backgrounds]);
    if (stacks.length === 0) {
      undeclared.push(selector);
      continue;
    }
    for (const fg of realText) for (const bg of stacks) combos.push({ selector, fg, bg, kind: "text" });
    const markBgs = backgrounds.length > 0 ? [...stacks, ...ctx] : stacks;
    for (const fg of realMarks) {
      const against = markBgs.filter((bg) => bg[0] !== fg);
      if (against.length === 0) undeclared.push(selector);
      for (const bg of against) combos.push({ selector, fg, bg, kind: "non-text" });
    }
  }
  return { combos, undeclared: [...new Set(undeclared)] };
}

/**
 * The backgrounds a rule paints, as stacks (top first): its background colour, and that colour under
 * each pattern layer its background-image draws (the dark squares' hatch). Every rule with exactly
 * this selector counts. The board's square colours are read with it, so a new pattern or colour on a
 * square changes what the rings, focus and pieces on it are measured against.
 */
export function backgroundStacks(css: string, selector: string): string[][] {
  const stacks: string[][] = [];
  for (const rule of cssRules(css).filter((r) => r.selector === selector)) {
    const colours = rule.decls.filter(([p]) => p === "background" || p === "background-color").flatMap(([, v]) => vars(v));
    const patterns = rule.decls.filter(([p]) => p === "background-image").flatMap(([, v]) => vars(v));
    for (const c of colours) {
      stacks.push([c]);
      if (patterns.length > 0) stacks.push([...patterns, c]);
    }
  }
  return stacks;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

/** The classes of every element enclosing the element with this id in a page's HTML (outermost first), or null if there is none. */
export function ancestorClasses(html: string, id: string): string[][] | null {
  const stack: { tag: string; classes: string[] }[] = [];
  for (const m of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>/g)) {
    const [, close, rawTag, attrs] = m;
    const tag = rawTag!.toLowerCase();
    if (close) {
      const at = stack.map((e) => e.tag).lastIndexOf(tag);
      if (at >= 0) stack.length = at;
      continue;
    }
    if (new RegExp(`\\sid="${id}"`).test(attrs!)) return stack.map((e) => e.classes);
    if (VOID.has(tag) || attrs!.endsWith("/")) continue;
    stack.push({ tag, classes: (/\sclass="([^"]*)"/.exec(attrs!)?.[1] ?? "").split(/\s+/).filter(Boolean) });
  }
  return null;
}
