import { renderMarkdown, textSha, type Requirement, type RequirementsFile } from "../src/index.ts";

/** A small, valid requirements file: one BR, one FR, one NFR, one IR. Tests change copies of it. */
export function sample(): RequirementsFile {
  const fr: Requirement = {
    id: "FR-1",
    kind: "functional",
    text: "The player can start a game.",
    sources: ["BR-1"],
    lifecycle: "accepted",
    client: { group: "Playing games", label: "Start a game", text_sha: textSha("The player can start a game.") },
    criteria: [
      { id: "FR-1.a", text: "A game starts as White.", lifecycle: "accepted" },
      { id: "FR-1.b", text: "A game starts as Black.", lifecycle: "proposed" },
    ],
    history: [{ version: 1, date: "2026-11-04", change: "accepted" }],
  };
  return {
    title: "Sample requirements",
    sections: [{ id: "fr-games", kind: "functional", title: "Games" }],
    requirements: [
      { id: "BR-1", kind: "business", title: "Play", text: "The player must be able to play.", lifecycle: "accepted", history: [{ version: 1, date: "2026-11-04", change: "accepted" }] },
      { ...fr, section: "fr-games" },
      {
        id: "NFR-1",
        kind: "non-functional",
        title: "Speed",
        text: "Moves appear within 1 s.",
        sources: ["BR-1"],
        lifecycle: "accepted",
        client: { excluded: "Internal.", text_sha: textSha("Moves appear within 1 s.") },
        criteria: [{ id: "NFR-1.a", text: "A move appears within 1 s.", lifecycle: "accepted" }],
        history: [{ version: 1, date: "2026-11-04", change: "accepted" }],
      },
      { id: "IR-1", kind: "infrastructure", text: "Node 22.", sources: ["NFR-1"], lifecycle: "accepted", history: [{ version: 1, date: "2026-11-04", change: "accepted" }] },
    ],
  };
}

export function clone<T>(v: T): T {
  return structuredClone(v);
}

export function req(file: RequirementsFile, id: string): Requirement {
  const r = file.requirements.find((x) => x.id === id);
  if (!r) throw new Error(`no ${id} in sample`);
  return r;
}

export function rendered(file: RequirementsFile): string {
  return renderMarkdown(file);
}
