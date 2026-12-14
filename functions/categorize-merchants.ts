import Anthropic from '@anthropic-ai/sdk';
import type { Request, Response } from 'express';

import {
  CATEGORIZE_SCHEMA,
  CATEGORIZE_SYSTEM,
  categorizePrompt,
  checkGuesses,
  readCategorizeRequest,
} from './_shared/categorize';
import { fail, guardRequest, HttpError, json, requireUser } from './_shared/http';
import { CATEGORIZE_LIMIT, takeRateLimit } from './_shared/rate-limit';

/** Small and fast: this only sorts short names into a given list. */
const MODEL = 'claude-haiku-5-5';

/**
 * Guesses a category for merchant names Plaid and the person's own history could
 * not place. The phone saves each answer per merchant, so a name is asked once.
 */
export default async function categorizeMerchants(req: Request, res: Response) {
  if (guardRequest(req, res)) return;
  try {
    const user = requireUser(req);
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new HttpError(503, 'AI sorting is not set up yet.', true);
    }

    let input: ReturnType<typeof readCategorizeRequest>;
    try {
      input = readCategorizeRequest(req.body);
    } catch (error) {
      throw new HttpError(400, error instanceof Error ? error.message : 'Bad request.');
    }

    try {
      await takeRateLimit(user.id, CATEGORIZE_LIMIT);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      // The counter itself failed. Sorting still runs; the log shows the counter is down.
      console.error('AI sorting rate limit could not be checked', error);
    }

    const client = new Anthropic();
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 8000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: CATEGORIZE_SCHEMA } },
      system: CATEGORIZE_SYSTEM,
      messages: [{ role: 'user', content: categorizePrompt(input.merchants, input.categories, input.examples) }],
    });

    if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') {
      throw new HttpError(502, 'AI sorting could not finish. Sort these by hand for now.', true);
    }
    const text = response.content.find((block) => block.type === 'text');
    let parsed: unknown = null;
    try {
      parsed = text && text.type === 'text' ? JSON.parse(text.text) : null;
    } catch {
      parsed = null;
    }

    json(res, { guesses: checkGuesses(parsed, input.merchants, input.categories) });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) {
      fail(res, new HttpError(429, 'AI sorting is busy. Try again in a minute.'), 'AI sorting failed.');
      return;
    }
    if (error instanceof Anthropic.APIError) {
      fail(res, new HttpError(502, 'AI sorting is not available right now.', true), 'AI sorting failed.');
      return;
    }
    fail(res, error, 'AI sorting failed.');
  }
}
