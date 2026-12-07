import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DOMAINS } from '../domains/navigation.js';
import { getDomainHandler } from '../domains/index.js';
import { ID_FIELDS } from '../utils/ids.js';
import { redactSecrets } from '../utils/results.js';

// Any method on any resource of the mocked client records the call and resolves.
const calls: string[] = [];
const fetchMock = vi.fn();
const mockClient = new Proxy(
  {},
  {
    get: (_t, resource: string) =>
      new Proxy(
        {},
        {
          get: (_r, method: string) =>
            vi.fn(async () => {
              calls.push(`${resource}.${method}`);
              return { ok: true };
            }),
        }
      ),
  }
);

vi.mock('../utils/client.js', () => ({
  getClient: () => mockClient,
  getCredentials: () => ({ apiKey: 'test-key' }),
}));

beforeEach(() => {
  calls.length = 0;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

/** Generic attack inputs: dot segments, encoded traversal, separators, query and fragment characters. */
const ATTACKS = ['.', '..', '../x', '%2e%2e/x', 'a?b', 'a#b', 'a/b', '../a/b?c#d', '', ' ', 'a b', 'a\b'];

/** Well-formed, invented ids. */
const GOOD: Record<string, unknown> = {
  customer_id: 'cust_0001-demo',
  report_id: 'rpt-0001',
  organization_ids: ['org-0001', 'org_0002'],
  scroll_id: 'ZGVtby1zY3JvbGwtY3Vyc29y',
};

async function allTools() {
  const tools = [];
  for (const d of DOMAINS) tools.push(...(await getDomainHandler(d)).getTools());
  return tools;
}

async function callTool(name: string, args: Record<string, unknown>) {
  for (const d of DOMAINS) {
    const h = await getDomainHandler(d);
    if (h.getTools().some((t) => t.name === name)) return h.handleCall(name, args);
  }
  throw new Error(`no such tool ${name}`);
}

function requiredFiller(schema: any, args: Record<string, unknown>) {
  for (const req of schema.required ?? []) {
    if (req in args) continue;
    const t = schema.properties[req]?.type;
    args[req] = t === 'object' ? {} : t === 'array' ? ['x'] : t === 'number' ? 1 : t === 'boolean' ? true : '2000-01-01';
  }
}

const isIdLike = (k: string) => /(^|_)ids?$/i.test(k);

describe('id validation', () => {
  it('every id-like tool property is covered by the table', async () => {
    const missing: string[] = [];
    for (const t of await allTools()) {
      for (const k of Object.keys((t.inputSchema as any).properties ?? {})) {
        if (isIdLike(k) && !(k in ID_FIELDS)) missing.push(`${t.name}.${k}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('every table entry is used by at least one tool and has a good example', async () => {
    const used = new Set<string>();
    for (const t of await allTools()) {
      for (const k of Object.keys((t.inputSchema as any).properties ?? {})) used.add(k);
    }
    for (const k of Object.keys(ID_FIELDS)) {
      expect(used.has(k)).toBe(true);
      expect(k in GOOD).toBe(true);
    }
  });

  it('rejects every attack input on every id field of every tool, without echo or calls', async () => {
    let cases = 0;
    for (const t of await allTools()) {
      const schema = t.inputSchema as any;
      for (const field of Object.keys(schema.properties ?? {}).filter((k) => k in ID_FIELDS)) {
        for (const attack of ATTACKS) {
          // scroll_id is a base64 cursor sent in a JSON body, never in a path; '/' is a legal base64 character.
          if (field === 'scroll_id' && attack === 'a/b') continue;
          const value = ID_FIELDS[field].list ? [attack] : attack;
          const args: Record<string, unknown> = { [field]: value };
          requiredFiller(schema, args);
          args[field] = value;
          const res = await callTool(t.name, args);
          const text = res.content[0].text;
          cases++;
          expect(res.isError, `${t.name}.${field} ${JSON.stringify(attack)}`).toBe(true);
          expect(text).toBe(`invalid ${field}. Nothing was queried.`);
          if (attack.trim().length > 2) expect(text).not.toContain(attack);
          expect(calls).toEqual([]);
          expect(fetchMock).not.toHaveBeenCalled();
        }
      }
    }
    expect(cases).toBeGreaterThan(0);
  });

  it('rejects wrong types and empty or oversized lists', async () => {
    for (const bad of [42, null, {}, ['a'], true]) {
      const res = await callTool('saas_alerts_customers_get', { customer_id: bad });
      expect(res.isError).toBe(true);
    }
    for (const bad of ['org-1', [], [1], Array.from({ length: 201 }, (_, i) => `o${i}`)]) {
      const res = await callTool('saas_alerts_devices_list_mapped', { organization_ids: bad });
      expect(res.isError).toBe(true);
    }
    expect(calls).toEqual([]);
  });

  it('accepts well-formed ids and reaches the client', async () => {
    for (const t of await allTools()) {
      const schema = t.inputSchema as any;
      for (const field of Object.keys(schema.properties ?? {}).filter((k) => k in ID_FIELDS)) {
        const args: Record<string, unknown> = {};
        requiredFiller(schema, args);
        args[field] = GOOD[field];
        calls.length = 0;
        const res = await callTool(t.name, args);
        expect(res.content[0].text, `${t.name}.${field}`).not.toMatch(/^invalid /);
        expect(calls.length, `${t.name}.${field}`).toBe(1);
      }
    }
  });
});

describe('secret redaction', () => {
  it('redacts secret fields at any depth and leaves other fields alone', () => {
    const input = {
      name: 'demo',
      apiKey: 'k',
      nested: { Token: 't', list: [{ password: 'p', keep: 1 }, { apiSecretKey: 's' }] },
      secret: { inner: 'x' },
    };
    expect(redactSecrets(input)).toEqual({
      name: 'demo',
      apiKey: '[REDACTED]',
      nested: { Token: '[REDACTED]', list: [{ password: '[REDACTED]', keep: 1 }, { apiSecretKey: '[REDACTED]' }] },
      secret: '[REDACTED]',
    });
  });

  it('applies to tool results', async () => {
    const { ok } = await import('../utils/results.js');
    const text = ok({ a: { apiKey: 'zzz-demo' } }).content[0].text;
    expect(text).not.toContain('zzz-demo');
    expect(text).toContain('[REDACTED]');
  });
});
