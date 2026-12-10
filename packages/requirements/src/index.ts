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
export { accept, amend, pending, pendingAmendment, propose, reject, retire, signoff, stamp, PERSON_ONLY, type AmendInput, type Changed, type Pending, type ProposeInput, type Wording } from "./write.ts";
export { commit, writeErrors } from "./commit.ts";
export { awaitingDecision } from "./check.ts";
export { run as runCli, localDate, processDeps, type Deps, type RunResult } from "./cli.ts";
