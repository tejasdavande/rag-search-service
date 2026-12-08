import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { setTimeout as sleep } from 'node:timers/promises';
import { RerankFailedError } from './rerank-failed.error';

export const RERANK_TIMEOUT_MS = 10_000;
export const RERANK_MAX_RETRIES = 2;
export const RERANK_RETRY_DELAY_MS = 250;

export interface RerankedDocument {
  index: number;
  score: number;
}

interface RerankRequest {
  model: string;
  query: string;
  documents: string[];
  top_n: number;
}

@Injectable()
export class RerankService {
  private readonly endpoint?: string;
  private readonly apiKey?: string;
  private readonly model: string;

  constructor(config: ConfigService) {
    const url = config.get<string>('RERANK_URL');
    this.endpoint = url ? `${url.replace(/\/+$/, '')}/rerank` : undefined;
    this.apiKey = config.get<string>('RERANK_API_KEY');
    this.model = config.getOrThrow<string>('RERANK_MODEL');
  }

  get enabled(): boolean {
    return this.endpoint !== undefined;
  }

  async rerank(query: string, documents: string[], topN: number): Promise<RerankedDocument[]> {
    if (!this.endpoint) {
      throw new RerankFailedError('reranking is not configured');
    }
    if (documents.length === 0) {
      return [];
    }

    const body = await this.post(this.endpoint, {
      model: this.model,
      query,
      documents,
      top_n: Math.min(topN, documents.length),
    });

    return parseResults(body, documents.length);
  }

  private async post(endpoint: string, payload: RerankRequest): Promise<unknown> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.apiKey) {
      headers.authorization = `Bearer ${this.apiKey}`;
    }

    for (let attempt = 0; ; attempt++) {
      let failure: string;
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(RERANK_TIMEOUT_MS),
        });
        if (response.ok) {
          return await readJson(response);
        }
        failure = `${response.status} ${(await response.text()).slice(0, 200)}`;
        if (!isRetryable(response.status)) {
          throw new RerankFailedError(`rerank request failed: ${failure}`);
        }
      } catch (error) {
        if (error instanceof RerankFailedError) {
          throw error;
        }
        failure = describe(error);
      }

      if (attempt === RERANK_MAX_RETRIES) {
        throw new RerankFailedError(
          `rerank request failed after ${attempt + 1} attempts: ${failure}`
        );
      }
      await sleep(RERANK_RETRY_DELAY_MS * 2 ** attempt);
    }
  }
}

function isRetryable(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new RerankFailedError(`rerank response is not json: ${text.slice(0, 200)}`);
  }
}

function describe(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }
  const cause = (error as { cause?: unknown }).cause;

  return cause instanceof Error ? `${error.message}: ${cause.message}` : error.message;
}

function parseResults(body: unknown, documentCount: number): RerankedDocument[] {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) {
    throw new RerankFailedError('rerank response has no results array');
  }

  const reranked = results.map((result: unknown) => {
    const { index, relevance_score: score } = (result ?? {}) as {
      index?: unknown;
      relevance_score?: unknown;
    };
    if (
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= documentCount ||
      typeof score !== 'number' ||
      !Number.isFinite(score)
    ) {
      throw new RerankFailedError(
        `rerank response has an invalid result: ${JSON.stringify(result)}`
      );
    }

    return { index, score };
  });

  return reranked.sort((a, b) => b.score - a.score || a.index - b.index);
}
