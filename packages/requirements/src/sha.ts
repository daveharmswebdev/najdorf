import { createHash } from "node:crypto";

/**
 * Fingerprint of a requirement's text: the first 8 hex characters of the SHA-256 of the text with
 * whitespace collapsed. Same function as chess-tutor's glossary stamp (#110), so migrated stamps
 * stay valid. Client wording records the fingerprint of the text it was reviewed against.
 */
export function textSha(text: string): string {
  return createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 8);
}
