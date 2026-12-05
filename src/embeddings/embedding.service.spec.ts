import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { EmbeddingFailedError } from './embedding-failed.error';
import { EmbeddingService, MAX_BATCH_INPUTS, MAX_INPUT_TOKENS } from './embedding.service';

const DIMENSIONS = 3;

function vectorFor(text: string): number[] {
  return [text.length, 0, 1];
}

function reply(input: string[], data = input.map((text, index) => ({ index, text }))) {
  return {
    object: 'list',
    model: 'text-embedding-3-small',
    usage: { prompt_tokens: 0, total_tokens: 0 },
    data: data.map(({ index, text }) => ({
      object: 'embedding',
      index,
      embedding: vectorFor(text),
    })),
  };
}

describe('EmbeddingService', () => {
  let create: jest.Mock;
  let service: EmbeddingService;

  beforeEach(() => {
    create = jest.fn(({ input }: { input: string[] }) => Promise.resolve(reply(input)));
    const config = {
      getOrThrow: (key: string) =>
        ({ EMBEDDING_MODEL: 'text-embedding-3-small', EMBEDDING_DIMENSIONS: DIMENSIONS })[key],
    } as unknown as ConfigService;

    service = new EmbeddingService({ embeddings: { create } } as unknown as OpenAI, config);
  });

  it('asks for float vectors of the configured model and dims', async () => {
    await expect(service.embed(['a', 'bb'])).resolves.toEqual([vectorFor('a'), vectorFor('bb')]);

    expect(create).toHaveBeenCalledWith({
      model: 'text-embedding-3-small',
      input: ['a', 'bb'],
      dimensions: DIMENSIONS,
      encoding_format: 'float',
    });
  });

  it('returns vectors in input order even when the response is not', async () => {
    create.mockImplementation(({ input }: { input: string[] }) =>
      Promise.resolve(reply(input, input.map((text, index) => ({ index, text })).reverse()))
    );

    await expect(service.embed(['a', 'bb', 'ccc'])).resolves.toEqual([
      vectorFor('a'),
      vectorFor('bb'),
      vectorFor('ccc'),
    ]);
  });

  it('splits large inputs into batches and keeps the order across them', async () => {
    const texts = Array.from({ length: MAX_BATCH_INPUTS * 2 + 5 }, (_, i) =>
      'x'.repeat((i % 7) + 1)
    );

    const vectors = await service.embed(texts);

    expect(create.mock.calls.map(([body]) => body.input.length)).toEqual([
      MAX_BATCH_INPUTS,
      MAX_BATCH_INPUTS,
      5,
    ]);
    expect(vectors).toEqual(texts.map(vectorFor));
  });

  it('starts a new batch before the token budget is exceeded', async () => {
    const big = 'word '.repeat(8000).trim();

    await service.embed(Array.from({ length: 13 }, () => big));

    expect(create.mock.calls.map(([body]) => body.input.length)).toEqual([12, 1]);
  });

  it('makes no request for no texts', async () => {
    await expect(service.embed([])).resolves.toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });

  it('refuses empty texts and texts over the model input limit', async () => {
    await expect(service.embed([''])).rejects.toThrow(RangeError);
    await expect(service.embed(['word '.repeat(MAX_INPUT_TOKENS + 1)])).rejects.toThrow(RangeError);
    expect(create).not.toHaveBeenCalled();
  });

  it('wraps provider errors', async () => {
    create.mockRejectedValue(
      new OpenAI.RateLimitError(429, { message: 'slow down' }, 'slow down', new Headers())
    );

    await expect(service.embed(['a'])).rejects.toThrow(EmbeddingFailedError);
    await expect(service.embed(['a'])).rejects.toThrow('embedding request failed: 429 slow down');
  });

  it('fails when the provider returns the wrong number of vectors or dims', async () => {
    create.mockResolvedValueOnce(reply(['a']));
    await expect(service.embed(['a', 'b'])).rejects.toThrow('asked for 2 embeddings, got 1');

    create.mockResolvedValueOnce({
      ...reply(['a']),
      data: [{ object: 'embedding', index: 0, embedding: [1, 2] }],
    });
    await expect(service.embed(['a'])).rejects.toThrow(
      'got an embedding with 2 dims, EMBEDDING_DIMENSIONS is 3'
    );
  });
});
