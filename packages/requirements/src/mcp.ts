#!/usr/bin/env node
// The MCP server: the same operations as the CLI, as tools an agent calls instead of editing JSON
// (docs/plan.md 5a). It offers only what anyone may do: read, check, propose, amend. accept,
// reject, retire, stamp and signoff are not here at all: a promise is made by a person at a terminal.
// Every tool answers with the response object, as JSON.
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { check } from "./check.ts";
import { localDate } from "./cli.ts";
import { commit } from "./commit.ts";
import { findRoot, pathsFor, readIfExists, readJson, type Paths } from "./load.ts";
import { list, show } from "./query.ts";
import { respond, UsageError, type Response } from "./response.ts";
import type { RequirementsFile } from "./types.ts";
import { schemaErrors } from "./validate.ts";
import { amend, propose, type AmendInput, type Changed, type ProposeInput } from "./write.ts";

export const TOOL_NAMES = ["req_list", "req_show", "req_check", "req_propose", "req_amend"] as const;

interface Context {
  /** Folder to look for requirements/requirements.json from. */
  from: string;
  today: () => string;
}

/** Runs one tool against the file on disk. Pure apart from reading and (for writes) committing. */
export function callTool(name: string, args: Record<string, unknown>, ctx: Context): Response {
  const root = findRoot(ctx.from);
  if (!root) return respond(name, null, { errors: ["no requirements/requirements.json here or in any parent folder"] });
  const paths = pathsFor(root);
  let data: unknown;
  try {
    data = readJson(paths.requirements);
  } catch (e) {
    return respond(name, null, { errors: [(e as Error).message] });
  }
  if (name === "req_check") {
    const result = check({ data, rendered: readIfExists(paths.rendered) });
    return respond(name, result.summary, result);
  }
  const invalid = schemaErrors(data);
  if (invalid.length) return respond(name, null, { errors: invalid });
  const file = data as RequirementsFile;
  try {
    switch (name) {
      case "req_list":
        return respond(name, list(file, defined(args, ["kind", "lifecycle", "group"])));
      case "req_show":
        return respond(name, show(file, String(args.id ?? "")));
      case "req_propose":
        return written(name, paths, propose(file, toPropose(args), ctx.today()));
      case "req_amend":
        return written(name, paths, amend(file, String(args.id ?? ""), toAmend(args), ctx.today()));
      default:
        return respond(name, null, { errors: [`unknown tool ${name}`] });
    }
  } catch (e) {
    if (e instanceof UsageError) return respond(name, null, { errors: [e.message] });
    throw e;
  }
}

function written<T>(name: string, paths: Paths, changed: Changed<T>): Response {
  const errors = commit(paths, changed.file);
  if (errors.length) return respond(name, null, { errors });
  return respond(name, changed.data, { warnings: ["This is a draft, not a promise. Only Dave can accept it, at his terminal."] });
}

function defined<K extends string>(args: Record<string, unknown>, keys: K[]): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  for (const k of keys) if (typeof args[k] === "string") out[k] = args[k] as string;
  return out;
}

function toPropose(a: Record<string, unknown>): ProposeInput {
  const input: ProposeInput = { kind: String(a.kind ?? ""), text: String(a.text ?? "") };
  Object.assign(input, defined(a, ["title", "section", "group", "label", "excluded"]));
  if (Array.isArray(a.sources)) input.sources = a.sources.map(String);
  if (Array.isArray(a.criteria)) input.criteria = a.criteria.map(String);
  return input;
}

function toAmend(a: Record<string, unknown>): AmendInput {
  const input: AmendInput = {};
  if (typeof a.text === "string") input.text = a.text;
  if (Array.isArray(a.add_criteria)) input.addCriteria = a.add_criteria.map(String);
  if (Array.isArray(a.retire_criteria)) input.retireCriteria = a.retire_criteria.map(String);
  if (typeof a.ref === "string") input.ref = a.ref;
  if (typeof a.issue === "number") input.issue = a.issue;
  return input;
}

export function createServer(ctx: Context): McpServer {
  const server = new McpServer({ name: "requirements", version: "0.1.0" });
  const answer = (name: string) => async (args: Record<string, unknown>) => {
    const response = callTool(name, args, ctx);
    return {
      content: [{ type: "text" as const, text: JSON.stringify(response, null, 2) }],
      isError: !response.ok,
    };
  };
  const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
  const drafts = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

  server.registerTool(
    "req_list",
    {
      description: "List requirements, one row each: ID, kind, name, lifecycle, client group, criteria counts. Filter by kind (BR, FR, NFR, IR), lifecycle or client group.",
      inputSchema: { kind: z.string().optional(), lifecycle: z.enum(["proposed", "accepted", "rejected", "retired"]).optional(), group: z.string().optional() },
      annotations: readOnly,
    },
    answer("req_list"),
  );
  server.registerTool(
    "req_show",
    {
      description: "Show one requirement in full: text, client wording, sources, who cites it, criteria, history, any pending amendment. Accepts a criterion ID (FR-3.b) too.",
      inputSchema: { id: z.string() },
      annotations: readOnly,
    },
    answer("req_show"),
  );
  server.registerTool(
    "req_check",
    {
      description: "Run the CI check: schema, cross-references, client wording stamps, docs/requirements.md up to date. Warnings list what waits for Dave's decision.",
      inputSchema: {},
      annotations: readOnly,
    },
    answer("req_check"),
  );
  server.registerTool(
    "req_propose",
    {
      description:
        "Propose a new requirement. It gets the next free ID and lifecycle 'proposed': a draft, not a promise, until Dave accepts it. FR and NFR need sources, at least one testable criterion, and client wording (group and label, or excluded with a reason).",
      inputSchema: {
        kind: z.enum(["BR", "FR", "NFR", "IR"]),
        text: z.string().describe("The promise, in plain language."),
        title: z.string().optional(),
        section: z.string().optional().describe("ID of a section of the same kind, e.g. fr-sparring-games."),
        sources: z.array(z.string()).optional().describe("Requirement IDs this one serves, e.g. BR-1."),
        criteria: z.array(z.string()).optional().describe("Acceptance criteria, each one thing a test can prove."),
        group: z.string().optional().describe("Client wording: the dashboard group."),
        label: z.string().optional().describe("Client wording: how the client reads this promise."),
        excluded: z.string().optional().describe("Instead of group and label: why the client does not see it."),
      },
      annotations: drafts,
    },
    answer("req_propose"),
  );
  server.registerTool(
    "req_amend",
    {
      description:
        "Propose a change to a requirement. A new text or retired criteria become one pending amendment; the accepted text keeps binding until Dave accepts it. New criteria are added as proposed. On a requirement that is still a proposal, revises the draft.",
      inputSchema: {
        id: z.string(),
        text: z.string().optional(),
        add_criteria: z.array(z.string()).optional(),
        retire_criteria: z.array(z.string()).optional().describe("Criterion IDs, e.g. FR-3.c."),
        ref: z.string().optional().describe("Amendment ID, e.g. A13."),
        issue: z.number().int().positive().optional(),
      },
      annotations: drafts,
    },
    answer("req_amend"),
  );
  return server;
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const server = createServer({ from: process.env.REQ_ROOT ?? process.cwd(), today: () => localDate() });
  await server.connect(new StdioServerTransport());
}
