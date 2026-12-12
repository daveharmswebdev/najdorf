> **Generated file. Do not edit.** It is rendered from `requirements/requirements.json` by `pnpm req render`; change requirements through `req`, and CI checks that this file matches.

# Chess Tutor: Requirements

## Contents

- [Status at migration](#status-at-migration)
- [How requirements flow](#how-requirements-flow)
- [Purpose and scope](#purpose-and-scope)
- [Business requirements](#business)
- [Functional requirements](#functional)
  - [Sparring games](#fr-sparring-games)
  - [Coaching during the game](#fr-coaching-during-the-game)
  - [Ask-anything chat](#fr-ask-anything-chat)
  - [Tutor tools (called by the model)](#fr-tutor-tools)
  - [Calculation training](#fr-calculation-training)
  - [Transparency support](#fr-transparency-support)
- [Non-functional requirements](#non-functional)
- [Infrastructure requirements](#infrastructure)
- [Constraints and assumptions](#constraints-and-assumptions)
- [Out of scope (v1)](#out-of-scope)
- [Open questions](#open-questions)
- [Traceability](#traceability)
- [Dashboard event labels](#event-labels)

<a id="status-at-migration"></a>
## Status at migration

| | |
|---|---|
| Status | Accepted v0.2 (amendments A1 and A2 applied 2026-11-07, A3, A4, A5 and A6 2026-11-15, A7 2026-11-16, A9 and A11 2026-11-17, A10 2026-11-19, A8 and A12 2026-11-28) |
| Date | 2026-11-04 |
| Owner | Dave Harms |

<a id="how-requirements-flow"></a>
## How requirements flow

Requirements flow in one direction: **business** (why the system exists) → **functional** (what it does) → **non-functional** (the qualities and limits that behavior must meet) → **infrastructure** (what the platform has to provide, given the proposed architecture). Every requirement has an ID. The traceability matrix in §9 links each one back to its source.

<a id="purpose-and-scope"></a>
## Purpose and scope

A web app for one intermediate player (about 1000 on Chess.com) who plays the **London System** as White and the **King's Indian Defense** as Black. The player gets lost when opponents leave the expected opening lines. The tutor coaches them during practice games against a sparring bot that plays like real club players. The explanations come from an LLM (Claude), and every concrete chess claim comes from a chess engine (Stockfish) that the LLM calls as a tool.

The project has three goals: get better at chess, build a portfolio-quality piece of software, and practice the skills on the CCDV-F exam.

Since A7 (2026-11-16) the app also supports a separate client-transparency dashboard (`chess-tutor-dashboard`, Epic daveharmswebdev/chess-tutor#57), built as if for a paying client: the app exposes hard facts about itself, and the dashboard turns them into a daily report without AI-written status.

<a id="business"></a>
## Business requirements

<a id="BR-1"></a>
### BR-1 · Handle deviations

The player must be able to handle positions where the opponent has left the London or KID lines they expected, instead of losing their way after move 5.

- **Lifecycle:** accepted
- **History:** v1 2026-11-04 accepted

<a id="BR-2"></a>
### BR-2 · Build understanding

The player must improve their own thinking, not lean on the tool. Coaching builds understanding rather than handing out moves.

- **Lifecycle:** accepted
- **History:** v1 2026-11-04 accepted

<a id="BR-3"></a>
### BR-3 · Claude + engine, exam prep

The project must use Claude's tool use against a real chess engine (no custom-trained model) to serve as CCDV-F exam practice and as a portfolio piece.

- **Lifecycle:** accepted
- **History:** v1 2026-11-04 accepted

<a id="BR-4"></a>
### BR-4 · Cost

Running costs must stay a small fraction of the owner's monthly AI budget.

- **Lifecycle:** accepted
- **History:** v1 2026-11-04 accepted

<a id="BR-5"></a>
### BR-5 · Fair play

The tool must never be usable for help in live rated games on other sites (Chess.com fair play).

- **Lifecycle:** accepted
- **History:** v1 2026-11-04 accepted

<a id="BR-6"></a>
### BR-6 · Client transparency

A client must be able to see, every day, what changed, whether the app is up, the app working, and what it costs, from hard data only (APIs, committed files, scripts), never from AI-written status. Communication is cheap; losing a client to uncertainty is expensive. *Added by A7, 2026-11-16.*

- **Lifecycle:** accepted
- **History:** v1 2026-11-16 added (A7)

<a id="functional"></a>
## Functional requirements

<a id="FR-32"></a>
### FR-32 · Promise board

A public page on the live app lists every promise the client can see, in the client's own wording and grouped as the client sees them, and shows for each acceptance criterion whether it is proven by a test, signed off by a person, or not yet proven, with a link to the evidence and the version that is live. Every fact on the page is computed from the requirements file and the code at the deployed commit; none is typed by hand.

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6)
- **Client wording:** “See every promise and whether it is proven” (Client dashboard)
- **Acceptance criteria:**
  - **FR-32.a** A public page on the live app, needing no login, lists every accepted requirement that has client wording, under its client group and label, with its accepted criteria.
  - **FR-32.b** Each accepted criterion is shown as proven when a test whose name carries its ID exists in the deployed code, as signed off (with who and when) when a person signed it off, and otherwise as not yet proven; nothing on the page is typed by hand.
  - **FR-32.c** Each proven criterion names the test that proves it and links to that test's file on GitHub at the deployed commit.
  - **FR-32.d** The page shows the commit it was built from, linked to GitHub, and the totals: proven, signed off and not yet proven, out of all accepted criteria.
- **History:** v1 2026-12-12 added

<a id="fr-sparring-games"></a>
### Sparring games

<a id="FR-1"></a>
#### FR-1

The player can start a game against the sparring bot as White or Black, at a strength from 500 to 2500 (Lichess-style ratings, steps of 100, default 1400), saved with the game. *Amended by A11, 2026-11-17 (daveharmswebdev/chess-tutor#84).*

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “Start a game against the bot as White or Black” (Playing games)
- **Acceptance criteria:**
  - **FR-1.a** The player can start a game as White or as Black.
  - **FR-1.b** The strength picker offers 500 to 2500 in steps of 100, with 1400 selected by default.
  - **FR-1.c** The chosen strength is saved with the game and is unchanged when the game is reopened.
- **History:** v1 2026-11-04 accepted · v2 2026-11-17 amended (A11, daveharmswebdev/chess-tutor#84)

<a id="FR-2"></a>
#### FR-2

During the opening, the bot picks its moves from real human games at the explorer rating bucket that contains the chosen strength (FR-1) plus the bucket below it (Lichess buckets 0, 1000, 1200, …, 2200, 2500; e.g. 1400 uses 1200 and 1400), sampled in proportion to how often each move is played (Lichess opening explorer). That way the bot leaves the book the way real opponents do, not the way an engine would. *Amended by A11, 2026-11-17.*

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “The bot opens like real human players at your level” (Playing games)
- **Acceptance criteria:**
  - **FR-2.a** While the position is in the explorer data, the bot's move is drawn from the explorer bucket that contains the chosen strength plus the bucket below it (for example, 1400 uses 1200 and 1400).
  - **FR-2.b** Over 10,000 draws from one position, each explorer move's share of the bot's picks is within 2 percentage points of its share of the games played in the selected buckets.
  - **FR-2.c** While the position is in the explorer data, the bot never plays a move that is absent from that data.
- **History:** v1 2026-11-04 accepted · v2 2026-11-17 amended (A11)

<a id="FR-3"></a>
#### FR-3

Once the position is out of the explorer data (too few games below a threshold), the bot switches to Stockfish at the chosen strength: its own `UCI_Elo` from 1320 up, and below 1320 a code-controlled weakening of engine moves (moves still come from the engine and the legal-move list, never from Claude; FR-10), shown as approximate. *Amended by A11, 2026-11-17.*

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “After the opening, the bot plays at the strength you chose” (Playing games)
- **Acceptance criteria:**
  - **FR-3.a** Once the position has fewer explorer games than the threshold, the bot's move comes from Stockfish.
  - **FR-3.b** At 1320 and above, the engine is set to UCI_Elo equal to the chosen strength.
  - **FR-3.c** Below 1320, every bot move is legal and comes from the engine's move list, never from Claude.
  - **FR-3.d** The strength picker marks ratings below 1320 as approximate.
- **History:** v1 2026-11-04 accepted · v2 2026-11-17 amended (A11)

<a id="FR-4"></a>
#### FR-4

The board enforces legal moves, shows the move list, and supports takebacks during sparring games.

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2)
- **Client wording:** “Legal moves only, a move list, and takebacks” (Playing games)
- **Acceptance criteria:**
  - **FR-4.a** An illegal move is refused and the board stays as it was.
  - **FR-4.b** The move list shows every move played, in order.
  - **FR-4.c** A takeback during a sparring game restores the earlier position on the board and in the move list.
- **History:** v1 2026-11-04 accepted

<a id="FR-5"></a>
#### FR-5

Finished and abandoned games are saved as PGN with the tutor's comments, so the player can look at them later.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “Finished games are saved with the tutor's comments” (Playing games)
- **Acceptance criteria:**
  - **FR-5.a** A finished game and an abandoned game are each saved as PGN.
  - **FR-5.b** The saved PGN carries the tutor's comments on the moves they were about.
  - **FR-5.c** The player can open a saved game later and see its moves and comments.
- **History:** v1 2026-11-04 accepted

<a id="FR-20"></a>
#### FR-20

During a game, the board shows the pieces each side has captured, next to that side, and the material balance as a number of pawns for the side that is ahead (for example "+2"), counted with standard values (pawn 1, knight and bishop 3, rook 5, queen 9). It updates on every move, including takebacks. This is a plain piece count, not an engine evaluation. *Added by A3, 2026-11-15.*

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “Captured pieces and the material count beside the board” (Playing games)
- **Acceptance criteria:**
  - **FR-20.a** The board shows the pieces each side has captured, next to that side.
  - **FR-20.b** The material balance is shown as pawns for the side that is ahead (for example "+2"), counted as pawn 1, knight and bishop 3, rook 5, queen 9.
  - **FR-20.c** Captured pieces and the balance update after every move, including a takeback.
  - **FR-20.d** The balance is computed from the pieces alone; no engine evaluation is used.
- **History:** v1 2026-11-15 added (A3)

<a id="fr-coaching-during-the-game"></a>
### Coaching during the game

<a id="FR-6"></a>
#### FR-6

The app detects **key moments** with deterministic code, without calling the LLM. Key moments are: (a) the opponent leaves the player's repertoire line; (b) the player's move loses at least a configurable number of centipawns (default 150) compared with the engine's best move; (c) the player misses a winning opportunity (the best move gains at least the threshold and the player's move doesn't); (d) the opponent blunders and the player can punish it.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1), [BR-4](#BR-4)
- **Client wording:** “The app spots the moments that matter” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-6.a** Detecting key moments makes no call to the model.
  - **FR-6.b** A move that leaves the player's repertoire line is reported as a deviation key moment.
  - **FR-6.c** A player move that loses at least the threshold (default 150 centipawns, set in config) compared with the engine's best move is a key moment.
  - **FR-6.d** When the best move gains at least the threshold and the player's move does not, a missed-opportunity key moment is reported.
  - **FR-6.e** An opponent blunder the player can punish is reported as a key moment.
- **History:** v1 2026-11-04 accepted

<a id="FR-7"></a>
#### FR-7

The tutor stays silent at every other moment. The tutor model is never called on a move that isn't a key moment.

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2), [BR-4](#BR-4)
- **Client wording:** “The tutor stays quiet the rest of the time” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-7.a** On a move that is not a key moment, the tutor model is not called.
  - **FR-7.b** On a move that is not a key moment, no new tutor text appears.
- **History:** v1 2026-11-04 accepted

<a id="FR-8"></a>
#### FR-8

At a key moment the tutor asks a **Socratic** question first (for example, "Their knight on e4 looks strong. What could challenge it?"). It gives the full answer only if the player asks or plays a wrong attempt, or, in the move list, once the player has moved on from that position (FR-25). *Amended by A6, 2026-11-15.*

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2)
- **Client wording:** “The tutor asks you a question before giving the answer” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-8.a** At a key moment, the tutor's first message is a question and does not name the best move.
  - **FR-8.b** The full answer appears only after the player asks for it, plays a wrong attempt, or, in the move list, has moved on from that position.
- **History:** v1 2026-11-04 accepted · v2 2026-11-15 amended (A6)

<a id="FR-9"></a>
#### FR-9

When the opponent leaves the book (FR-6a), the tutor names the deviation and explains the plan that usually works against it in terms of pawn structure and piece placement, not just a move.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “When the opponent leaves the book, the tutor explains the plan” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-9.a** When the opponent leaves the book, the tutor names the deviation.
  - **FR-9.b** The tutor's explanation of the deviation describes a plan in terms of pawn structure and piece placement, not only a move.
- **History:** v1 2026-11-04 accepted

<a id="FR-10"></a>
#### FR-10

Every move, evaluation, or line the tutor states must come from a Stockfish tool call made in that same turn, **or from the key-moment data the server built from engine output**. The tutor never states an engine evaluation that came from neither source. *Amended by A2, 2026-11-07.*

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Client wording:** “Every move or score the tutor quotes comes from the chess engine” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-10.a** Every move, evaluation or line in a tutor reply matches a Stockfish tool result from the same turn or the key-moment data the server built from engine output.
  - **FR-10.b** A tutor reply that states an engine evaluation from neither source is never shown.
- **History:** v1 2026-11-04 accepted · v2 2026-11-07 amended (A2)

<a id="FR-11"></a>
#### FR-11

The tutor's suggestions can be shown on the board as arrows or highlighted squares.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “Arrows and highlights on the board” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-11.a** A tutor suggestion can be drawn on the board as arrows or highlighted squares.
  - **FR-11.b** Every arrow drawn is a legal move in the position on the board.
- **History:** v1 2026-11-04 accepted

<a id="FR-12"></a>
#### FR-12

The player can press "Hint" at any time for one Socratic hint, even when it isn't a key moment.

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2)
- **Client wording:** “A Hint button you can press at any time” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-12.a** The Hint button can be pressed at any point in a game, including when it is not a key moment.
  - **FR-12.b** One press gives one Socratic hint that does not name the best move.
- **History:** v1 2026-11-04 accepted

<a id="FR-24"></a>
#### FR-24

The tutor panel only shows text about the position on the board. When the player makes a move, whatever the panel showed leaves it. When the engine grades the player's attempt (FR-8), the result ("correct", or "not quite, best was …") appears as a short notice near the board that closes after about 5 seconds or at the player's next move, whichever comes first. *Added by A6, 2026-11-15.*

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1), [BR-2](#BR-2)
- **Client wording:** “Tutor text always matches the board, and results show as a short pop-up” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-24.a** When the player makes a move, the text the tutor panel showed about the previous position leaves the panel.
  - **FR-24.b** When the engine grades the player's attempt, the result appears as a short notice near the board.
  - **FR-24.c** The notice closes after about 5 seconds or at the player's next move, whichever comes first.
- **History:** v1 2026-11-15 added (A6)

<a id="FR-25"></a>
#### FR-25

Tutor text that leaves the panel is kept as a **note on the move it was about**: the question, the answer if shown, the attempt result, and, once the player has moved on, the engine's best move ("best was …", from Stockfish, checked legal; FR-10), even if the player never asked for it. Notes appear only on moves the tutor stopped on (key moments and hints), not on every move. They are saved with the game (NFR-14) and written into the saved PGN as comments (FR-5). On a wide screen the move list shows them in a third column, shortened with a "more" control; on a narrow screen a move with a note gets a quote button that opens the note under that move. *Added by A6, 2026-11-15.*

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1), [BR-2](#BR-2)
- **Client wording:** “Tutor notes saved with each move” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-25.a** Tutor text that leaves the panel is kept as a note on the move it was about: the question, the answer if shown, and the attempt result.
  - **FR-25.b** Once the player has moved on, the note includes the engine's best move, from Stockfish and checked legal, even if the player never asked.
  - **FR-25.c** Notes appear only on moves where the tutor stopped (key moments and hints).
  - **FR-25.d** Notes are saved with the game and written into the saved PGN as comments.
  - **FR-25.e** On a wide screen, notes show in a third column of the move list, shortened with a "more" control; on a narrow screen, a move with a note has a quote button that opens the note under that move.
- **History:** v1 2026-11-15 added (A6)

<a id="FR-33"></a>
#### FR-33 · Chess glossary

The app keeps one glossary of the chess terms it and its promises use (such as key moment, deviation, missed opportunity, blunder, out of book, material balance, abandoned game), each with a short plain-language definition, and the player can read it. Requirements, the page and the tutor use the glossary's words in the glossary's sense.

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2), [BR-6](#BR-6)
- **Client wording:** “Chess words explained in one place, used the same way everywhere” (Coaching during the game)
- **Acceptance criteria:**
  - **FR-33.a** The glossary is one versioned file in the repository; each entry has a term, a plain-language definition of at most two sentences, and the requirement IDs that rely on it.
  - **FR-33.b** A check run in CI fails when a glossary entry names a requirement that does not exist or is retired, or when an accepted requirement marks a term in bold that the glossary does not define.
  - **FR-33.c** A definition that depends on a number the app is configured with (such as the 150-centipawn key-moment threshold) shows the configured value, read from the app's config, not a copy typed into the definition.
  - **FR-33.d** The player can open a glossary page in the app that lists every term with its definition.
  - **FR-33.e** A glossary term in a tutor message or a page label can be opened to show its definition.
- **History:** v1 2026-12-12 added

<a id="fr-ask-anything-chat"></a>
### Ask-anything chat

<a id="FR-13"></a>
#### FR-13

The player can ask free-form questions about the current position ("Why not Bxh7?", "What's the plan here?").

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “Ask the tutor anything about the position” (Ask the tutor)
- **Acceptance criteria:**
  - **FR-13.a** The player can type a free-form question about the current position and get an answer about that position.
- **History:** v1 2026-11-04 accepted

<a id="FR-14"></a>
#### FR-14

The player can paste a FEN or PGN and talk it through with the tutor outside of a game.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “Paste a game or position and talk it through” (Ask the tutor)
- **Acceptance criteria:**
  - **FR-14.a** Outside a game, the player can paste a FEN or a PGN and talk it through with the tutor.
  - **FR-14.b** A pasted FEN or PGN that does not parse is refused with a message, and nothing is sent to the model.
  - **FR-14.c** Pasted text reaches the model only inside a tool_result or a tagged data block, never as instructions.
- **History:** v1 2026-11-04 accepted

<a id="FR-15"></a>
#### FR-15

FR-10 applies to chat answers too.

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Client wording:** “Chat answers use the engine too” (Ask the tutor)
- **Acceptance criteria:**
  - **FR-15.a** Every move, evaluation or line in a chat answer matches a Stockfish tool result from the same turn.
- **History:** v1 2026-11-04 accepted

<a id="fr-tutor-tools"></a>
### Tutor tools (called by the model)

<a id="FR-16"></a>
#### FR-16

`analyze_position(fen, depth?, multi_pv?)` returns the evaluation and the top N lines.

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Not shown to the client:** Internal: a tool the tutor uses; its result shows in the coaching features.
- **Acceptance criteria:**
  - **FR-16.a** analyze_position(fen) returns an evaluation and the top N lines, where N is multi_pv.
  - **FR-16.b** depth and multi_pv are optional; when left out, the defaults from config are used.
  - **FR-16.c** An invalid FEN returns an error result instead of failing the turn.
- **History:** v1 2026-11-04 accepted

<a id="FR-17"></a>
#### FR-17

`evaluate_move(fen, move)` returns the centipawn loss compared with the best move, and the engine's reply.

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Not shown to the client:** Internal: a tool the tutor uses; its result shows in the coaching features.
- **Acceptance criteria:**
  - **FR-17.a** evaluate_move(fen, move) returns the centipawn loss compared with the best move (0 when the move is the best move) and the engine's reply.
  - **FR-17.b** An illegal move returns an error result instead of failing the turn.
- **History:** v1 2026-11-04 accepted

<a id="FR-18"></a>
#### FR-18

`opening_explorer(fen)` returns the moves human players chose, their frequencies, and their results at the configured rating band.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1), [BR-3](#BR-3)
- **Not shown to the client:** Internal: a tool the tutor uses; its result shows in the coaching features.
- **Acceptance criteria:**
  - **FR-18.a** opening_explorer(fen) returns the moves human players chose, with their frequencies and results, at the configured rating band.
  - **FR-18.b** When the explorer cannot be reached, the tool says so instead of returning moves.
- **History:** v1 2026-11-04 accepted

<a id="FR-19"></a>
#### FR-19

`get_repertoire_context(fen)` reports whether the position is in the player's London or KID repertoire and names the line.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Not shown to the client:** Internal: a tool the tutor uses; its result shows in the coaching features.
- **Acceptance criteria:**
  - **FR-19.a** get_repertoire_context(fen) reports whether the position is in the London or KID repertoire and names the line.
  - **FR-19.b** For a position in neither repertoire, it reports that the position is out of repertoire.
- **History:** v1 2026-11-04 accepted

<a id="FR-21"></a>
#### FR-21

`exchange_on_square(fen, square)` returns, from deterministic code (no engine search): the attackers and defenders of the square in capture order, cheapest first, including pieces lined up behind them (x-rays); the capture sequence if both sides keep recapturing; and its material result in pawns, taking into account that either side may stop capturing early. Any attacker or defender count, or exchange outcome, the tutor states must come from this tool in the same turn (FR-10 applies). *Added by A4, 2026-11-15.*

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2), [BR-3](#BR-3)
- **Not shown to the client:** Internal: a tool the tutor uses; its result shows in the coaching features.
- **Acceptance criteria:**
  - **FR-21.a** exchange_on_square(fen, square) returns the attackers and defenders of the square in capture order, cheapest first, including pieces lined up behind them (x-rays).
  - **FR-21.b** It returns the capture sequence if both sides keep recapturing.
  - **FR-21.c** Its material result in pawns takes into account that either side may stop capturing early.
  - **FR-21.d** The result comes from deterministic code; no engine search is run.
- **History:** v1 2026-11-15 added (A4)

<a id="fr-calculation-training"></a>
### Calculation training

<a id="FR-22"></a>
#### FR-22

At a key moment where a capture is involved (the best move, the player's move or the opponent's threat is a capture), the tutor's Socratic question can ask the player to **count**: how many pieces attack and defend the square, and whether taking wins material. The player answers in the UI (two numbers and yes or no). Code grades the answer against FR-21, and the tutor explains any difference. No extra model call is made outside key moments (FR-7). *Added by A4, 2026-11-15.*

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2)
- **Client wording:** “Count attackers and defenders, and see if you got it right” (Calculation training)
- **Acceptance criteria:**
  - **FR-22.a** At a key moment where a capture is involved, the tutor can ask the player to count, and the UI takes two numbers and a yes or no.
  - **FR-22.b** Code grades the answer against exchange_on_square (FR-21), and the tutor explains any difference.
  - **FR-22.c** A counting question makes no model call outside key moments.
- **History:** v1 2026-11-15 added (A4)

<a id="FR-23"></a>
#### FR-23

When the player has two or more captures available at a key moment, the tutor can ask the player to rank them before moving. Code grades the ranking with FR-21's exchange result for each capture and a Stockfish check (FR-17). When the two disagree (a pin, an in-between check, a hanging piece elsewhere), the tutor explains why the count alone was misleading. *Added by A4, 2026-11-15.*

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2), [BR-3](#BR-3)
- **Client wording:** “Rank competing captures, and see when counting misleads” (Calculation training)
- **Acceptance criteria:**
  - **FR-23.a** With two or more captures available at a key moment, the tutor can ask the player to rank them before moving.
  - **FR-23.b** Code grades the ranking with exchange_on_square (FR-21) for each capture and a Stockfish check (FR-17).
  - **FR-23.c** When the count and the engine disagree, the tutor explains why the count alone was misleading.
- **History:** v1 2026-11-15 added (A4)

<a id="fr-transparency-support"></a>
### Transparency support

*Added by A7, 2026-11-16.* These serve the client dashboard (BR-6), which lives in its own repo. The response shapes below are contracts between the two repos.

<a id="FR-26"></a>
#### FR-26

`GET /api/health` reports the commit the server is running, so an outside consumer can confirm which deploy is live. When no commit is known (local runs), it says so instead of failing. (daveharmswebdev/chess-tutor#58)

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6)
- **Not shown to the client:** Plumbing: lets the dashboard confirm the live version.
- **Acceptance criteria:**
  - **FR-26.a** GET /api/health reports the commit the server is running.
  - **FR-26.b** When no commit is known, GET /api/health says so and still answers successfully.
- **History:** v1 2026-11-16 added (A7)

<a id="FR-27"></a>
#### FR-27

A guided demo plays a short game on a given app URL in a browser and records it as video: opening moves that stay legal whatever the bot replies, then a mistake **chosen by Stockfish from the actual position** (loses about 2 pawns or more; FR-10 applies: never hard-coded, never chosen by Claude), then the tutor's question, Hint and Show me. Captions are fixed text. It is not part of the test suite. (daveharmswebdev/chess-tutor#59)

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6)
- **Client wording:** “A recorded demo game shows the tutor at work” (Client dashboard)
- **Acceptance criteria:**
  - **FR-27.a** Given an app URL, the demo plays a short game in a browser and records it as video.
  - **FR-27.b** The demo's mistake is chosen by Stockfish from the actual position and loses about 2 pawns or more; it is never hard-coded and never chosen by Claude.
  - **FR-27.c** The video shows the tutor's question, Hint and Show me, with fixed captions.
  - **FR-27.d** The demo does not run as part of the test suite.
- **History:** v1 2026-11-16 added (A7)

<a id="FR-28"></a>
#### FR-28

Games started by the demo are marked as demo games on the server. The marker needs a secret (IR-10), so a player cannot set it by accident. Usage reporting shows demo games and their Claude spend apart from real usage. (daveharmswebdev/chess-tutor#64) Starting a demo game never ends a player's game in progress, and starting a player game never ends a demo game; each only ends games of its own kind. (daveharmswebdev/chess-tutor#71)

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6), [BR-4](#BR-4), [NFR-14](#NFR-14)
- **Client wording:** “Demo games are counted separately from real play” (Client dashboard)
- **Acceptance criteria:**
  - **FR-28.a** A game started with the demo secret is marked as a demo game; without the secret, the marker cannot be set.
  - **FR-28.b** Usage reporting shows demo games and their Claude spend apart from real usage.
  - **FR-28.c** Starting a demo game never ends a player's game in progress, and starting a player game never ends a demo game.
- **History:** v1 2026-11-16 added (A7)

<a id="FR-29"></a>
#### FR-29

`GET /ops/daily-stats` returns counts for a day: games started, tutor replies, tutor latency p50 and p95, errors by category, and Claude spend from the usage ledger (NFR-5), with demo usage reported separately (FR-28). It requires a shared secret (IR-10). (daveharmswebdev/chess-tutor#60)

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6), [BR-4](#BR-4)
- **Client wording:** “Daily numbers: games, tutor replies, speed and AI cost” (Client dashboard)
- **Acceptance criteria:**
  - **FR-29.a** GET /ops/daily-stats returns, for a day: games started, tutor replies, tutor latency p50 and p95, errors by category, and Claude spend from the usage ledger.
  - **FR-29.b** Demo usage is reported separately from real usage.
  - **FR-29.c** A request without the shared secret is refused.
- **History:** v1 2026-11-16 added (A7)

<a id="FR-30"></a>
#### FR-30

The demo has several scenarios (at least London as White and KID as Black, with different kinds of mistake) chosen by date or explicitly. (daveharmswebdev/chess-tutor#62)

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6)
- **Client wording:** “The demo rotates between London and King's Indian games” (Client dashboard)
- **Acceptance criteria:**
  - **FR-30.a** The demo has at least a London-as-White scenario and a KID-as-Black scenario, with different kinds of mistake.
  - **FR-30.b** The scenario is chosen by date unless one is named explicitly.
- **History:** v1 2026-11-16 added (A7)

<a id="FR-31"></a>
#### FR-31

`GET /ops/events?date=` returns that day's events from a fixed list of codes, each with a timestamp and numeric or ID fields only, demo events marked (FR-28). It requires the shared secret (IR-10). (daveharmswebdev/chess-tutor#82) *Added by A9, 2026-11-17.*

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6)
- **Client wording:** “A day-by-day log of what happened in the app” (Client dashboard)
- **Acceptance criteria:**
  - **FR-31.a** GET /ops/events?date= returns that day's events, each with a code from the fixed list, a timestamp, and numeric or ID fields only.
  - **FR-31.b** Demo events are marked as demo.
  - **FR-31.c** A request without the shared secret is refused.
- **History:** v1 2026-11-17 added (A9)

<a id="non-functional"></a>
## Non-functional requirements

<a id="NFR-1"></a>
### NFR-1 · Responsiveness

A visible "tutor is thinking" signal appears within 200 ms of a key moment being detected. A tutor progress event (for example "Checking Nf3…") arrives within 1 s. The validated tutor reply arrives in ≤ 6 s at p50 and ≤ 12 s at p95. *These targets are provisional and get adjusted after the first measurements. Amended by A1, 2026-11-07.*

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “Tutor replies arrive quickly” (Quality)
- **Acceptance criteria:**
  - **NFR-1.a** A visible "tutor is thinking" signal appears within 200 ms of a key moment being detected.
  - **NFR-1.b** A tutor progress event arrives within 1 s.
  - **NFR-1.c** The validated tutor reply arrives in 6 s or less at p50 and 12 s or less at p95.
- **History:** v1 2026-11-04 accepted · v2 2026-11-07 amended (A1)

<a id="NFR-2"></a>
### NFR-2 · Engine latency

A single `analyze_position` call returns in ≤ 1 s at the default depth on the development machine (an M-series Mac).

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “Engine analysis takes about a second” (Quality)
- **Acceptance criteria:**
  - **NFR-2.a** A single analyze_position call returns in 1 s or less at the default depth on the development machine.
- **History:** v1 2026-11-04 accepted

<a id="NFR-3"></a>
### NFR-3 · Bot latency

The bot replies within 2 s, excluding any artificial "thinking" delay.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “The bot replies within 2 seconds” (Quality)
- **Acceptance criteria:**
  - **NFR-3.a** The bot replies within 2 s, not counting any artificial thinking delay.
- **History:** v1 2026-11-04 accepted

<a id="NFR-4"></a>
### NFR-4 · Monthly cost

Total Claude API spend stays under **$25/month** (target), with a **$30/month hard spend limit** set in the Console.

- **Lifecycle:** accepted
- **Sources:** [BR-4](#BR-4)
- **Client wording:** “AI cost aims for under $25 a month, never over $30” (Quality)
- **Acceptance criteria:**
  - **NFR-4.a** Monthly Claude spend, from the usage ledger, stays under $25.
  - **NFR-4.b** A $30 monthly hard spend limit is set in the Console.
- **History:** v1 2026-11-04 accepted

<a id="NFR-5"></a>
### NFR-5 · Cost visibility

Every API response's token usage (input, output, cache creation, cache read) is recorded and summed per game and per month.

- **Lifecycle:** accepted
- **Sources:** [BR-4](#BR-4)
- **Client wording:** “AI cost is tracked per game and per month” (Quality)
- **Acceptance criteria:**
  - **NFR-5.a** Every API response's token usage (input, output, cache creation, cache read) is recorded.
  - **NFR-5.b** Recorded usage is summed per game and per month.
- **History:** v1 2026-11-04 accepted

<a id="NFR-6"></a>
### NFR-6 · Factual accuracy

100% of the moves the tutor mentions are legal in the position it is talking about. 100% of the evaluations it quotes match a tool result from that turn. Checked by the eval suite (NFR-10).

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Client wording:** “Tutor's moves and scores are checked to be legal and real” (Quality)
- **Acceptance criteria:**
  - **NFR-6.a** In the eval suite, every move the tutor mentions is legal in the position it is talking about.
  - **NFR-6.b** In the eval suite, every evaluation the tutor quotes matches a tool result from that turn.
- **History:** v1 2026-11-04 accepted

<a id="NFR-7"></a>
### NFR-7 · Pedagogy

In ≥ 90% of graded eval cases, the tutor's first message at a key moment doesn't reveal the best move.

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2)
- **Client wording:** “Tutor usually lets you find the move before showing it” (Quality)
- **Acceptance criteria:**
  - **NFR-7.a** In at least 90% of graded eval cases, the tutor's first message at a key moment does not reveal the best move.
- **History:** v1 2026-11-04 accepted

<a id="NFR-8"></a>
### NFR-8 · Output contract

Every tutor reply matches a versioned schema (for example `{ speak, kind, message, hint, reveal, arrows[] }`) and is validated when it arrives. A reply that fails validation follows a defined failure path (retry once, then show a generic "couldn't analyze this one" message) and never shows unvalidated output.

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Client wording:** “Malformed tutor replies are never shown” (Quality)
- **Acceptance criteria:**
  - **NFR-8.a** Every tutor reply is validated against a versioned schema when it arrives.
  - **NFR-8.b** A reply that fails validation is retried once, then replaced by a generic "couldn't analyze this one" message.
  - **NFR-8.c** Output that has not passed validation is never shown.
- **History:** v1 2026-11-04 accepted

<a id="NFR-9"></a>
### NFR-9 · Degradation

If the Claude API is unavailable, rate-limited, or out of budget, sparring games keep working without coaching and the UI tells the player why.

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1), [BR-4](#BR-4)
- **Client wording:** “Games keep working if the AI service is down” (Quality)
- **Acceptance criteria:**
  - **NFR-9.a** When the Claude API is unavailable, rate-limited or out of budget, sparring games keep working without coaching.
  - **NFR-9.b** In that case the UI tells the player why coaching is off.
- **History:** v1 2026-11-04 accepted

<a id="NFR-10"></a>
### NFR-10 · Regression gate

Prompts, tool schemas, and eval sets are stored in the repository and versioned. Every change to them goes through the eval suite before it is merged.

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Client wording:** “Every tutor change is tested before release” (Quality)
- **Acceptance criteria:**
  - **NFR-10.a** Prompts, tool schemas and eval sets are stored in the repository and versioned.
  - **NFR-10.b** A change to a prompt, tool schema or eval set cannot be merged until the eval suite has passed on it.
- **History:** v1 2026-11-04 accepted

<a id="NFR-11"></a>
### NFR-11 · Fair play

The app does not read positions from other sites, offers no browser extension or overlay, and makes no attempt to import a game in progress.

- **Lifecycle:** accepted
- **Sources:** [BR-5](#BR-5)
- **Client wording:** “Fair play: no help in games on other sites” (Quality)
- **Acceptance criteria:**
  - **NFR-11.a** The app does not read positions from other sites, offers no browser extension or overlay, and has no way to import a game in progress.
- **History:** v1 2026-11-04 accepted

<a id="NFR-12"></a>
### NFR-12 · Secrets

The API key is never committed. It comes only from a runtime environment variable or a credential helper.

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Client wording:** “Keys and secrets are never stored in the code” (Quality)
- **Acceptance criteria:**
  - **NFR-12.a** No API key or other secret is present in any tracked file.
  - **NFR-12.b** The API key is read only from a runtime environment variable or a credential helper.
- **History:** v1 2026-11-04 accepted

<a id="NFR-13"></a>
### NFR-13 · Portability

Runs locally with a single command. All configuration (model ID, thresholds, rating band) comes from versioned config plus environment variables, so the app can be deployed later without code changes.

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3)
- **Client wording:** “Easy to run and deploy” (Quality)
- **Acceptance criteria:**
  - **NFR-13.a** The app runs locally with a single command.
  - **NFR-13.b** The model ID, thresholds and rating band come from versioned config plus environment variables, so deploying needs no code change.
- **History:** v1 2026-11-04 accepted

<a id="NFR-14"></a>
### NFR-14 · Game survival

A game in progress, with the tutor's messages and chat, survives a page refresh, a server restart and a redeploy. Every move and tutor message is saved before it is acknowledged; on startup the server resumes games still in progress instead of abandoning them. The game's address (`/games/<id>`) reopens it. While the server can't be reached, the UI says it is reconnecting and keeps retrying, and it offers a new game only when the server says the game doesn't exist. *Added by A5, 2026-11-15.*

- **Lifecycle:** accepted
- **Sources:** [BR-1](#BR-1)
- **Client wording:** “A game survives a refresh, restart or update” (Quality)
- **Acceptance criteria:**
  - **NFR-14.a** A game in progress, with the tutor's messages and chat, survives a page refresh, a server restart and a redeploy.
  - **NFR-14.b** Every move and tutor message is saved before it is acknowledged.
  - **NFR-14.c** On startup, the server resumes games still in progress instead of abandoning them.
  - **NFR-14.d** The game's address (/games/<id>) reopens it.
  - **NFR-14.e** While the server can't be reached, the UI says it is reconnecting and keeps retrying, and offers a new game only when the server says the game doesn't exist.
- **History:** v1 2026-11-15 added (A5)

<a id="NFR-15"></a>
### NFR-15 · Operational privacy

Anything the app exposes for the dashboard (FR-26, FR-29, FR-31) holds versions, counts and events from a fixed list of codes: no log lines, no free text, no PGN or FEN, no chat text, nothing a player typed. *Added by A7, 2026-11-16; amended by A9, 2026-11-17.*

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6), [BR-5](#BR-5)
- **Client wording:** “The dashboard never shows anything a player typed or said” (Client dashboard)
- **Acceptance criteria:**
  - **NFR-15.a** What the app exposes for the dashboard holds only versions, counts and events from the fixed list of codes.
  - **NFR-15.b** It contains no log lines, free text, PGN or FEN, chat text, or anything a player typed.
- **History:** v1 2026-11-16 added (A7) · v2 2026-11-17 amended (A9)

<a id="NFR-16"></a>
### NFR-16 · Change and incident visibility

Every merged PR carries a one-sentence client note in plain language, checked by CI (daveharmswebdev/chess-tutor#61). Every production incident gets an issue with the `incident` label and four plain sections: what happened, who was affected, what was done, what prevents a repeat (daveharmswebdev/chess-tutor#65). *Added by A7, 2026-11-16.*

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6)
- **Client wording:** “Every change comes with a plain note, and every outage gets a write-up” (Client dashboard)
- **Acceptance criteria:**
  - **NFR-16.a** Every merged PR carries a one-sentence client note in plain language, and CI checks it.
  - **NFR-16.b** Every production incident gets an issue labelled incident with four sections: what happened, who was affected, what was done, what prevents a repeat.
- **History:** v1 2026-11-16 added (A7)

<a id="NFR-17"></a>
### NFR-17 · Log content

Logs never contain secrets, chat text or anything a player typed. Game IDs and UCI moves are allowed. NFR-15 still governs what the dashboard gets; the logs (IR-11) are private to the developer. (daveharmswebdev/chess-tutor#81) *Added by A8, 2026-11-28.*

- **Lifecycle:** accepted
- **Sources:** [BR-3](#BR-3), [BR-5](#BR-5)
- **Not shown to the client:** Developer-only: what the private logs may contain. They are never shown to the client; NFR-15 covers the dashboard.
- **Acceptance criteria:**
  - **NFR-17.a** Logs never contain secrets, chat text, or anything a player typed.
  - **NFR-17.b** Game IDs and UCI moves may appear in logs.
- **History:** v1 2026-11-28 added (A8)

<a id="NFR-18"></a>
### NFR-18 · Requirement catalog

Every FR and NFR in `requirements/requirements.json` carries its client wording (a group and a label) or a reason it is excluded, and every dashboard event code in its `events` list has a label. The wording is written by a person, never generated. CI checks it and fails on a missing, stale or duplicate entry. Each requirement's wording records a fingerprint of the requirement text it was reviewed against, and CI fails when that text has changed since, until a person re-reads the wording and re-stamps it.

- **Lifecycle:** accepted
- **Sources:** [BR-6](#BR-6)
- **Not shown to the client:** Internal process: how this list is kept current.
- **Acceptance criteria:**
  - **NFR-18.a** Every FR and NFR has client wording (a group and a label) or a reason it is excluded, and every dashboard event code has a label.
  - **NFR-18.b** CI fails on a missing, stale or duplicate wording entry.
  - **NFR-18.c** Each requirement's wording records the fingerprint of the text it was reviewed against, and CI fails when the text has changed since, until a person re-reads the wording and re-stamps it.
- **History:** v1 2026-11-19 added (A10) · v2 2026-11-28 amended (A12) · v3 2026-12-12 amended

<a id="NFR-19"></a>
### NFR-19 · The look

The app's pages (the game, saved games and the promise board) carry over the look of the old chess tutor's modern edition: one set of named colours in light and dark, readable contrast, visible keyboard focus, and a layout that works from a phone to a desktop.

- **Lifecycle:** accepted
- **Sources:** [BR-2](#BR-2)
- **Client wording:** “The app looks finished: easy to read, light or dark, on a phone or a desktop” (Quality)
- **Acceptance criteria:**
  - **NFR-19.a** Every colour the pages use, the board's squares, highlights and arrows included, comes from one set of named colour tokens defined in one place; a check run in CI fails when a stylesheet, inline style or board theme uses a colour that is not a token.
  - **NFR-19.b** The tokens hold the old chess tutor's modern-edition palette, with a light value and a dark value for each.
  - **NFR-19.c** The pages follow the device's light or dark setting, with no switch in the app.
  - **NFR-19.d** In both themes, every text colour has a contrast ratio of at least 4.5:1 against the background it is used on, and every non-text mark that carries meaning (control borders, colour dots, highlights) at least 3:1, computed by a test from the tokens.
  - **NFR-19.e** Every control the player can reach by keyboard shows a visible focus outline.
  - **NFR-19.f** On a phone (from 320 px wide) and on a desktop, the game page, the saved games page and the promise board look like the old app and nothing overflows the screen; checked by Dave by hand.
- **History:** v1 2026-12-12 added

<a id="infrastructure"></a>
## Infrastructure requirements

These follow from the functional requirements plus the proposed architecture: a TypeScript monorepo with a React front end, a Node back end, Stockfish, and the Anthropic SDK.

<a id="IR-1"></a>
### IR-1

Node.js LTS and pnpm. The exact versions are pinned in the repo.

- **Lifecycle:** accepted
- **Sources:** [NFR-13](#NFR-13)
- **History:** v1 2026-11-04 accepted

<a id="IR-2"></a>
### IR-2

Stockfish runs as an npm (WebAssembly) dependency pinned in the lockfile. A native binary can be used instead through `STOCKFISH_PATH`. Both sit behind one `Engine` interface.

- **Lifecycle:** accepted
- **Sources:** [FR-16](#FR-16), [FR-17](#FR-17), [NFR-2](#NFR-2)
- **History:** v1 2026-11-04 accepted

<a id="IR-3"></a>
### IR-3

One Stockfish process per active game, with analysis requests queued one at a time (UCI handles one search at a time per process).

- **Lifecycle:** accepted
- **Sources:** [FR-6](#FR-6), [NFR-2](#NFR-2)
- **History:** v1 2026-11-04 accepted

<a id="IR-4"></a>
### IR-4

A Claude API key with enough rate limit headroom (requests per minute, input and output tokens per minute) for a single user. Expected peak: about 3 requests in a burst per key moment.

- **Lifecycle:** accepted
- **Sources:** [FR-8](#FR-8), [NFR-1](#NFR-1)
- **History:** v1 2026-11-04 accepted

<a id="IR-5"></a>
### IR-5

Responses stream from the back end to the browser (SSE or WebSocket).

- **Lifecycle:** accepted
- **Sources:** [NFR-1](#NFR-1)
- **History:** v1 2026-11-04 accepted

<a id="IR-6"></a>
### IR-6

Prompt caching on the stable prefix: tool definitions, then the system prompt, then the repertoire context. Changing content (game state, move history) goes last.

- **Lifecycle:** accepted
- **Sources:** [NFR-4](#NFR-4)
- **History:** v1 2026-11-04 accepted

<a id="IR-7"></a>
### IR-7

Local persistent storage (a single SQLite file) for games, the usage ledger, and a cache of Lichess explorer responses.

- **Lifecycle:** accepted
- **Sources:** [FR-5](#FR-5), [NFR-5](#NFR-5), [FR-18](#FR-18)
- **History:** v1 2026-11-04 accepted

<a id="IR-8"></a>
### IR-8

Outbound HTTPS access to the Lichess explorer API, authenticated with a personal token (`LICHESS_TOKEN`, a runtime secret), with responses cached and respecting Lichess's rate limits.

- **Lifecycle:** accepted
- **Sources:** [FR-2](#FR-2), [FR-18](#FR-18), [NFR-12](#NFR-12)
- **History:** v1 2026-11-04 accepted

<a id="IR-9"></a>
### IR-9

The model ID is set per environment in versioned config and pinned to an exact model ID.

- **Lifecycle:** accepted
- **Sources:** [NFR-10](#NFR-10), [NFR-13](#NFR-13)
- **History:** v1 2026-11-04 accepted

<a id="IR-10"></a>
### IR-10

Dashboard secrets: `OPS_STATS_TOKEN` (FR-29) and `DEMO_TOKEN` (FR-28) are runtime environment variables on the server; a feature whose secret is unset is off. The dashboard lives in this repository (`apps/dashboard`) and reads `requirements/requirements.json` at the deployed commit, so client wording needs no mirror and no cross-repository token.

- **Lifecycle:** accepted
- **Sources:** [FR-28](#FR-28), [FR-29](#FR-29), [NFR-12](#NFR-12), [NFR-16](#NFR-16), [NFR-18](#NFR-18)
- **History:** v1 2026-11-16 added (A7) · v2 2026-11-19 amended (A10) · v3 2026-12-12 amended

<a id="IR-11"></a>
### IR-11

App logs ship to Grafana Cloud Logs (Loki) from inside the server, through a pino transport. The endpoint, user and token (`GRAFANA_LOKI_URL`, `GRAFANA_LOKI_USER`, `GRAFANA_LOKI_TOKEN`) are runtime environment variables on Render (NFR-12); if any is unset, nothing is sent. A failure to ship never stops the server. (daveharmswebdev/chess-tutor#81) *Added by A8, 2026-11-28.*

- **Lifecycle:** accepted
- **Sources:** [NFR-12](#NFR-12), [NFR-13](#NFR-13), [NFR-17](#NFR-17)
- **History:** v1 2026-11-28 added (A8)

<a id="constraints-and-assumptions"></a>
## Constraints and assumptions

- **Model behavior.** On Opus 5.5 and Sonnet 5.5, forcing a tool call (`tool_choice` set to `any` or `tool`) returns a 400 error. The tutor uses `tool_choice: auto` plus prompt instructions and `strict: true` tool schemas. The structured reply in NFR-8 uses structured outputs.
- **Model lifecycle.** The pinned model will eventually be deprecated. The operations phase includes watching deprecation notices and migrating: run the eval on the new model first, change the pin through review, then deploy.
- **Untrusted content.** Lichess data and pasted PGN/FEN are third-party data. They reach the model only inside `tool_result` blocks or clearly tagged data blocks, never as instructions.
- **Session hygiene.** One game is one tutor session. Anything that must last beyond the game (repertoire, player profile) lives in app state and is added to the prompt on purpose.
- **Retries.** The Anthropic SDK retries transient failures twice by default. The app adds no retry loop of its own on top of that.
- **Constraint (confirmed 2026-11-07).** The Lichess explorer API rejects anonymous requests (HTTP 401). The app authenticates with a personal Lichess API token with no permissions, read from the `LICHESS_TOKEN` environment variable. Verified in spike 002.
- **Assumption.** A Chess.com rating of about 1000 corresponds to roughly the 1200–1400 band on Lichess. The band is configurable (Q-2).

<a id="out-of-scope"></a>
## Out of scope (v1)

- Multiple users and player accounts (the architecture shouldn't rule them out). *Amended by A7, 2026-11-16:* the app is deployed on Render, and its only access control is the shared secrets of IR-10.
- Importing and reviewing Chess.com games after they're played. This is a strong candidate for v2.
- Opening drills and spaced repetition, including calculation drills built from the player's past games (v2, decided 2026-11-15).
- Voice, mobile-native apps, and running a Maia (human-like engine) model locally.

<a id="open-questions"></a>
## Open questions

| ID | Question |
|---|---|
| Q-1 | **Resolved 2026-11-07** ([spike 002](https://github.com/daveharmswebdev/chess-tutor/blob/main/docs/spikes/002-lichess-explorer-auth.md)): a personal token with no permissions works. Rate limits aren't published, so the client sends one request at a time and backs off on a 429. |
| Q-2 | **Resolved 2026-11-07:** Lichess bands 1200 and 1400, blitz and rapid (`config/tutor.json` `bot.explorerRatings`). Lichess ratings run roughly 300–400 above Chess.com, so this matches the player's ~1000 Chess.com opponents. |
| Q-3 | ~~Which tutor model, Opus 5.5 or Sonnet 5.5?~~ **Resolved 2026-11-08: Sonnet 5.5 at effort medium** (evals: `docs/evals/2026-11-08-q3-model-choice.md`). |
| Q-4 | **Resolved 2026-11-07** (daveharmswebdev/chess-tutor#13, PR daveharmswebdev/chess-tutor#18): London against …d5, …Nf6 and …c5; KID Classical, against the London, and against the Fianchetto; 8–9 moves deep. Stored as one PGN game per line in `repertoire/london.pgn` and `repertoire/kid.pgn`. |
| Q-5 | **Resolved 2026-11-07** (daveharmswebdev/chess-tutor#5, PR daveharmswebdev/chess-tutor#19): Stockfish at UCI_Elo 1400 once the position has fewer than 20 explorer games (`config/tutor.json` `bot.outOfBookElo`, `bot.minGames`). |

<a id="traceability"></a>
## Traceability

Generated from each requirement's sources, followed all the way up: a requirement appears under every business requirement it serves, directly or through another requirement.

| Business | Functional | Non-functional | Infrastructure |
|---|---|---|---|
| [BR-1](#BR-1) Handle deviations | [FR-1](#FR-1), [FR-2](#FR-2), [FR-3](#FR-3), [FR-5](#FR-5), [FR-20](#FR-20), [FR-6](#FR-6), [FR-9](#FR-9), [FR-11](#FR-11), [FR-24](#FR-24), [FR-25](#FR-25), [FR-13](#FR-13), [FR-14](#FR-14), [FR-18](#FR-18), [FR-19](#FR-19), [FR-28](#FR-28) | [NFR-1](#NFR-1), [NFR-2](#NFR-2), [NFR-3](#NFR-3), [NFR-9](#NFR-9), [NFR-14](#NFR-14) | [IR-2](#IR-2), [IR-3](#IR-3), [IR-4](#IR-4), [IR-5](#IR-5), [IR-7](#IR-7), [IR-8](#IR-8), [IR-10](#IR-10) |
| [BR-2](#BR-2) Build understanding | [FR-4](#FR-4), [FR-7](#FR-7), [FR-8](#FR-8), [FR-12](#FR-12), [FR-24](#FR-24), [FR-25](#FR-25), [FR-21](#FR-21), [FR-22](#FR-22), [FR-23](#FR-23), [FR-33](#FR-33) | [NFR-7](#NFR-7), [NFR-19](#NFR-19) | [IR-4](#IR-4) |
| [BR-3](#BR-3) Claude + engine, exam prep | [FR-10](#FR-10), [FR-15](#FR-15), [FR-16](#FR-16), [FR-17](#FR-17), [FR-18](#FR-18), [FR-21](#FR-21), [FR-23](#FR-23) | [NFR-6](#NFR-6), [NFR-8](#NFR-8), [NFR-10](#NFR-10), [NFR-12](#NFR-12), [NFR-13](#NFR-13), [NFR-17](#NFR-17) | [IR-1](#IR-1), [IR-2](#IR-2), [IR-7](#IR-7), [IR-8](#IR-8), [IR-9](#IR-9), [IR-10](#IR-10), [IR-11](#IR-11) |
| [BR-4](#BR-4) Cost | [FR-6](#FR-6), [FR-7](#FR-7), [FR-28](#FR-28), [FR-29](#FR-29) | [NFR-4](#NFR-4), [NFR-5](#NFR-5), [NFR-9](#NFR-9) | [IR-3](#IR-3), [IR-6](#IR-6), [IR-7](#IR-7), [IR-10](#IR-10) |
| [BR-5](#BR-5) Fair play | — | [NFR-11](#NFR-11), [NFR-15](#NFR-15), [NFR-17](#NFR-17) | [IR-11](#IR-11) |
| [BR-6](#BR-6) Client transparency | [FR-26](#FR-26), [FR-27](#FR-27), [FR-28](#FR-28), [FR-29](#FR-29), [FR-30](#FR-30), [FR-31](#FR-31), [FR-32](#FR-32), [FR-33](#FR-33) | [NFR-15](#NFR-15), [NFR-16](#NFR-16), [NFR-18](#NFR-18) | [IR-10](#IR-10) |

<a id="event-labels"></a>
## Dashboard event labels

Client wording for each event code the dashboard shows.

| Code | Label |
|---|---|
| `deploy.live` | A new version of the app went live |
| `tutor.reply` | The tutor answered a question |
| `tutor.failed` | The tutor couldn't answer a question |
| `explorer.unreachable` | The opening database couldn't be reached, so the bot used the engine |
