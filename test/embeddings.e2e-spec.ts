import { ConfigModule } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { validate } from '../src/config/env.validator';
import { EmbeddingFailedError } from '../src/embeddings/embedding-failed.error';
import { EmbeddingService } from '../src/embeddings/embedding.service';
import { EmbeddingsModule } from '../src/embeddings/embeddings.module';
import { fakeEmbedding, FakeOpenAi } from './fake-openai';

describe('Embeddings (e2e)', () => {
  const fake = new FakeOpenAi();
  let moduleRef: TestingModule;
  let embeddings: EmbeddingService;

  beforeAll(async () => {
    await fake.start();
    process.env.OPENAI_BASE_URL = fake.baseUrl;
    moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, validate }), EmbeddingsModule],
    }).compile();
    embeddings = moduleRef.get(EmbeddingService);
  });

  afterAll(async () => {
    await moduleRef.close();
    await fake.stop();
  });

  beforeEach(() => {
    fake.requests.length = 0;
  });

  it('sends the model, dims and float format over the wire and returns the vectors', async () => {
    const texts = ['rotate the api keys', 'build the docker image'];

    const vectors = await embeddings.embed(texts);

    expect(fake.requests).toEqual([
      {
        model: 'text-embedding-3-small',
        input: texts,
        dimensions: 1536,
        encoding_format: 'float',
      },
    ]);
    expect(vectors).toEqual(texts.map((text) => fakeEmbedding(text, 1536)));
  });

  it('retries rate limits and server errors through the sdk', async () => {
    fake.failNext(429, 500);

    await expect(embeddings.embed(['retry me'])).resolves.toHaveLength(1);
    expect(fake.requests).toHaveLength(1);
  });

  it('fails with EmbeddingFailedError once retries run out or on a client error', async () => {
    fake.failNext(401);
    await expect(embeddings.embed(['denied'])).rejects.toThrow(EmbeddingFailedError);

    fake.failNext(503, 503, 503, 503);
    await expect(embeddings.embed(['down'])).rejects.toThrow(
      'embedding request failed: 503 fake failure 503'
    );
    expect(fake.requests).toHaveLength(0);
  });
});
