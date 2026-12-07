import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { ChunkIndexService } from '../src/chunks/chunk-index.service';
import { ChunkRecord, ChunkStrategy } from '../src/chunks/chunk-record';
import { ChunkRepository } from '../src/chunks/chunk.repository';
import { setupApp } from '../src/setup-app';
import { dropChunkIndexes } from './drop-chunk-index';
import { fakeEmbedding } from './fake-openai';

const DIMENSIONS = 1536;

function record(
  documentId: string,
  strategy: ChunkStrategy,
  position: number,
  headingPath: string,
  content: string
): ChunkRecord {
  return {
    document_id: documentId,
    source: `${documentId}.md`,
    title: documentId,
    strategy,
    position,
    heading_path: headingPath,
    content,
    token_count: 10,
    embedding: fakeEmbedding(content, DIMENSIONS),
    created_at: new Date().toISOString(),
  };
}

describe('Chunk search (e2e)', () => {
  const alias = process.env.CHUNKS_INDEX!;
  let app: NestExpressApplication;
  let chunks: ChunkRepository;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    setupApp(app);
    await app.init();
    await app.get(ChunkIndexService).ensureIndex();
    chunks = app.get(ChunkRepository);

    await chunks.replaceDocument('deploy', [
      record(
        'deploy',
        'fixed',
        0,
        '',
        'Build the image with docker build and push it to the registry. Rotate the api keys every month.'
      ),
      record(
        'deploy',
        'heading',
        0,
        'Deploy > Docker',
        'Build the image with docker build and push it to the registry.'
      ),
      record('deploy', 'heading', 1, 'Deploy > Secrets', 'Rotate the api keys every month.'),
    ]);
    await chunks.replaceDocument('billing', [
      record(
        'billing',
        'heading',
        0,
        'Billing > Invoices',
        'Invoices are emailed on the first day of the month.'
      ),
    ]);
  });

  afterAll(async () => {
    await app.close();
    await dropChunkIndexes(alias);
  });

  describe('searchText', () => {
    it('matches stemmed words and returns the chunk without its embedding', async () => {
      const hits = await chunks.searchText('rotating keys', 'heading', 10);

      expect(hits[0].id).toBe('deploy-heading-1');
      expect(hits[0].chunk.heading_path).toBe('Deploy > Secrets');
      expect(hits[0].score).toBeGreaterThan(0);
      expect(hits[0].chunk).not.toHaveProperty('embedding');
    });

    it('only returns chunks of the asked strategy', async () => {
      const heading = await chunks.searchText('registry', 'heading', 10);
      const fixed = await chunks.searchText('registry', 'fixed', 10);

      expect(heading.map((hit) => hit.id)).toEqual(['deploy-heading-0']);
      expect(fixed.map((hit) => hit.id)).toEqual(['deploy-fixed-0']);
    });

    it('caps the hits at size, best first', async () => {
      const all = await chunks.searchText('month', 'heading', 10);
      const top = await chunks.searchText('month', 'heading', 1);

      expect(all.map((hit) => hit.id).sort()).toEqual(['billing-heading-0', 'deploy-heading-1']);
      expect(all[0].score).toBeGreaterThanOrEqual(all[1].score);
      expect(top.map((hit) => hit.id)).toEqual([all[0].id]);
    });

    it('returns nothing when no chunk has the words', async () => {
      expect(await chunks.searchText('kubernetes', 'heading', 10)).toEqual([]);
    });
  });

  describe('searchVector', () => {
    it('returns the nearest chunks of the asked strategy, nearest first', async () => {
      const hits = await chunks.searchVector(
        fakeEmbedding('rotate the api keys', DIMENSIONS),
        'heading',
        2
      );

      expect(hits).toHaveLength(2);
      expect(hits[0].id).toBe('deploy-heading-1');
      expect(hits[0].score).toBeGreaterThan(hits[1].score);
      expect(hits.every((hit) => hit.chunk.strategy === 'heading')).toBe(true);
      expect(hits[0].chunk).not.toHaveProperty('embedding');
    });

    it('filters before picking the k nearest', async () => {
      const hits = await chunks.searchVector(
        fakeEmbedding('rotate the api keys', DIMENSIONS),
        'fixed',
        3
      );

      expect(hits.map((hit) => hit.id)).toEqual(['deploy-fixed-0']);
    });
  });
});
