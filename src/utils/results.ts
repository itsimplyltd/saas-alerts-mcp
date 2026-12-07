import type { CallToolResult } from './types.js';

const SECRET_KEYS = new Set(['apisecretkey', 'secret', 'token', 'password', 'apikey']);

/**
 * Replace the value of obvious secret fields, at any depth, with a marker.
 * No tool result here legitimately carries such fields.
 */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.has(k.toLowerCase()) ? '[REDACTED]' : redactSecrets(v);
    }
    return out;
  }
  return value;
}

/**
 * Wrap any successful API response as a MCP tool result.
 */
export function ok(data: unknown): CallToolResult {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(redactSecrets(data), null, 2) }],
  };
}

/**
 * Guard against empty API responses that could cause the LLM to hallucinate.
 * Returns isError:true with a clear "no <label> found" message when the data
 * is empty (null, undefined, empty array, empty object). Otherwise delegates
 * to ok().
 *
 * Pattern: mcp-empty-result-hallucination
 */
export function emptyGuard(data: unknown, label: string): CallToolResult {
  if (data === null || data === undefined) {
    return {
      content: [{ type: 'text' as const, text: `No ${label} found.` }],
      isError: true,
    };
  }
  if (Array.isArray(data) && data.length === 0) {
    return {
      content: [{ type: 'text' as const, text: `No ${label} found.` }],
      isError: true,
    };
  }
  if (
    typeof data === 'object' &&
    !Array.isArray(data) &&
    Object.keys(data as object).length === 0
  ) {
    return {
      content: [{ type: 'text' as const, text: `No ${label} found.` }],
      isError: true,
    };
  }
  return ok(data);
}
