import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { countTokens } from '../chunking/token-counter';
import { EmbeddingFailedError } from './embedding-failed.error';

export const MAX_INPUT_TOKENS = 8191;
export const MAX_BATCH_INPUTS = 256;
export const MAX_BATCH_TOKENS = 100_000;

interface Batch {
  texts: string[];
  tokens: number;
}

@Injectable()
export class EmbeddingService {
  private readonly model: string;
  private readonly dimensions: number;

  constructor(
    private readonly openai: OpenAI,
    config: ConfigService
  ) {
    this.model = config.getOrThrow<string>('EMBEDDING_MODEL');
    this.dimensions = config.getOrThrow<number>('EMBEDDING_DIMENSIONS');
  }

  async embed(texts: string[]): Promise<number[][]> {
    const vectors: number[][] = [];

    for (const batch of toBatches(texts)) {
      vectors.push(...(await this.embedBatch(batch.texts)));
    }

    return vectors;
  }

  private async embedBatch(texts: string[]): Promise<number[][]> {
    let response: OpenAI.CreateEmbeddingResponse;
    try {
      response = await this.openai.embeddings.create({
        model: this.model,
        input: texts,
        dimensions: this.dimensions,
        encoding_format: 'float',
      });
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        throw new EmbeddingFailedError(`embedding request failed: ${error.message}`);
      }
      throw error;
    }

    const vectors = [...response.data]
      .sort((a, b) => a.index - b.index)
      .map((item) => item.embedding);
    if (vectors.length !== texts.length) {
      throw new EmbeddingFailedError(`asked for ${texts.length} embeddings, got ${vectors.length}`);
    }
    const wrongSize = vectors.find((vector) => vector.length !== this.dimensions);
    if (wrongSize) {
      throw new EmbeddingFailedError(
        `got an embedding with ${wrongSize.length} dims, EMBEDDING_DIMENSIONS is ${this.dimensions}`
      );
    }

    return vectors;
  }
}

function toBatches(texts: string[]): Batch[] {
  const batches: Batch[] = [];
  let current: Batch = { texts: [], tokens: 0 };

  for (const text of texts) {
    const tokens = countTokens(text);
    if (tokens === 0 || tokens > MAX_INPUT_TOKENS) {
      throw new RangeError(`each text must have 1-${MAX_INPUT_TOKENS} tokens, got ${tokens}`);
    }
    if (current.texts.length === MAX_BATCH_INPUTS || current.tokens + tokens > MAX_BATCH_TOKENS) {
      batches.push(current);
      current = { texts: [], tokens: 0 };
    }
    current.texts.push(text);
    current.tokens += tokens;
  }
  if (current.texts.length > 0) {
    batches.push(current);
  }

  return batches;
}
