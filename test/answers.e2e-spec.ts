import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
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

interface SseEvent {
  event: string;
  data: Record<string, unknown>;
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const lines = block.split('\n');
      return {
        event: lines.find((line) => line.startsWith('event: '))!.slice('event: '.length),
        data: JSON.parse(lines.find((line) => line.startsWith('data: '))!.slice('data: '.length)),
      };
    });
}

async function waitFor(check: () => boolean, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!check() && Date.now() < deadline) {
    await sleep(20);
  }
  return check();
}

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
  let baseUrl: string;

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
    await app.listen(0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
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

  describe('streaming', () => {
    function streamAnswer(body: Record<string, unknown>, signal?: AbortSignal) {
      return fetch(`${baseUrl}/answers/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });
    }

    it('streams the sources, then the answer in pieces, then the cited sources', async () => {
      fake.answerNext('Rotate the api keys every month [1].');

      const res = await streamAnswer({ question: 'how do I rotate the api keys' });

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/^text\/event-stream/);
      const events = parseSse(await res.text());
      const [sources, ...rest] = events;
      const done = rest.pop()!;
      expect(sources.event).toBe('sources');
      expect(sources.data.reranked).toBe(false);
      expect(sources.data.sources).toHaveLength(5);
      expect((sources.data.sources as Citation[])[0]).toMatchObject({
        number: 1,
        headingPath: 'Deploy guide > Secrets',
      });
      expect(rest.length).toBeGreaterThan(1);
      expect(rest.every((event) => event.event === 'delta')).toBe(true);
      expect(rest.map((event) => event.data.text).join('')).toBe(
        'Rotate the api keys every month [1].'
      );
      expect(done).toEqual({
        event: 'done',
        data: {
          answer: 'Rotate the api keys every month [1].',
          citations: [(sources.data.sources as Citation[])[0]],
        },
      });
      expect(fake.chatRequests.at(-1)!.stream).toBe(true);
    });

    it('streams the no-sources answer without asking the model', async () => {
      const asked = fake.chatRequests.length;

      const res = await streamAnswer({ question: 'zebra quantum entanglement', mode: 'bm25' });

      expect(parseSse(await res.text())).toEqual([
        { event: 'sources', data: { reranked: false, sources: [] } },
        { event: 'delta', data: { text: NO_SOURCES_ANSWER } },
        { event: 'done', data: { answer: NO_SOURCES_ANSWER, citations: [] } },
      ]);
      expect(fake.chatRequests).toHaveLength(asked);
    });

    it('answers 502 with json when the model request fails before streaming', async () => {
      fake.failNextChat(500);

      const res = await streamAnswer({ question: 'when do refunds arrive', mode: 'bm25' });

      expect(res.status).toBe(502);
      expect(res.headers.get('content-type')).toMatch(/^application\/json/);
      expect(await res.json()).toMatchObject({ message: 'answer generation failed' });
    });

    it('answers 400 on a bad body', async () => {
      const res = await streamAnswer({ question: 'refunds', limit: 21 });

      expect(res.status).toBe(400);
    });

    it('ends with an error event when the model stream breaks', async () => {
      fake.breakNextStream();

      const res = await streamAnswer({ question: 'when do refunds arrive', mode: 'bm25' });

      const events = parseSse(await res.text());
      expect(events[0].event).toBe('sources');
      expect(events.at(-1)).toEqual({
        event: 'error',
        data: { message: 'answer generation failed' },
      });
      expect(events.some((event) => event.event === 'done')).toBe(false);
    });

    it('stops the model request when the client disconnects', async () => {
      fake.delayStream(100);
      fake.answerNext(`${Array.from({ length: 30 }, (_, i) => `word${i}`).join(' ')} [1].`);
      const aborted = fake.abortedStreams;
      const client = new AbortController();

      try {
        const res = await streamAnswer({ question: 'api keys', mode: 'bm25' }, client.signal);
        const reader = res.body!.getReader();
        let received = '';
        while (!received.includes('event: delta')) {
          const { value, done } = await reader.read();
          if (done) {
            break;
          }
          received += new TextDecoder().decode(value);
        }
        expect(received).toContain('event: delta');
        client.abort();

        expect(await waitFor(() => fake.abortedStreams > aborted)).toBe(true);
      } finally {
        fake.delayStream(0);
      }
    });
  });
});
