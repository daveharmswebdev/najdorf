import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/mcp.ts";
import { PERSON_ONLY, renderMarkdown, serialize, type RequirementsFile } from "../src/index.ts";
import { sample } from "./helpers.ts";

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "req-mcp-"));
  mkdirSync(join(root, "requirements"));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "requirements", "requirements.json"), serialize(sample()));
  writeFileSync(join(root, "docs", "requirements.md"), renderMarkdown(sample()));
  return root;
}

async function connect(root: string): Promise<Client> {
  const server = createServer({ from: root, today: () => "2026-12-10" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(b);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { isError: result.isError ?? false, body: JSON.parse(result.content[0]!.text) as { ok: boolean; command: string; data: unknown; warnings: string[]; errors: string[] } };
}

describe("MCP server", () => {
  it("offers read, check, propose and amend, and none of the person-only commands", async () => {
    const tools = (await (await connect(repo())).listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual(["req_amend", "req_check", "req_list", "req_propose", "req_show"]);
    for (const op of PERSON_ONLY) expect(tools.some((t) => t.includes(op))).toBe(false);
  });

  it("answers every tool with the response object", async () => {
    const client = await connect(repo());
    const { body } = await call(client, "req_show", { id: "FR-1" });
    expect(Object.keys(body).sort()).toEqual(["command", "data", "errors", "ok", "warnings"]);
    expect(body).toMatchObject({ ok: true, command: "req_show", data: { requirement: { id: "FR-1" } } });
    expect((await call(client, "req_list", { kind: "NFR" })).body.data).toHaveLength(1);
    expect((await call(client, "req_check")).body.ok).toBe(true);
  });

  it("propose writes a draft through the same validation, and says it is not a promise", async () => {
    const root = repo();
    const client = await connect(root);
    const { body, isError } = await call(client, "req_propose", {
      kind: "FR", text: "The player can resign.", sources: ["BR-1"], criteria: ["Resigning ends the game."], group: "Playing games", label: "Resign",
    });
    expect(isError).toBe(false);
    expect(body.data).toEqual({ id: "FR-2", criteria: ["FR-2.a"] });
    expect(body.warnings[0]).toMatch(/not a promise/);
    const stored = JSON.parse(readFileSync(join(root, "requirements", "requirements.json"), "utf8")) as RequirementsFile;
    expect(stored.requirements.find((r) => r.id === "FR-2")?.lifecycle).toBe("proposed");
    expect((await call(client, "req_check")).body.ok).toBe(true);
  });

  it("reports a broken write as an error and writes nothing", async () => {
    const root = repo();
    const client = await connect(root);
    const { body, isError } = await call(client, "req_propose", { kind: "FR", text: "x", sources: ["BR-9"], criteria: ["c"], group: "g", label: "l" });
    expect(isError).toBe(true);
    expect(body.errors).toEqual(["FR-2: source BR-9 does not exist"]);
    expect(readFileSync(join(root, "requirements", "requirements.json"), "utf8")).toBe(serialize(sample()));
  });

  it("amend proposes a change without changing the accepted text", async () => {
    const root = repo();
    const client = await connect(root);
    const { body } = await call(client, "req_amend", { id: "FR-1", text: "The player can start or resume a game.", issue: 3 });
    expect(body.data).toEqual({ id: "FR-1", version: 2, added: [] });
    const stored = JSON.parse(readFileSync(join(root, "requirements", "requirements.json"), "utf8")) as RequirementsFile;
    expect(stored.requirements[1]?.text).toBe("The player can start a game.");
  });
});
