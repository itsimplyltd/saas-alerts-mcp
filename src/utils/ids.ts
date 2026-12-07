import type { CallToolResult } from './types.js';

/**
 * Id validation for tool arguments.
 *
 * The WYRE library percent-encodes ids placed in URL paths, but a bare dot
 * segment survives encoding and is resolved by URL normalisation, so ids are
 * checked here before any library call.
 *
 * Real id shapes are not documented in the library source, types or README
 * (all are plain strings). The pattern below is the strictest one that still
 * admits the usual vendor id alphabets: letters, digits, underscore, hyphen.
 * It deliberately rejects dots, slashes, percent signs, query and fragment
 * characters, whitespace and empty strings.
 */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Scroll cursors are opaque tokens sent in a JSON body, never in a path.
 * They are base64 (standard or URL-safe alphabet, with padding).
 */
export const SCROLL_ID_PATTERN = /^[A-Za-z0-9+/_=-]{1,4096}$/;

/** Maximum number of organisation ids accepted in one call. */
export const MAX_ID_LIST = 200;

type Rule = { pattern: RegExp; list?: boolean };

const ID: Rule = { pattern: ID_PATTERN };

/** Every id-like tool argument, keyed by property name. Keep in step with tool schemas. */
export const ID_FIELDS: Record<string, Rule> = {
  customer_id: ID,
  report_id: ID,
  organization_ids: { pattern: ID_PATTERN, list: true },
  scroll_id: { pattern: SCROLL_ID_PATTERN },
};

function isValid(rule: Rule, value: unknown): boolean {
  if (rule.list) {
    return (
      Array.isArray(value) &&
      value.length >= 1 &&
      value.length <= MAX_ID_LIST &&
      value.every((v) => typeof v === 'string' && rule.pattern.test(v))
    );
  }
  return typeof value === 'string' && rule.pattern.test(value);
}

/**
 * Returns a tool error for the first invalid id argument, or null when all
 * present id arguments are well formed. Absent (undefined) optional ids pass;
 * required-ness is the schema's concern. The error never echoes the input.
 */
export function checkIds(args: Record<string, unknown>): CallToolResult | null {
  for (const [field, rule] of Object.entries(ID_FIELDS)) {
    if (!(field in args) || args[field] === undefined) continue;
    if (!isValid(rule, args[field])) {
      return {
        content: [{ type: 'text', text: `invalid ${field}. Nothing was queried.` }],
        isError: true,
      };
    }
  }
  return null;
}
