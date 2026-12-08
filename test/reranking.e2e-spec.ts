import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { validate } from '../src/config/env.validator';
import { RerankFailedError } from '../src/reranking/rerank-failed.error';
import { RerankService } from '../src/reranking/rerank.service';
import { RerankingModule } from '../src/reranking/reranking.module';
import { FakeReranker } from './fake-reranker';

describe('Reranking (e2e)', () => {
  const fake = new FakeReranker();
  let moduleRef: TestingModule;
  let reranker: RerankService;

  beforeAll(async () => {
    await fake.start();
    process.env.RERANK_URL = fake.baseUrl;
    process.env.RERANK_API_KEY = 'rerank-test-key';
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, validate }), RerankingModule],
    }).compile();
    reranker = moduleRef.get(RerankService);
  });

  afterAll(async () => {
    await moduleRef.close();
    await fake.stop();
  });

  beforeEach(() => {
    fake.calls.length = 0;
  });

  it('sends the query and documents with the key and model, and returns them best first', async () => {
    const documents = [
      'Build the image with docker build.',
      'Rotate the api keys every month.',
      'Invoices are emailed monthly.',
    ];

    const results = await reranker.rerank('rotate the api keys', documents, 2);

    expect(reranker.enabled).toBe(true);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0].headers.authorization).toBe('Bearer rerank-test-key');
    expect(fake.calls[0].body).toEqual({
      model: 'rerank-v3.5',
      query: 'rotate the api keys',
      documents,
      top_n: 2,
    });
    expect(results).toEqual([
      { index: 1, score: 1 },
      { index: 0, score: 0.25 },
    ]);
  });

  it('retries a rate limit and a server error, then succeeds', async () => {
    fake.failNext(429, 502);

    await expect(reranker.rerank('keys', ['api keys'], 1)).resolves.toEqual([
      { index: 0, score: 1 },
    ]);
    expect(fake.calls).toHaveLength(1);
  });

  it('fails with RerankFailedError when the provider keeps failing or says the request is bad', async () => {
    fake.failNext(503, 503, 503);
    await expect(reranker.rerank('keys', ['api keys'], 1)).rejects.toThrow(
      'rerank request failed after 3 attempts: 503 {"message":"fake 503"}'
    );

    fake.failNext(401);
    await expect(reranker.rerank('keys', ['api keys'], 1)).rejects.toThrow(RerankFailedError);
    expect(fake.calls).toHaveLength(0);
  });

  it('fails on a 200 that is not json', async () => {
    fake.replyNext(200, '<html>gateway</html>');

    await expect(reranker.rerank('keys', ['api keys'], 1)).rejects.toThrow(
      'rerank response is not json: <html>gateway</html>'
    );
  });
});
