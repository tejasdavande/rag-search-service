import { ConfigService } from '@nestjs/config';
import { RerankFailedError } from './rerank-failed.error';
import { RerankService } from './rerank.service';

function serviceWith(env: Record<string, string | undefined>) {
  const values: Record<string, string | undefined> = { RERANK_MODEL: 'rerank-v3.5', ...env };
  const config = {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => values[key],
  } as unknown as ConfigService;

  return new RerankService(config);
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('RerankService', () => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => jest.restoreAllMocks());

  it('is disabled without RERANK_URL and refuses to rerank', async () => {
    const service = serviceWith({});

    expect(service.enabled).toBe(false);
    await expect(service.rerank('q', ['a'], 1)).rejects.toThrow('reranking is not configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the cohere request shape to <url>/rerank with a bearer key', async () => {
    fetchMock.mockResolvedValue(json(200, { results: [{ index: 0, relevance_score: 0.9 }] }));
    const service = serviceWith({ RERANK_URL: 'https://api.example.com/v2/', RERANK_API_KEY: 'k' });

    await service.rerank('rotate keys', ['a', 'b', 'c'], 2);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.com/v2/rerank');
    expect(init.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer k',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      model: 'rerank-v3.5',
      query: 'rotate keys',
      documents: ['a', 'b', 'c'],
      top_n: 2,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('sends no authorization header without a key and caps top_n at the document count', async () => {
    fetchMock.mockResolvedValue(json(200, { results: [] }));
    const service = serviceWith({ RERANK_URL: 'http://reranker:8080' });

    await service.rerank('q', ['a', 'b'], 10);

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(init.body as string).top_n).toBe(2);
  });

  it('skips the call when there is nothing to rerank', async () => {
    const service = serviceWith({ RERANK_URL: 'http://reranker:8080' });

    await expect(service.rerank('q', [], 5)).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns the results best first', async () => {
    fetchMock.mockResolvedValue(
      json(200, {
        results: [
          { index: 2, relevance_score: 0.1 },
          { index: 0, relevance_score: 0.8 },
          { index: 1, relevance_score: 0.8 },
        ],
      })
    );
    const service = serviceWith({ RERANK_URL: 'http://reranker:8080' });

    await expect(service.rerank('q', ['a', 'b', 'c'], 3)).resolves.toEqual([
      { index: 0, score: 0.8 },
      { index: 1, score: 0.8 },
      { index: 2, score: 0.1 },
    ]);
  });

  it.each([
    [{}, 'no results array'],
    [{ results: [{ index: 3, relevance_score: 0.5 }] }, 'invalid result'],
    [{ results: [{ index: 1.5, relevance_score: 0.5 }] }, 'invalid result'],
    [{ results: [{ index: 0, relevance_score: '0.5' }] }, 'invalid result'],
    [{ results: [null] }, 'invalid result'],
  ])('rejects a malformed response %j', async (body, message) => {
    fetchMock.mockResolvedValue(json(200, body));
    const service = serviceWith({ RERANK_URL: 'http://reranker:8080' });

    await expect(service.rerank('q', ['a', 'b', 'c'], 3)).rejects.toThrow(message);
  });

  it('fails right away on a client error', async () => {
    fetchMock.mockResolvedValue(json(400, { message: 'bad model' }));
    const service = serviceWith({ RERANK_URL: 'http://reranker:8080' });

    await expect(service.rerank('q', ['a'], 1)).rejects.toThrow(
      'rerank request failed: 400 {"message":"bad model"}'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries rate limits, server errors and network errors twice', async () => {
    fetchMock
      .mockResolvedValueOnce(json(429, {}))
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(json(200, { results: [{ index: 0, relevance_score: 1 }] }));
    const service = serviceWith({ RERANK_URL: 'http://reranker:8080' });

    await expect(service.rerank('q', ['a'], 1)).resolves.toEqual([{ index: 0, score: 1 }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('gives up after three attempts', async () => {
    fetchMock.mockImplementation(async () => json(503, { message: 'overloaded' }));
    const service = serviceWith({ RERANK_URL: 'http://reranker:8080' });

    await expect(service.rerank('q', ['a'], 1)).rejects.toThrow(
      new RerankFailedError('rerank request failed after 3 attempts: 503 {"message":"overloaded"}')
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
