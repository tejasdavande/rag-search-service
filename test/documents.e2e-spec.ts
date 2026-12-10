import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Client } from '@elastic/elasticsearch';
import OpenAI from 'openai';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ChunkRecord } from '../src/chunks/chunk-record';
import { ChunkIndexService } from '../src/chunks/chunk-index.service';
import { documentIdFor, embeddingText } from '../src/documents/document-ingestion.service';
import { MAX_PDF_BYTES } from '../src/documents/documents.controller';
import { setupApp } from '../src/setup-app';
import { dropChunkIndexes } from './drop-chunk-index';
import { fakeEmbedding, FakeOpenAi } from './fake-openai';
import { makePdf } from './make-pdf';

const GUIDE = [
  '---',
  'owner: platform-team',
  '---',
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

describe('Documents (e2e)', () => {
  const fake = new FakeOpenAi();
  const alias = process.env.CHUNKS_INDEX!;
  let app: NestExpressApplication;
  let client: Client;

  async function chunksOf(source: string): Promise<ChunkRecord[]> {
    const result = await client.search<ChunkRecord>({
      index: alias,
      size: 1000,
      _source_exclude_vectors: false,
      query: { term: { document_id: documentIdFor(source) } },
      sort: [{ strategy: 'asc' }, { position: 'asc' }],
    });

    return result.hits.hits.map((hit) => hit._source!);
  }

  beforeAll(async () => {
    await fake.start();
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(OpenAI)
      .useValue(new OpenAI({ apiKey: 'sk-test', baseURL: fake.baseUrl, maxRetries: 0 }))
      .compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    setupApp(app);
    await app.init();
    client = app.get(Client);
    await app.get(ChunkIndexService).ensureIndex();
  });

  afterAll(async () => {
    await app.close();
    await fake.stop();
    await dropChunkIndexes(alias);
  });

  it('indexes a markdown document with both strategies and their embeddings', async () => {
    const res = await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source: 'guides/deploy.md', content: GUIDE })
      .expect(201);

    expect(res.body).toEqual({
      documentId: documentIdFor('guides/deploy.md'),
      source: 'guides/deploy.md',
      title: 'Deploy guide',
      chunks: { fixed: 1, heading: 3 },
    });

    const chunks = await chunksOf('guides/deploy.md');
    expect(chunks.map((c) => [c.strategy, c.position, c.heading_path])).toEqual([
      ['fixed', 0, ''],
      ['heading', 0, 'Deploy guide'],
      ['heading', 1, 'Deploy guide > Docker'],
      ['heading', 2, 'Deploy guide > Secrets'],
    ]);
    expect(chunks.every((c) => c.title === 'Deploy guide' && !c.content.includes('owner'))).toBe(
      true
    );
    const secrets = chunks[3];
    expect(secrets.content).toBe('## Secrets\n\nRotate the api keys every month.');
    expect(secrets.token_count).toBeGreaterThan(0);
    const expected = fakeEmbedding(
      embeddingText('Deploy guide', {
        content: secrets.content,
        headingPath: ['Deploy guide', 'Secrets'],
        tokenCount: secrets.token_count,
      }),
      1536
    );
    expect(secrets.embedding.map(Math.fround)).toEqual(expected.map(Math.fround));
  });

  it('finds the matching section by vector and by text once ingested', async () => {
    await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source: 'guides/deploy.md', content: GUIDE })
      .expect(201);

    const knn = await client.search<ChunkRecord>({
      index: alias,
      knn: {
        field: 'embedding',
        query_vector: fakeEmbedding('rotate api keys', 1536),
        k: 1,
        num_candidates: 10,
        filter: { term: { strategy: 'heading' } },
      },
    });
    expect(knn.hits.hits[0]._source?.heading_path).toBe('Deploy guide > Secrets');

    const bm25 = await client.search<ChunkRecord>({
      index: alias,
      query: {
        bool: {
          must: { match: { content: 'registry' } },
          filter: { term: { strategy: 'heading' } },
        },
      },
    });
    expect(bm25.hits.hits.map((hit) => hit._source?.heading_path)).toEqual([
      'Deploy guide > Docker',
    ]);
  });

  it('replaces the chunks of a source sent again and removes the ones left over', async () => {
    const source = 'guides/replace.md';
    await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source, content: GUIDE })
      .expect(201);

    await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source, content: '# Deploy guide\n\nNow it is one paragraph.' })
      .expect(201);

    const chunks = await chunksOf(source);
    expect(chunks.map((c) => [c.strategy, c.position, c.content])).toEqual([
      ['fixed', 0, '# Deploy guide\n\nNow it is one paragraph.'],
      ['heading', 0, '# Deploy guide\n\nNow it is one paragraph.'],
    ]);
  });

  it('drops every heading chunk when a new version has no heading sections', async () => {
    const source = 'guides/headings-only.md';
    await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source, content: GUIDE })
      .expect(201);

    const res = await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source, content: '# Only\n\n## Headings' })
      .expect(201);

    expect(res.body.chunks).toEqual({ fixed: 1, heading: 0 });
    expect((await chunksOf(source)).map((c) => c.strategy)).toEqual(['fixed']);
  });

  it('keeps documents from different sources apart', async () => {
    await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source: 'notes/a.md', content: 'Alpha notes.' })
      .expect(201);
    await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source: 'notes/b.md', content: 'Beta notes.' })
      .expect(201);

    expect((await chunksOf('notes/a.md')).map((c) => c.content)).toEqual([
      'Alpha notes.',
      'Alpha notes.',
    ]);
    expect(await chunksOf('notes/b.md')).toHaveLength(2);
  });

  it('accepts a document bigger than the default 100kb body limit', async () => {
    const section = (i: number) => `## Part ${i}\n\n${'Lorem ipsum dolor sit amet. '.repeat(40)}`;
    const content = Array.from({ length: 120 }, (_, i) => section(i)).join('\n\n');
    expect(Buffer.byteLength(content)).toBeGreaterThan(130_000);

    const res = await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source: 'big.md', content })
      .expect(201);

    expect(res.body.chunks.heading).toBe(120);
    expect(await chunksOf('big.md')).toHaveLength(res.body.chunks.fixed + 120);
  });

  it('answers 502 and writes nothing when the embedding provider fails', async () => {
    fake.failNext(500);

    await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source: 'guides/failed.md', content: GUIDE })
      .expect(502);

    expect(await chunksOf('guides/failed.md')).toEqual([]);
  });

  it('answers 422 for a document with no text', async () => {
    await request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source: 'empty.md', content: '---\nowner: x\n---\n\n' })
      .expect(422);
  });

  it('validates the body', async () => {
    const server = app.getHttpServer();

    await request(server).post('/documents/markdown').send({ content: GUIDE }).expect(400);
    await request(server).post('/documents/markdown').send({ source: 'a.md' }).expect(400);
    await request(server)
      .post('/documents/markdown')
      .send({ source: 'a.md', content: GUIDE, title: '' })
      .expect(400);
    await request(server)
      .post('/documents/markdown')
      .send({ source: 'x'.repeat(513), content: GUIDE })
      .expect(400);
  });

  describe('html', () => {
    const PAGE = [
      '<!doctype html><html><head><title>Billing | Acme docs</title>',
      '<script>window.analytics = true</script></head><body>',
      '<header><a href="/">Acme</a></header><nav><a href="/docs">Docs</a></nav>',
      '<main><h1>Billing</h1><p>How invoices and refunds work.</p>',
      '<h2>Refunds</h2><p>Refunds go back to the original card within ten days.</p>',
      '<p>Set <code>refund_window</code> to change it.</p></main>',
      '<footer>Copyright Acme</footer></body></html>',
    ].join('');

    it('indexes the page content as markdown under its h1, without the page chrome', async () => {
      const res = await request(app.getHttpServer())
        .post('/documents/html')
        .send({ source: 'https://docs.acme.test/billing', content: PAGE })
        .expect(201);

      expect(res.body).toEqual({
        documentId: documentIdFor('https://docs.acme.test/billing'),
        source: 'https://docs.acme.test/billing',
        title: 'Billing',
        chunks: { fixed: 1, heading: 2 },
      });
      const chunks = await chunksOf('https://docs.acme.test/billing');
      expect(chunks.filter((chunk) => chunk.strategy === 'heading')).toEqual([
        expect.objectContaining({
          heading_path: 'Billing',
          content: '# Billing\n\nHow invoices and refunds work.',
        }),
        expect.objectContaining({
          heading_path: 'Billing > Refunds',
          content: [
            '## Refunds',
            '',
            'Refunds go back to the original card within ten days.',
            '',
            'Set `refund_window` to change it.',
          ].join('\n'),
        }),
      ]);
      const text = chunks.map((chunk) => chunk.content).join('\n');
      for (const chrome of ['analytics', 'Acme', 'Docs', 'Copyright']) {
        expect(text).not.toContain(chrome);
      }
    });

    it('makes the page searchable like any other document', async () => {
      await request(app.getHttpServer())
        .post('/documents/html')
        .send({ source: 'https://docs.acme.test/billing', content: PAGE })
        .expect(201);

      const res = await request(app.getHttpServer())
        .post('/search')
        .send({ query: 'when do refunds reach the card', mode: 'bm25', rerank: false })
        .expect(200);

      expect(res.body.results[0]).toMatchObject({
        source: 'https://docs.acme.test/billing',
        headingPath: 'Billing > Refunds',
      });
    });

    it('answers 422 for a page with no text and 400 for a bad body', async () => {
      const server = app.getHttpServer();

      await request(server)
        .post('/documents/html')
        .send({ source: 'empty.html', content: '<html><body><nav>Home</nav></body></html>' })
        .expect(422);
      await request(server).post('/documents/html').send({ source: 'a.html' }).expect(400);
    });
  });

  describe('pdf', () => {
    function upload(pdf: Buffer, filename = 'handbook.pdf') {
      return request(app.getHttpServer()).post('/documents/pdf').attach('file', pdf, filename);
    }

    it('indexes an uploaded pdf with a section per page, named after the file', async () => {
      const pdf = await makePdf(
        [
          ['Leave policy', 'Everyone gets 25 days of paid leave.'],
          [],
          ['Expenses', 'Claim travel within 30 days.'],
        ],
        'Staff handbook'
      );

      const res = await upload(pdf).expect(201);

      expect(res.body).toEqual({
        documentId: documentIdFor('handbook.pdf'),
        source: 'handbook.pdf',
        title: 'Staff handbook',
        chunks: { fixed: 1, heading: 2 },
      });
      const headings = (await chunksOf('handbook.pdf')).filter((c) => c.strategy === 'heading');
      expect(headings.map(({ heading_path, content }) => [heading_path, content])).toEqual([
        ['Page 1', '## Page 1\n\nLeave policy\nEveryone gets 25 days of paid leave.'],
        ['Page 3', '## Page 3\n\nExpenses\nClaim travel within 30 days.'],
      ]);

      const search = await request(app.getHttpServer())
        .post('/search')
        .send({ query: 'how long do I have to claim travel', mode: 'bm25', rerank: false })
        .expect(200);
      expect(search.body.results[0]).toMatchObject({
        source: 'handbook.pdf',
        headingPath: 'Page 3',
      });
    });

    it('takes source and title from the form fields when given', async () => {
      const res = await request(app.getHttpServer())
        .post('/documents/pdf')
        .field('source', 'policies/handbook-2026.pdf')
        .field('title', 'Handbook 2026')
        .attach('file', await makePdf([['Some text.']], 'Untitled'), 'upload.pdf')
        .expect(201);

      expect(res.body).toMatchObject({
        source: 'policies/handbook-2026.pdf',
        title: 'Handbook 2026',
      });
    });

    it('answers 422 for a file that is not a pdf and for a pdf without text', async () => {
      const notPdf = await upload(Buffer.from('just text'), 'notes.pdf').expect(422);
      expect(notPdf.body.message).toBe('file is not a readable pdf');

      const scanned = await upload(await makePdf([[], []]), 'scan.pdf').expect(422);
      expect(scanned.body.message).toBe('document has no text to index');
    });

    it('answers 400 without a file or with a bad field, 413 over 20 MB', async () => {
      const server = app.getHttpServer();
      const pdf = await makePdf([['x']]);

      await request(server).post('/documents/pdf').field('source', 'a.pdf').expect(400);
      await request(server).post('/documents/pdf').attach('upload', pdf, 'a.pdf').expect(400);
      await request(server)
        .post('/documents/pdf')
        .field('title', '')
        .attach('file', pdf, 'a.pdf')
        .expect(400);
      await upload(Buffer.alloc(MAX_PDF_BYTES + 1), 'big.pdf').expect(413);
    });
  });
});
