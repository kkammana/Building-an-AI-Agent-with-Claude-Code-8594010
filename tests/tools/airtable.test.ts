import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAirtableMcp } from '../../src/tools/airtable';

// PRD §16.1 — Airtable MCP integration (Airtable connector bullets only).
// PRD §12.3 — exact-name MCP primitives; §16.2 — missing-env always-runs block, observable skips.

// Exact names pinned by PRD §12.3. Do NOT loosen to a fuzzy "any write tool" check:
// fuzzy lookup matches create_record_comment ahead of create_records_for_table.
const PINNED_TOOL_NAMES = [
  'list_tables_for_base',
  'list_records_for_table',
  'create_records_for_table',
  'update_records_for_table',
  'delete_records_for_table',
];

const MISSING_ENV = ['AIRTABLE_API_KEY', 'AIRTABLE_BASE_ID'].filter((name) => !process.env[name]);
const HAS_KEYS = MISSING_ENV.length === 0;
if (!HAS_KEYS) {
  console.warn(`[skip] ${MISSING_ENV.join(' and ')} unset — Airtable MCP real-API suite skipped`);
}

describe('Airtable MCP — missing env (always runs)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('throws a clear, actionable error naming AIRTABLE_API_KEY when it is missing', async () => {
    vi.stubEnv('AIRTABLE_API_KEY', '');
    vi.stubEnv('AIRTABLE_BASE_ID', 'appTESTBASEID');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(getAirtableMcp()).rejects.toThrow(/AIRTABLE_API_KEY/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('throws a clear, actionable error naming AIRTABLE_BASE_ID when it is missing', async () => {
    vi.stubEnv('AIRTABLE_API_KEY', 'patTESTKEY');
    vi.stubEnv('AIRTABLE_BASE_ID', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(getAirtableMcp()).rejects.toThrow(/AIRTABLE_BASE_ID/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe.skipIf(!HAS_KEYS)('Airtable MCP — real API', () => {
  it('connects using AIRTABLE_API_KEY and discovers at least one tool', async () => {
    const client = await getAirtableMcp();
    try {
      const tools = await client.tools();
      expect(Object.keys(tools).length).toBeGreaterThan(0);
    } finally {
      await client.close();
    }
  }, 60_000);

  it('discovered tool list contains the exact PRD §12.3 primitive names', async () => {
    const client = await getAirtableMcp();
    try {
      const tools = await client.tools();
      expect(Object.keys(tools)).toEqual(expect.arrayContaining(PINNED_TOOL_NAMES));
    } finally {
      await client.close();
    }
  }, 60_000);

  it('closes cleanly via close()', async () => {
    const client = await getAirtableMcp();
    await expect(client.close()).resolves.toBeUndefined();
  }, 60_000);
});
