import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToolCallOptions } from '@ai-sdk/provider-utils';
import { searchWeb, TAVILY_BLOCKLIST } from '../../src/tools/tavily';

// PRD §16.1 — Tavily web search — searchWeb (searchWeb build bullets only).
// PRD §4.2 — ai@5 execute signature: (input, { toolCallId, messages }).

type SearchResult = { title: string; url: string; snippet: string; publishedDate: string };

const OPTS = { toolCallId: 'test', messages: [] } satisfies ToolCallOptions;
const DAY_MS = 24 * 60 * 60 * 1000;
const REQUIRED_BLOCKED_DOMAINS = ['tipranks.com', 'seekingalpha.com', 'fool.com', 'benzinga.com'];

async function run(input: { query: string; recencyDays?: number }): Promise<SearchResult[]> {
  return (await searchWeb.execute!(input, OPTS)) as SearchResult[];
}

const HAS_KEY = Boolean(process.env.TAVILY_API_KEY);
if (!HAS_KEY) {
  console.warn('[skip] TAVILY_API_KEY unset — Tavily real-API suite skipped');
}

describe('Tavily — missing env (always runs)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('throws a clear, actionable error when TAVILY_API_KEY is missing', async () => {
    vi.stubEnv('TAVILY_API_KEY', '');
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(run({ query: 'Stripe funding' })).rejects.toThrow(/TAVILY_API_KEY/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe.skipIf(!HAS_KEY)('Tavily — real API', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns a non-empty result list for a normal query', async () => {
    const results = await run({ query: 'Stripe recent news funding hiring 2026' });
    expect(results.length).toBeGreaterThan(0);
  }, 60_000);

  it('returns exactly the fields { title, url, snippet, publishedDate } per result', async () => {
    const results = await run({ query: 'Stripe recent news funding hiring 2026' });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(Object.keys(r).sort()).toEqual(['publishedDate', 'snippet', 'title', 'url']);
    }
  }, 60_000);

  it('every result has a parseable publishedDate', async () => {
    const results = await run({ query: 'Stripe recent news funding hiring 2026' });
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(Number.isNaN(Date.parse(r.publishedDate))).toBe(false);
    }
  }, 60_000);

  it('defaults recencyDays to 90 when omitted — every result falls inside the last 90 days', async () => {
    const before = Date.now();
    const results = await run({ query: 'Stripe recent news funding hiring 2026' });
    const after = Date.now();
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      const t = Date.parse(r.publishedDate);
      expect(t).toBeGreaterThanOrEqual(before - 90 * DAY_MS);
      expect(t).toBeLessThanOrEqual(after + DAY_MS);
    }
  }, 60_000);

  it('sends topic: "news" in the Tavily request body (pass-through spy; the real request still goes out)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await run({ query: 'Stripe recent news funding hiring 2026' });
    const tavilyCall = fetchSpy.mock.calls.find(([url]) => String(url).includes('tavily'));
    expect(tavilyCall).toBeDefined();
    const body = JSON.parse(String(tavilyCall![1]?.body));
    expect(body.topic).toBe('news');
  }, 60_000);

  it('excludes results from blocklisted domains', async () => {
    const results = await run({ query: 'Stripe stock analysis' });
    for (const r of results) {
      const host = new URL(r.url).hostname;
      for (const blocked of REQUIRED_BLOCKED_DOMAINS) {
        expect(host === blocked || host.endsWith(`.${blocked}`)).toBe(false);
      }
    }
  }, 60_000);

  it('blocklist includes the four required SEO-spam domains and at least five entries in total', () => {
    expect(TAVILY_BLOCKLIST).toEqual(expect.arrayContaining(REQUIRED_BLOCKED_DOMAINS));
    expect(TAVILY_BLOCKLIST.length).toBeGreaterThanOrEqual(5);
  });
});
