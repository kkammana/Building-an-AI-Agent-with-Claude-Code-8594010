import { experimental_createMCPClient, type experimental_MCPClient } from '@ai-sdk/mcp';

// PRD §12.3 — Airtable hosted MCP, exact-name primitives + local composing wrappers.
// PRD §4.2 — Streamable HTTP transport (`type: 'http'`); the endpoint is the hosted one, no local server.
// PRD §13.2 — Prospects table. PRD §15 — "Airtable write fails" surfaces as a thrown error.

const AIRTABLE_MCP_URL = 'https://mcp.airtable.com/mcp/';
const PROSPECTS_TABLE = 'Prospects';

// Exact names pinned by PRD §12.3. Never fuzzy-match: `/create.records?/i` hits `create_record_comment` first.
const PINNED_TOOLS = [
  'list_tables_for_base',
  'list_records_for_table',
  'create_records_for_table',
  'update_records_for_table',
  'delete_records_for_table',
] as const;
type PinnedTool = (typeof PINNED_TOOLS)[number];

export type AirtableClient = experimental_MCPClient;

// Structural mirror of ProspectSchema (PRD §7.1). Not imported from research.ts: that module imports
// this one, so importing back would create the cycle §11 / §12.3 warn against.
export type ProspectInput = {
  companyName: string;
  domain: string;
  overview: string;
  signals: Array<{ name: string; description: string; strength: 'strong' | 'moderate' | 'weak' }>;
  leadScore: number;
  scoreReasoning: string;
  suggestedAngle: string;
  lastResearched: string;
};

type Exec = (input: Record<string, unknown>) => Promise<unknown>;
type Handles = Record<PinnedTool, Exec>;
type TableSchema = { id: string; fieldIds: Record<string, string> };

// Per-client caches: tool handles are checked once when the client opens; table/field IDs once per table.
const handleCache = new WeakMap<AirtableClient, Handles>();
const tableCache = new WeakMap<AirtableClient, Map<string, TableSchema>>();

function requireEnv(name: 'AIRTABLE_API_KEY' | 'AIRTABLE_BASE_ID'): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set. Add it to .env (see PRD §14.1) before using the Airtable connector.`);
  }
  return value;
}

async function handlesFor(client: AirtableClient): Promise<Handles> {
  const cached = handleCache.get(client);
  if (cached) return cached;

  const tools = await client.tools();
  const available = tools as Record<string, { execute?: unknown } | undefined>;
  const missing = PINNED_TOOLS.filter((name) => typeof available[name]?.execute !== 'function');
  if (missing.length > 0) {
    throw new Error(
      `Airtable MCP is missing required capability tool(s): ${missing.join(', ')}. ` +
        'PRD §12.3 pins these names; if Airtable renamed them, update §12.3 and §13.4 together.',
    );
  }

  const handles = {} as Handles;
  for (const name of PINNED_TOOLS) {
    const execute = available[name]!.execute as (
      input: Record<string, unknown>,
      options: { toolCallId: string; messages: never[] },
    ) => Promise<unknown>;
    handles[name] = (input) => execute(input, { toolCallId: `airtable-${name}`, messages: [] });
  }
  handleCache.set(client, handles);
  return handles;
}

// PRD §12.3 envelope rule: isError → throw with the server's text; otherwise prefer structuredContent.
function unwrap(result: unknown, op: PinnedTool): unknown {
  const env = result as
    | { isError?: boolean; content?: Array<{ type?: string; text?: string }>; structuredContent?: unknown }
    | undefined;
  if (!env) throw new Error(`Airtable ${op} returned no result`);
  if (env.isError) {
    throw new Error(`Airtable ${op} failed: ${env.content?.[0]?.text ?? 'no error text returned'}`);
  }
  if (env.structuredContent !== undefined) return env.structuredContent;
  const text = env.content?.[0]?.text;
  return text ? JSON.parse(text) : undefined;
}

async function call(client: AirtableClient, op: PinnedTool, input: Record<string, unknown>): Promise<unknown> {
  const handles = await handlesFor(client);
  return unwrap(await handles[op](input), op);
}

async function tableFor(client: AirtableClient, tableName: string): Promise<TableSchema> {
  let tables = tableCache.get(client);
  if (!tables) {
    tables = new Map();
    tableCache.set(client, tables);
  }
  const cached = tables.get(tableName);
  if (cached) return cached;

  const data = (await call(client, 'list_tables_for_base', {
    baseId: requireEnv('AIRTABLE_BASE_ID'),
  })) as { tables?: Array<{ id: string; name: string; fields?: Array<{ id: string; name: string }> }> } | undefined;

  const table = data?.tables?.find((t) => t.name === tableName);
  if (!table) throw new Error(`Airtable base has no table named "${tableName}" (PRD §13.1)`);

  const schema: TableSchema = {
    id: table.id,
    fieldIds: Object.fromEntries((table.fields ?? []).map((f) => [f.name, f.id])),
  };
  tables.set(tableName, schema);
  return schema;
}

function fieldId(table: TableSchema, name: string): string {
  const id = table.fieldIds[name];
  if (!id) throw new Error(`Airtable Prospects table has no field named "${name}" (PRD §13.2)`);
  return id;
}

type RawRecord = { id: string; cellValuesByFieldId?: Record<string, unknown> };

// Structured `filters` (PRD §12.3). Unknown params are silently dropped server-side, so verify the result.
async function listProspectsByDomain(client: AirtableClient, domain: string): Promise<RawRecord[]> {
  const table = await tableFor(client, PROSPECTS_TABLE);
  const domainField = fieldId(table, 'domain');
  const data = (await call(client, 'list_records_for_table', {
    baseId: requireEnv('AIRTABLE_BASE_ID'),
    tableId: table.id,
    filters: { operands: [{ operator: '=', operands: [domainField, domain] }] },
  })) as { records?: RawRecord[] } | undefined;

  const records = data?.records ?? [];
  if (records.length > 1) {
    throw new Error(
      `Airtable returned ${records.length} Prospects rows for domain "${domain}". ` +
        'Either the filter was dropped or §13.2 duplicate-domain rows exist; refusing to pick one.',
    );
  }
  for (const r of records) {
    if (r.cellValuesByFieldId?.[domainField] !== domain) {
      throw new Error(`Airtable filter returned a row whose domain does not match "${domain}"; filter was not applied.`);
    }
  }
  return records;
}

/** Record ID of the Prospects row for `domain`, or null. PRD §12.3 — read primitive. */
export async function getProspectIdByDomain(client: AirtableClient, domain: string): Promise<string | null> {
  const [record] = await listProspectsByDomain(client, domain);
  return record?.id ?? null;
}

/** Create or update the Prospects row keyed on `domain`. Returns the record ID. PRD §12.3, §13.2. */
export async function upsertProspect(client: AirtableClient, prospect: ProspectInput): Promise<string> {
  const table = await tableFor(client, PROSPECTS_TABLE);
  const baseId = requireEnv('AIRTABLE_BASE_ID');

  const signalsMarkdown = prospect.signals.map((s) => `- **${s.name}** (${s.strength}): ${s.description}`).join('\n');
  const fields: Record<string, unknown> = {
    [fieldId(table, 'domain')]: prospect.domain,
    [fieldId(table, 'companyName')]: prospect.companyName,
    [fieldId(table, 'overview')]: prospect.overview,
    [fieldId(table, 'signals')]: signalsMarkdown,
    [fieldId(table, 'leadScore')]: prospect.leadScore,
    [fieldId(table, 'scoreReasoning')]: prospect.scoreReasoning,
    [fieldId(table, 'suggestedAngle')]: prospect.suggestedAngle,
    [fieldId(table, 'lastResearched')]: prospect.lastResearched,
  };

  const existing = await listProspectsByDomain(client, prospect.domain);
  if (existing[0]) {
    // Status is not rewritten on update: a re-research must not reset a row already marked contacted/replied.
    await call(client, 'update_records_for_table', {
      baseId,
      tableId: table.id,
      records: [{ id: existing[0].id, fields }],
    });
    return existing[0].id;
  }

  fields[fieldId(table, 'status')] = 'researched'; // §13.2 default on insert
  const created = (await call(client, 'create_records_for_table', {
    baseId,
    tableId: table.id,
    records: [{ fields }],
  })) as { records?: Array<{ id: string }> } | undefined;
  const id = created?.records?.[0]?.id;
  if (!id) throw new Error('Airtable create_records_for_table returned no record ID');
  return id;
}

/** Test cleanup (PRD §12.3, §16). Returns 0 or 1. Idempotent on no-match. */
export async function deleteProspectByDomain(client: AirtableClient, domain: string): Promise<number> {
  const id = await getProspectIdByDomain(client, domain);
  if (!id) return 0;
  const table = await tableFor(client, PROSPECTS_TABLE);
  await call(client, 'delete_records_for_table', {
    baseId: requireEnv('AIRTABLE_BASE_ID'),
    tableId: table.id,
    recordIds: [id],
  });
  return 1;
}

/**
 * Opens the hosted Airtable MCP client (PRD §4.2) and verifies the pinned capability tools exist.
 * Env is checked before any network call, so a missing key never reaches fetch.
 */
export async function getAirtableMcp(): Promise<AirtableClient> {
  const apiKey = requireEnv('AIRTABLE_API_KEY');
  requireEnv('AIRTABLE_BASE_ID');

  const client = await experimental_createMCPClient({
    transport: {
      type: 'http',
      url: AIRTABLE_MCP_URL,
      headers: { Authorization: `Bearer ${apiKey}` },
    },
    name: 'ai-sales-prospecting-agent',
  });

  try {
    await handlesFor(client);
  } catch (error) {
    await client.close();
    throw error;
  }
  return client;
}
