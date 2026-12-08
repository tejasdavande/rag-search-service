import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import OpenAI from 'openai';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ChunkIndexService } from '../src/chunks/chunk-index.service';
import { documentIdFor } from '../src/documents/document-ingestion.service';
import { RerankService } from '../src/reranking/rerank.service';
import { setupApp } from '../src/setup-app';
import { dropChunkIndexes } from './drop-chunk-index';
import { FakeOpenAi } from './fake-openai';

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
  documentId: string;
  headingPath: string;
  score: number;
}

describe('Search (e2e)', () => {
  const fake = new FakeOpenAi();
  const alias = process.env.CHUNKS_INDEX!;
  let app: NestExpressApplication;

  function search(body: Record<string, unknown>) {
    return request(app.getHttpServer()).post('/search').send(body);
  }

  beforeAll(async () => {
    await fake.start();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OpenAI)
      .useValue(new OpenAI({ apiKey: 'sk-test', baseURL: fake.baseUrl, maxRetries: 0 }))
      .overrideProvider(RerankService)
      .useValue(
        new RerankService({
          get: () => undefined,
          getOrThrow: () => 'rerank-v3.5',
        } as unknown as ConfigService)
      )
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
    await fake.stop();
    await dropChunkIndexes(alias);
  });

  it('finds the matching section with hybrid search over heading chunks by default', async () => {
    const res = await search({ query: 'how do I rotate the api keys' }).expect(200);

    expect(res.body).toMatchObject({
      query: 'how do I rotate the api keys',
      strategy: 'heading',
      mode: 'hybrid',
      reranked: false,
    });
    const results = res.body.results as SearchResult[];
    expect(results[0]).toEqual({
      chunkId: `${documentIdFor('guides/deploy.md')}-heading-2`,
      documentId: documentIdFor('guides/deploy.md'),
      source: 'guides/deploy.md',
      title: 'Deploy guide',
      headingPath: 'Deploy guide > Secrets',
      position: 2,
      content: '## Secrets\n\nRotate the api keys every month.',
      score: expect.any(Number),
    });
    expect(results).toHaveLength(5);
    expect(results.every((result) => result.chunkId.includes('-heading-'))).toBe(true);
    const scores = results.map((result) => result.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('keeps chunks that only the vector search found', async () => {
    const bm25 = await search({ query: 'kubernetes', mode: 'bm25' }).expect(200);
    const hybrid = await search({ query: 'kubernetes' }).expect(200);

    expect(bm25.body.results).toEqual([]);
    expect(hybrid.body.results).toHaveLength(5);
  });

  it('ranks a chunk both searches agree on above ones only one of them found', async () => {
    const res = await search({ query: 'refunds to the card', limit: 1 }).expect(200);

    expect(res.body.results.map((result: SearchResult) => result.headingPath)).toEqual([
      'Billing > Refunds',
    ]);
  });

  it('searches the chunks of the asked strategy and caps them at the limit', async () => {
    const fixed = await search({ query: 'month', strategy: 'fixed' }).expect(200);
    const limited = await search({ query: 'month', limit: 2 }).expect(200);

    expect(fixed.body.results).toHaveLength(2);
    expect(
      fixed.body.results.every((result: SearchResult) => result.chunkId.includes('-fixed-'))
    ).toBe(true);
    expect(limited.body.results).toHaveLength(2);
  });

  it('uses only bm25 in bm25 mode, so the query is never embedded', async () => {
    const before = fake.requests.length;

    const res = await search({ query: 'rotating keys', mode: 'bm25' }).expect(200);

    expect(fake.requests).toHaveLength(before);
    expect(res.body.results[0].headingPath).toBe('Deploy guide > Secrets');
  });

  it('embeds the query once in knn mode', async () => {
    const before = fake.requests.length;

    const res = await search({ query: 'rotate the api keys', mode: 'knn', limit: 3 }).expect(200);

    expect(fake.requests.slice(before)).toEqual([
      expect.objectContaining({ input: ['rotate the api keys'], dimensions: 1536 }),
    ]);
    expect(res.body.results).toHaveLength(3);
    expect(res.body.results[0].headingPath).toBe('Deploy guide > Secrets');
  });

  it('answers 502 when the query cannot be embedded, while bm25 mode still works', async () => {
    fake.failNext(500);

    await search({ query: 'rotate the api keys' }).expect(502);
    await search({ query: 'rotate the api keys', mode: 'bm25' }).expect(200);
  });

  it('validates the body', async () => {
    await search({}).expect(400);
    await search({ query: '' }).expect(400);
    await search({ query: '   ' }).expect(400);
    await search({ query: 'x'.repeat(1001) }).expect(400);
    await search({ query: 'keys', strategy: 'sentence' }).expect(400);
    await search({ query: 'keys', strategy: null }).expect(400);
    await search({ query: 'keys', mode: 'semantic' }).expect(400);
    await search({ query: 'keys', limit: 0 }).expect(400);
    await search({ query: 'keys', limit: 51 }).expect(400);
    await search({ query: 'keys', limit: 2.5 }).expect(400);
  });
});
