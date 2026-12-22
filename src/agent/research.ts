import { anthropic } from '@ai-sdk/anthropic';
import { generateText } from 'ai';

export async function researchCompany(companyName: string): Promise<string> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      'ANTHROPIC_API_KEY is not set. Add it to your Codespaces secrets or .env file (see PRD §14.1).',
    );
  }

  const result = await generateText({
    model: anthropic('claude-haiku-4-5'),
    prompt: `Research ${companyName} as a sales prospect. Summarize what the company does and anything notable about it.`,
  });

  return result.text;
}
