import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import OpenAI from 'openai';
import request from 'supertest';
import { NO_SOURCES_ANSWER } from '../src/answers/answer.service';
import { AppModule } from '../src/app.module';
import { ChunkIndexService } from '../src/chunks/chunk-index.service';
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

interface Citation {
  number: number;
  chunkId: string;
  source: string;
  headingPath: string;
  content: string;
}

describe('Answers (e2e)', () => {
  const fake = new FakeOpenAi();
  const alias = process.env.CHUNKS_INDEX!;
  let app: NestExpressApplication;

  function ask(body: Record<string, unknown>) {
    return request(app.getHttpServer()).post('/answers').send(body);
  }

  function lastPrompt(): string {
    return fake.chatRequests.at(-1)!.messages[1].content;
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

  it('answers from the retrieved sections and returns the sources it cited', async () => {
    fake.answerNext('Rotate the api keys every month [1].');

    const res = await ask({ question: 'how do I rotate the api keys' }).expect(200);

    expect(res.body).toEqual({
      question: 'how do I rotate the api keys',
      answer: 'Rotate the api keys every month [1].',
      reranked: false,
      citations: [
        expect.objectContaining({
          number: 1,
          source: 'guides/deploy.md',
          headingPath: 'Deploy guide > Secrets',
          content: '## Secrets\n\nRotate the api keys every month.',
        }),
      ],
    });
    const { messages } = fake.chatRequests.at(-1)!;
    expect(messages[0].role).toBe('system');
    expect(lastPrompt()).toContain(
      '[1] Deploy guide > Secrets (guides/deploy.md)\n## Secrets\n\nRotate the api keys every month.'
    );
    expect(lastPrompt().match(/^\[\d+\] /gm)).toHaveLength(5);
    expect(lastPrompt()).toMatch(/\n\nQuestion: how do I rotate the api keys$/);
  });

  it('numbers citations the way the prompt did and drops numbers with no source', async () => {
    fake.answerNext('Refunds take ten days [3][7], see [3].');

    const res = await ask({ question: 'when do refunds arrive', limit: 3 }).expect(200);

    const citations = res.body.citations as Citation[];
    expect(citations).toHaveLength(1);
    const [citation] = citations;
    expect(citation.number).toBe(3);
    expect(lastPrompt()).toContain(
      `[3] ${citation.headingPath} (${citation.source})\n${citation.content}`
    );
    expect(lastPrompt().match(/^\[\d+\] /gm)).toHaveLength(3);
  });

  it('retrieves with the requested strategy and limit', async () => {
    fake.answerNext('Every month [1].');

    const res = await ask({
      question: 'how do I rotate the api keys',
      strategy: 'fixed',
      limit: 1,
    }).expect(200);

    expect(res.body.citations).toEqual([
      expect.objectContaining({ number: 1, source: 'guides/deploy.md', headingPath: '' }),
    ]);
    expect(lastPrompt()).toMatch(/^Sources:\n\n\[1\] Deploy guide \(guides\/deploy\.md\)\n/);
    expect(lastPrompt().match(/^\[\d+\] /gm)).toHaveLength(1);
  });

  it('answers without asking the model when nothing matches', async () => {
    const asked = fake.chatRequests.length;

    const res = await ask({ question: 'zebra quantum entanglement', mode: 'bm25' }).expect(200);

    expect(res.body).toEqual({
      question: 'zebra quantum entanglement',
      answer: NO_SOURCES_ANSWER,
      reranked: false,
      citations: [],
    });
    expect(fake.chatRequests).toHaveLength(asked);
  });

  it('returns 502 when the model fails', async () => {
    fake.failNextChat(500);

    const res = await ask({ question: 'when do refunds arrive', mode: 'bm25' }).expect(502);

    expect(res.body.message).toBe('answer generation failed');
  });

  it.each([
    {},
    { question: '   ' },
    { question: 'refunds', limit: 21 },
    { question: 'refunds', rerank: 'yes' },
    { question: 'refunds', mode: 'semantic' },
  ])('rejects a bad body %j', async (body) => {
    await ask(body).expect(400);
  });
});
