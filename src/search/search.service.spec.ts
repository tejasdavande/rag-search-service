import { BadGatewayException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { errors } from '@elastic/elasticsearch';
import { ChunkHit } from '../chunks/chunk-hit';
import { ChunkRepository } from '../chunks/chunk.repository';
import { EmbeddingFailedError } from '../embeddings/embedding-failed.error';
import { EmbeddingService } from '../embeddings/embedding.service';
import { SearchChunksDto } from './dto/search-chunks.dto';
import { HYBRID_CANDIDATES, SearchService } from './search.service';

function hit(id: string, score = 1): ChunkHit {
  return {
    id,
    score,
    chunk: {
      document_id: 'doc',
      source: 'doc.md',
      title: 'Doc',
      strategy: 'heading',
      position: 0,
      heading_path: `Doc > ${id}`,
      content: `content of ${id}`,
      token_count: 3,
      created_at: '2026-12-07T00:00:00.000Z',
    },
  };
}

function dto(overrides: Partial<SearchChunksDto> = {}): SearchChunksDto {
  return Object.assign(new SearchChunksDto(), { query: 'rotate keys', ...overrides });
}

describe('SearchService', () => {
  let chunks: { searchText: jest.Mock; searchVector: jest.Mock };
  let embeddings: { embed: jest.Mock };
  let service: SearchService;

  beforeEach(() => {
    chunks = { searchText: jest.fn().mockResolvedValue([]), searchVector: jest.fn() };
    chunks.searchVector.mockResolvedValue([]);
    embeddings = { embed: jest.fn().mockResolvedValue([[0.1, 0.2]]) };
    service = new SearchService(
      chunks as unknown as ChunkRepository,
      embeddings as unknown as EmbeddingService
    );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('defaults to hybrid search over heading chunks, 10 results', () => {
    expect(dto()).toMatchObject({ mode: 'hybrid', strategy: 'heading', limit: 10 });
  });

  it('fuses the text and vector rankings and trims to the limit', async () => {
    chunks.searchText.mockResolvedValue([hit('a', 9), hit('b', 8), hit('c', 7)]);
    chunks.searchVector.mockResolvedValue([hit('c', 0.9), hit('d', 0.8)]);

    const response = await service.search(dto({ limit: 2 }));

    expect(chunks.searchText).toHaveBeenCalledWith('rotate keys', 'heading', HYBRID_CANDIDATES);
    expect(embeddings.embed).toHaveBeenCalledWith(['rotate keys']);
    expect(chunks.searchVector).toHaveBeenCalledWith([0.1, 0.2], 'heading', HYBRID_CANDIDATES);
    expect(response.results.map((result) => result.chunkId)).toEqual(['c', 'a']);
    expect(response.results[0].score).toBeCloseTo(1 / 63 + 1 / 61);
  });

  it('maps hits to results and echoes the request', async () => {
    chunks.searchText.mockResolvedValue([hit('a', 4.2)]);

    const response = await service.search(dto({ mode: 'bm25', strategy: 'fixed', limit: 5 }));

    expect(response).toEqual({
      query: 'rotate keys',
      strategy: 'fixed',
      mode: 'bm25',
      results: [
        {
          chunkId: 'a',
          documentId: 'doc',
          source: 'doc.md',
          title: 'Doc',
          headingPath: 'Doc > a',
          position: 0,
          content: 'content of a',
          score: 4.2,
        },
      ],
    });
  });

  it('runs only the text query in bm25 mode, without embedding', async () => {
    await service.search(dto({ mode: 'bm25', limit: 3 }));

    expect(chunks.searchText).toHaveBeenCalledWith('rotate keys', 'heading', 3);
    expect(embeddings.embed).not.toHaveBeenCalled();
    expect(chunks.searchVector).not.toHaveBeenCalled();
  });

  it('runs only the vector query in knn mode, keeping its scores', async () => {
    chunks.searchVector.mockResolvedValue([hit('a', 0.93)]);

    const response = await service.search(dto({ mode: 'knn', limit: 3 }));

    expect(chunks.searchVector).toHaveBeenCalledWith([0.1, 0.2], 'heading', 3);
    expect(chunks.searchText).not.toHaveBeenCalled();
    expect(response.results[0].score).toBe(0.93);
  });

  it('answers 502 when the query cannot be embedded', async () => {
    embeddings.embed.mockRejectedValue(new EmbeddingFailedError('provider down'));

    await expect(service.search(dto())).rejects.toBeInstanceOf(BadGatewayException);
    expect(chunks.searchVector).not.toHaveBeenCalled();
  });

  it('answers 503 when elasticsearch fails', async () => {
    chunks.searchText.mockRejectedValue(new errors.ConnectionError('connect ECONNREFUSED'));

    await expect(service.search(dto({ mode: 'bm25' }))).rejects.toBeInstanceOf(
      ServiceUnavailableException
    );
  });

  it('lets other errors through', async () => {
    chunks.searchText.mockRejectedValue(new TypeError('boom'));

    await expect(service.search(dto({ mode: 'bm25' }))).rejects.toBeInstanceOf(TypeError);
  });
});
