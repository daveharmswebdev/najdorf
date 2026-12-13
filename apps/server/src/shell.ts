// The page shell every page shares (#31, the old chess tutor's look): a slim top bar (the name, a
// one-line summary, New game) and a headline (a small label over a serif heading), then the page.
// On the game page app.js rewrites the summary and the headline from the game state; the top bar's
// New game there moves focus to the new-game card. On the other pages New game is a link to the game.

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface Shell {
  /** The document's title. */
  title: string;
  /** A class for <body>, or none. */
  bodyClass?: string;
  /** The top bar's one-line summary (escaped here). */
  summary: string;
  /** The small label over the heading, and the heading (escaped here). */
  label: string;
  heading: string;
  /** HTML after the heading inside the headline section (a deck), already safe. */
  deck?: string;
  /** The page's own HTML, already safe. */
  body: string;
  /** The footer's HTML, already safe. */
  footer: string;
  /** Scripts at the end of <body>, already safe. */
  scripts?: string;
  /** The game page's New game is a button that app.js wires; elsewhere it is a link to the game. */
  gamePage?: boolean;
}

export function shell(p: Shell): string {
  const newGame = p.gamePage
    ? `<button type="button" id="top-new-game">New game</button>`
    : `<a class="button" href="/">New game</a>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(p.title)}</title>
<link rel="stylesheet" href="/app.css">
</head>
<body${p.bodyClass ? ` class="${escapeHtml(p.bodyClass)}"` : ""}>
<header class="top-bar">
  <div class="top-bar-inner">
    <a class="app-name" href="/">Najdorf</a>
    <p class="top-bar-summary" id="summary">${escapeHtml(p.summary)}</p>
    ${newGame}
  </div>
</header>
<main class="page">
  <section class="headline" aria-label="Page">
    <p class="headline-label" id="headline-label">${escapeHtml(p.label)}</p>
    <h1 class="headline-title" id="headline">${escapeHtml(p.heading)}</h1>
    ${p.deck ?? ""}
  </section>
${p.body}
</main>
<footer>${p.footer}</footer>
${p.scripts ?? ""}</body>
</html>
`;
}
