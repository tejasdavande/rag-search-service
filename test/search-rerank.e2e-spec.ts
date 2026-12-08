import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import OpenAI from 'openai';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ChunkIndexService } from '../src/chunks/chunk-index.service';
import { RerankService } from '../src/reranking/rerank.service';
import { setupApp } from '../src/setup-app';
import { dropChunkIndexes } from './drop-chunk-index';
import { FakeOpenAi } from './fake-openai';
import { fakeRelevance, FakeReranker } from './fake-reranker';

const DEPLOY_GUIDE = [
  '# Deploy guide',
  '',
  'How the service gets shipped.',
  '',
  '## Docker',
  '',
  'Build the image with `docker build` and push it to the registry.',
  '',
  '## Secrets',
  '',
  'Rotate the api keys every month.',
].join('\n');

const BILLING = [
  '# Billing',
  '',
  '## Invoices',
  '',
  'Invoices are emailed on the first day of the month.',
  '',
  '## Refunds',
  '',
  'Refunds go back to the original card within ten days.',
].join('\n');

interface SearchResult {
  chunkId: string;
  title: string;
  headingPath: string;
  content: string;
  score: number;
}

function rerankerOn(baseUrl: string): RerankService {
  const env: Record<string, string> = {
    RERANK_URL: baseUrl,
    RERANK_API_KEY: 'rerank-test-key',
    RERANK_MODEL: 'rerank-v3.5',
  };
  const config = { get: (key: string) => env[key], getOrThrow: (key: string) => env[key] };

  return new RerankService(config as unknown as ConfigService);
}

describe('Search with reranking (e2e)', () => {
  const openai = new FakeOpenAi();
  const reranker = new FakeReranker();
  const alias = process.env.CHUNKS_INDEX!;
  let app: NestExpressApplication;

  function search(body: Record<string, unknown>) {
    return request(app.getHttpServer()).post('/search').send(body);
  }

  beforeAll(async () => {
    await openai.start();
    await reranker.start();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OpenAI)
      .useValue(new OpenAI({ apiKey: 'sk-test', baseURL: openai.baseUrl, maxRetries: 0 }))
      .overrideProvider(RerankService)
      .useValue(rerankerOn(reranker.baseUrl))
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    setupApp(app);
    await app.init();
    await app.get(ChunkIndexService).ensureIndex();

    for (const [source, content] of [
      ['guides/deploy.md', DEPLOY_GUIDE],
      ['guides/billing.md', BILLING],
    ]) {
      await request(app.getHttpServer())
        .post('/documents/markdown')
        .send({ source, content })
        .expect(201);
    }
  });

  afterAll(async () => {
    await app.close();
    await openai.stop();
    await reranker.stop();
    await dropChunkIndexes(alias);
  });

  beforeEach(() => {
    reranker.calls.length = 0;
  });

  it('sends every candidate to the reranker and returns its top results with its scores', async () => {
    const query = 'rotate the api keys';

    const res = await search({ query, limit: 2 }).expect(200);

    expect(res.body.reranked).toBe(true);
    expect(reranker.calls).toHaveLength(1);
    const call = reranker.calls[0];
    expect(call.headers.authorization).toBe('Bearer rerank-test-key');
    expect(call.body).toMatchObject({ model: 'rerank-v3.5', query, top_n: 2 });
    expect(call.body.documents).toHaveLength(5);
    expect(call.body.documents).toContain(
      'Deploy guide\n\nDeploy guide > Secrets\n\n## Secrets\n\nRotate the api keys every month.'
    );

    const results = res.body.results as SearchResult[];
    expect(results).toHaveLength(2);
    expect(results[0].headingPath).toBe('Deploy guide > Secrets');
    for (const result of results) {
      const text = [result.title, result.headingPath, result.content].join('\n\n');
      expect(result.score).toBe(fakeRelevance(query, text));
    }
  });

  it('puts the chunk the reranker picks first, even one retrieval ranked last', async () => {
    const retrieval = await search({ query: 'month', limit: 5, rerank: false }).expect(200);
    const last = (retrieval.body.results as SearchResult[])[4];
    reranker.replyNext(200, JSON.stringify({ results: [{ index: 4, relevance_score: 0.99 }] }));

    const res = await search({ query: 'month', limit: 1 }).expect(200);

    expect(retrieval.body.reranked).toBe(false);
    expect(res.body.results.map((result: SearchResult) => [result.chunkId, result.score])).toEqual([
      [last.chunkId, 0.99],
    ]);
  });

  it('reranks bm25 results too, still without embedding the query', async () => {
    const embedded = openai.requests.length;

    const res = await search({ query: 'refunds card', mode: 'bm25' }).expect(200);

    expect(res.body.reranked).toBe(true);
    expect(openai.requests).toHaveLength(embedded);
    expect(reranker.calls[0].body.documents).toHaveLength(1);
    expect(res.body.results[0].headingPath).toBe('Billing > Refunds');
  });

  it('never calls the reranker for rerank: false', async () => {
    const res = await search({ query: 'month', rerank: false }).expect(200);

    expect(res.body.reranked).toBe(false);
    expect(reranker.calls).toHaveLength(0);
  });

  it('falls back to the retrieval order when the reranker keeps failing', async () => {
    const retrieval = await search({ query: 'month', limit: 3, rerank: false }).expect(200);
    reranker.failNext(503, 503, 503);

    const res = await search({ query: 'month', limit: 3 }).expect(200);

    expect(res.body.reranked).toBe(false);
    expect(res.body.results).toEqual(retrieval.body.results);
  });

  it('rejects a rerank flag that is not a boolean', async () => {
    await search({ query: 'month', rerank: 'yes' }).expect(400);
    await search({ query: 'month', rerank: null }).expect(400);
  });
});
