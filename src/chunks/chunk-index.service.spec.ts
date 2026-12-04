import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, errors } from '@elastic/elasticsearch';
import { ChunkIndexService } from './chunk-index.service';

function responseError(statusCode: number, type: string) {
  return new errors.ResponseError({
    statusCode,
    body: { error: { type } },
    headers: {},
    warnings: null,
    meta: {} as never,
  });
}

function mappingWithDims(dims: number) {
  return {
    'chunks-v1': { mappings: { properties: { embedding: { type: 'dense_vector', dims } } } },
  };
}

describe('ChunkIndexService', () => {
  let indices: { existsAlias: jest.Mock; create: jest.Mock; getMapping: jest.Mock };
  let service: ChunkIndexService;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    indices = {
      existsAlias: jest.fn().mockResolvedValue(false),
      create: jest.fn().mockResolvedValue({}),
      getMapping: jest.fn().mockResolvedValue(mappingWithDims(1536)),
    };
    const config = {
      getOrThrow: (key: string) => ({ CHUNKS_INDEX: 'chunks', EMBEDDING_DIMENSIONS: 1536 })[key],
    } as unknown as ConfigService;
    service = new ChunkIndexService({ indices } as unknown as Client, config);
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('creates a versioned index behind the alias when the alias is missing', async () => {
    await service.ensureIndex();

    expect(indices.create).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'chunks-v1',
        aliases: { chunks: { is_write_index: true } },
        mappings: expect.objectContaining({ dynamic: 'strict' }),
      })
    );
    expect(indices.create.mock.calls[0][0].mappings.properties.embedding).toEqual({
      type: 'dense_vector',
      dims: 1536,
      index: true,
      similarity: 'cosine',
    });
  });

  it('leaves an existing alias alone', async () => {
    indices.existsAlias.mockResolvedValue(true);

    await service.ensureIndex();

    expect(indices.create).not.toHaveBeenCalled();
    expect(indices.getMapping).toHaveBeenCalledWith({ index: 'chunks' });
  });

  it('accepts losing the create race to another instance', async () => {
    indices.create.mockRejectedValue(responseError(400, 'resource_already_exists_exception'));

    await expect(service.ensureIndex()).resolves.toBeUndefined();
  });

  it('rejects an index whose embedding dims differ from the config', async () => {
    indices.existsAlias.mockResolvedValue(true);
    indices.getMapping.mockResolvedValue(mappingWithDims(768));

    await expect(service.ensureIndex()).rejects.toThrow(
      'index chunks-v1 has embedding dims 768, EMBEDDING_DIMENSIONS is 1536'
    );
  });

  it('retries on bootstrap while elasticsearch is down, warning only once', async () => {
    jest.useFakeTimers();
    indices.existsAlias
      .mockRejectedValueOnce(new errors.ConnectionError('connect ECONNREFUSED'))
      .mockRejectedValueOnce(new errors.ConnectionError('connect ECONNREFUSED'))
      .mockResolvedValue(false);

    service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(5000);
    await jest.advanceTimersByTimeAsync(5000);

    expect(indices.existsAlias).toHaveBeenCalledTimes(3);
    expect(indices.create).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('retries when the index disappears in the middle of setting it up', async () => {
    jest.useFakeTimers();
    indices.getMapping
      .mockRejectedValueOnce(responseError(404, 'index_not_found_exception'))
      .mockResolvedValue(mappingWithDims(1536));

    service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(5000);

    expect(indices.getMapping).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  });

  it('stops retrying on a mismatch or a client error', async () => {
    jest.useFakeTimers();
    indices.existsAlias.mockResolvedValue(true);
    indices.getMapping.mockResolvedValue(mappingWithDims(768));

    service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(20000);

    expect(indices.getMapping).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);

    indices.existsAlias.mockResolvedValue(false);
    indices.create.mockRejectedValue(responseError(400, 'invalid_alias_name_exception'));
    service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(20000);

    expect(indices.create).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it('stops retrying once the module is destroyed', async () => {
    jest.useFakeTimers();
    indices.existsAlias.mockRejectedValue(new errors.ConnectionError('connect ECONNREFUSED'));

    service.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(0);
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(20000);

    expect(indices.existsAlias).toHaveBeenCalledTimes(1);
  });
});
