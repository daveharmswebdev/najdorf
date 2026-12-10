// @najdorf/requirements: one library, three front ends (CLI, MCP server, CI). Every operation is a
// plain function here. Kept free of Claude-specific code (D8), so it can serve other projects.
export * from "./types.ts";
export { textSha } from "./sha.ts";
export { schema, schemaErrors } from "./validate.ts";
export { check, crossReferenceErrors, stampErrors, type CheckInput, type CheckResult } from "./check.ts";
export { renderMarkdown, legacyIssueLinks, GENERATED_LINE } from "./render.ts";
export { list, show, type ListFilter, type ListRow, type ShowResult } from "./query.ts";
export { respond, exitCode, EXIT, UsageError, type Response } from "./response.ts";
export { findRoot, pathsFor, readJson, readIfExists, writeAtomic, serialize, REQUIREMENTS_PATH, RENDERED_PATH } from "./load.ts";
export { parseKind, byId, citedBy, displayName, servedBusiness, sortIds, criteriaCounts, textIsLegacy } from "./model.ts";
export { run as runCli, type RunResult } from "./cli.ts";
