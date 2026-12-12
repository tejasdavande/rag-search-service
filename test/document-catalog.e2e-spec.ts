import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import OpenAI from 'openai';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { ChunkIndexService } from '../src/chunks/chunk-index.service';
import { DocumentPageDto } from '../src/documents/dto/document-page.dto';
import { setupApp } from '../src/setup-app';
import { dropChunkIndexes } from './drop-chunk-index';
import { FakeOpenAi } from './fake-openai';

const SOURCES = ['alpha.md', 'beta.md', 'gamma.md'];

function markdown(title: string, sections: number): string {
  const body = Array.from(
    { length: sections },
    (_, i) => `## Part ${i + 1}\n\nSome text about ${title} number ${i + 1}.`
  );
  return [`# ${title}`, '', ...body].join('\n\n');
}

describe('Document catalog (e2e)', () => {
  const fake = new FakeOpenAi();
  const alias = process.env.CHUNKS_INDEX!;
  let app: NestExpressApplication;

  function ingest(source: string, sections: number) {
    return request(app.getHttpServer())
      .post('/documents/markdown')
      .send({ source, content: markdown(source.replace('.md', ''), sections) })
      .expect(201);
  }

  async function list(query = ''): Promise<DocumentPageDto> {
    const res = await request(app.getHttpServer()).get(`/documents${query}`).expect(200);
    return res.body as DocumentPageDto;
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
    await app.get(ChunkIndexService).ensureIndex();
  });

  afterAll(async () => {
    await app.close();
    await fake.stop();
    await dropChunkIndexes(alias);
  });

  it('lists nothing before anything is indexed', async () => {
    expect(await list()).toEqual({ documents: [], nextCursor: null });
  });

  it('lists every indexed document with its chunk counts, a page at a time', async () => {
    const responses = await Promise.all(SOURCES.map((source, i) => ingest(source, i + 1)));
    const ingested = new Map(responses.map((res) => [res.body.documentId as string, res.body]));

    const first = await list('?limit=2');
    expect(first.documents).toHaveLength(2);
    expect(first.nextCursor).toBe(first.documents[1].documentId);

    const second = await list(`?limit=2&after=${first.nextCursor}`);
    expect(second.documents).toHaveLength(1);
    expect(second.nextCursor).toBeNull();

    const listed = [...first.documents, ...second.documents];
    expect(listed.map((doc) => doc.documentId)).toEqual([...ingested.keys()].sort());
    for (const doc of listed) {
      const { source, title, chunks } = ingested.get(doc.documentId);
      expect(doc).toEqual({
        documentId: doc.documentId,
        source,
        title,
        chunks,
        indexedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      });
    }
  });

  it('shows the latest version of a document sent again', async () => {
    const old = (await list('?limit=100')).documents.find((doc) => doc.source === 'gamma.md')!;

    const res = await ingest('gamma.md', 1);

    const after = await list('?limit=100');
    const updated = after.documents.find((doc) => doc.source === 'gamma.md')!;
    expect(after.documents).toHaveLength(SOURCES.length);
    expect(updated.chunks).toEqual(res.body.chunks);
    expect(updated.chunks).not.toEqual(old.chunks);
    expect(Date.parse(updated.indexedAt)).toBeGreaterThanOrEqual(Date.parse(old.indexedAt));
  });

  it.each(['limit=0', 'limit=101', 'limit=abc', 'after=not-an-id', 'after=ABCDEF'])(
    'answers 400 for %s',
    async (query) => {
      await request(app.getHttpServer()).get(`/documents?${query}`).expect(400);
    }
  );

  describe('delete', () => {
    it('removes every chunk of a document and leaves the others alone', async () => {
      const kept = await ingest('kept.md', 2);
      const gone = await ingest('gone.md', 3);

      await request(app.getHttpServer()).delete(`/documents/${gone.body.documentId}`).expect(204);

      const listed = (await list('?limit=100')).documents.map((doc) => doc.documentId);
      expect(listed).toContain(kept.body.documentId);
      expect(listed).not.toContain(gone.body.documentId);

      const search = await request(app.getHttpServer())
        .post('/search')
        .send({ query: 'text', mode: 'bm25', rerank: false, limit: 50 })
        .expect(200);
      const sources = search.body.results.map((result: { source: string }) => result.source);
      expect(sources).not.toContain('gone.md');
      expect(sources).toContain('kept.md');
    });

    it('answers 404 for a document that is not indexed, or not any more', async () => {
      const res = await ingest('twice.md', 1);

      await request(app.getHttpServer()).delete(`/documents/${res.body.documentId}`).expect(204);
      await request(app.getHttpServer()).delete(`/documents/${res.body.documentId}`).expect(404);
      await request(app.getHttpServer())
        .delete(`/documents/${'0'.repeat(32)}`)
        .expect(404);
    });

    it.each(['not-an-id', 'A'.repeat(32), '0'.repeat(31)])('answers 400 for %s', async (id) => {
      await request(app.getHttpServer()).delete(`/documents/${id}`).expect(400);
    });
  });
});
