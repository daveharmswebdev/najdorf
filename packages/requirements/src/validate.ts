import { readFileSync } from "node:fs";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";

const schemaUrl = new URL("../requirements.schema.json", import.meta.url);
export const schema: object = JSON.parse(readFileSync(schemaUrl, "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validator = ajv.compile(schema);

/** Schema errors as readable lines. The path names the requirement ID when there is one. */
export function schemaErrors(data: unknown): string[] {
  if (validator(data)) return [];
  const errors = (validator.errors ?? []).filter(relevant);
  return [...new Set(errors.map((e) => describe(e, data)))];
}

// An `if`/`then` failure repeats the real error from its `then` branch; keep only the real one.
function relevant(e: ErrorObject): boolean {
  return e.keyword !== "if";
}

function describe(e: ErrorObject, data: unknown): string {
  const where = locate(e.instancePath, data);
  const extra =
    e.keyword === "additionalProperties"
      ? ` (${String((e.params as { additionalProperty?: string }).additionalProperty)})`
      : e.keyword === "enum"
        ? ` (${((e.params as { allowedValues?: unknown[] }).allowedValues ?? []).join(", ")})`
        : "";
  return `${where}: ${e.message ?? e.keyword}${extra}`;
}

/** "/requirements/12/client" becomes "FR-3 /requirements/12/client" when item 12 has an ID. */
function locate(pointer: string, data: unknown): string {
  if (pointer === "") return "file";
  const m = /^\/requirements\/(\d+)/.exec(pointer);
  if (m?.[1] !== undefined) {
    const item = (data as { requirements?: Array<{ id?: unknown }> }).requirements?.[Number(m[1])];
    if (typeof item?.id === "string") return `${item.id} ${pointer}`;
  }
  return pointer;
}
