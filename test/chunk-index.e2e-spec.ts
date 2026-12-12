import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Client, errors } from '@elastic/elasticsearch';
import { AppModule } from '../src/app.module';
import { chunkIndexName } from '../src/chunks/chunk-index.mapping';
import { ChunkIndexService } from '../src/chunks/chunk-index.service';
import { setupApp } from '../src/setup-app';
import { dropChunkIndexes } from './drop-chunk-index';

const DIMENSIONS = 1536;

function unitVector(hot: number): number[] {
  return Array.from({ length: DIMENSIONS }, (_, i) => (i === hot ? 1 : 0));
}

function chunk(id: string, embedding: number[]) {
  return {
    document_id: id,
    source: `${id}.md`,
    title: 'Deploying the service',
    strategy: 'heading',
    position: 0,
    heading_path: 'Deploy > Docker',
    content: 'Build the image and start it with docker compose.',
    token_count: 10,
    embedding,
    created_at: new Date().toISOString(),
  };
}

function serviceFor(client: Client, alias: string, dimensions: number) {
  const config = {
    getOrThrow: (key: string) => ({ CHUNKS_INDEX: alias, EMBEDDING_DIMENSIONS: dimensions })[key],
  } as unknown as ConfigService;

  return new ChunkIndexService(client, config);
}

describe('Chunk index (e2e)', () => {
  let app: NestExpressApplication;
  let client: Client;
  const alias = process.env.CHUNKS_INDEX!;
  const raceAlias = `${alias}-race`;
  const readyAlias = `${alias}-ready`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    setupApp(app);
    await app.init();
    client = app.get(Client);
    await app.get(ChunkIndexService).ensureIndex();
  });

  afterAll(async () => {
    await app.close();
    await dropChunkIndexes(alias, raceAlias, readyAlias);
  });

  it('puts a versioned index behind the alias as its write index', async () => {
    const aliases = await client.indices.getAlias({ name: alias });

    expect(aliases).toEqual({
      [chunkIndexName(alias)]: { aliases: { [alias]: { is_write_index: true } } },
    });
  });

  it('maps the embedding as an indexed dense vector with the configured dims', async () => {
    const mapping = await client.indices.getMapping({ index: alias });

    expect(mapping[chunkIndexName(alias)].mappings.properties?.embedding).toMatchObject({
      type: 'dense_vector',
      dims: DIMENSIONS,
      index: true,
      similarity: 'cosine',
    });
  });

  it('rejects fields that are not in the mapping', async () => {
    const write = client.index({
      index: alias,
      require_alias: true,
      document: { ...chunk('strict', unitVector(0)), author: 'someone' },
    });

    await expect(write).rejects.toMatchObject({
      body: { error: { type: 'strict_dynamic_mapping_exception' } },
    });
  });

  it('finds the nearest chunk with knn and the matching one with bm25', async () => {
    await client.index({
      index: alias,
      require_alias: true,
      document: chunk('near', unitVector(1)),
    });
    await client.index({
      index: alias,
      require_alias: true,
      document: { ...chunk('far', unitVector(2)), content: 'Rotate the api keys every month.' },
      refresh: 'wait_for',
    });

    const knn = await client.search<{ document_id: string }>({
      index: alias,
      knn: { field: 'embedding', query_vector: unitVector(1), k: 1, num_candidates: 10 },
    });
    expect(knn.hits.hits.map((hit) => hit._source?.document_id)).toEqual(['near']);

    const bm25 = await client.search<{ document_id: string }>({
      index: alias,
      query: { match: { content: 'rotating keys' } },
    });
    expect(bm25.hits.hits.map((hit) => hit._source?.document_id)).toEqual(['far']);
  });

  it('creates one index when several instances set it up at once', async () => {
    const services = Array.from({ length: 5 }, () => serviceFor(client, raceAlias, DIMENSIONS));

    await Promise.all(services.map((service) => service.ensureIndex()));

    const aliases = await client.indices.getAlias({ name: raceAlias });
    expect(Object.keys(aliases)).toEqual([chunkIndexName(raceAlias)]);
  });

  it('can be searched as soon as setup returns, also for the instances that lost the race', async () => {
    const services = Array.from({ length: 5 }, () => serviceFor(client, readyAlias, DIMENSIONS));

    await Promise.all(
      services.map(async (service) => {
        await service.ensureIndex();
        await client.search({ index: readyAlias, query: { match_all: {} } });
      })
    );
  });

  it('refuses an existing index built for different embedding dims', async () => {
    await expect(serviceFor(client, alias, 768).ensureIndex()).rejects.toThrow(
      `index ${chunkIndexName(alias)} has embedding dims ${DIMENSIONS}, EMBEDDING_DIMENSIONS is 768`
    );
  });

  it('refuses writes to the bare index name when the alias is required', async () => {
    const write = client.index({
      index: `${alias}-typo`,
      require_alias: true,
      document: chunk('typo', unitVector(0)),
    });

    await expect(write).rejects.toBeInstanceOf(errors.ResponseError);
    expect(await client.indices.exists({ index: `${alias}-typo` })).toBe(false);
  });
});
