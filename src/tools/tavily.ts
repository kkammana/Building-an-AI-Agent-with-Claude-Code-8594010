import { tool } from 'ai';
import { z } from 'zod';

// PRD §12.2, §14.2, §16.1 — Tavily web search, hand-wrapped (no @tavily/core).

const MAX_RESULTS = 5;
const DEFAULT_RECENCY_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const TAVILY_URL = 'https://api.tavily.com/search';

// SEO-spam finance listicles that surface for company-name queries (PRD §16.1).
export const TAVILY_BLOCKLIST = [
  'tipranks.com',
  'seekingalpha.com',
  'fool.com',
  'benzinga.com',
  'marketbeat.com',
  'zacks.com',
  'investorplace.com',
] as const;

type SearchResult = { title: string; url: string; snippet: string; publishedDate: string };

type TavilyResponse = {
  results?: Array<{ title?: string; url?: string; content?: string; published_date?: string | null }>;
};

function isBlocked(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return true;
  }
  return TAVILY_BLOCKLIST.some((d) => host === d || host.endsWith(`.${d}`));
}

export const searchWeb = tool({
  description:
    'Search recent news about a company (press releases, funding, hiring). Returns title, url, snippet and publishedDate for each result.',
  inputSchema: z.object({
    query: z.string(),
    recencyDays: z.number().int().positive().optional(),
  }),
  execute: async ({ query, recencyDays = DEFAULT_RECENCY_DAYS }): Promise<SearchResult[]> => {
    const apiKey = process.env.TAVILY_API_KEY;
    if (!apiKey) {
      throw new Error('TAVILY_API_KEY is not set. Add it to your environment or .env file.');
    }

    const response = await fetch(TAVILY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        topic: 'news',
        days: recencyDays,
        max_results: MAX_RESULTS,
      }),
    });

    if (!response.ok) {
      throw new Error(`Tavily search failed with status ${response.status}. Check your Tavily dashboard.`);
    }

    const data = (await response.json()) as TavilyResponse;
    const windowStart = Date.now() - recencyDays * DAY_MS;

    return (data.results ?? []).flatMap((r): SearchResult[] => {
      if (!r.url || !r.title || isBlocked(r.url)) return [];
      if (!r.published_date) return [];
      const t = Date.parse(r.published_date);
      if (Number.isNaN(t) || t < windowStart) return [];
      return [
        {
          title: r.title,
          url: r.url,
          snippet: r.content ?? '',
          publishedDate: r.published_date,
        },
      ];
    });
  },
});
