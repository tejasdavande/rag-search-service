import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, errors, estypes } from '@elastic/elasticsearch';
import { ChunkIndexMismatchError } from './chunk-index-mismatch.error';
import { chunkIndexName, chunkMappings } from './chunk-index.mapping';

const RETRY_DELAY_MS = 5000;
const PRIMARY_SHARDS = 1;
const SHARD_WAIT_TIMEOUT = '5s';

@Injectable()
export class ChunkIndexService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ChunkIndexService.name);
  private readonly alias: string;
  private readonly dimensions: number;
  private retryTimer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly client: Client,
    config: ConfigService
  ) {
    this.alias = config.getOrThrow<string>('CHUNKS_INDEX');
    this.dimensions = config.getOrThrow<number>('EMBEDDING_DIMENSIONS');
  }

  onApplicationBootstrap() {
    void this.setUp(false);
  }

  onModuleDestroy() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
  }

  async ensureIndex(): Promise<void> {
    if (!(await this.client.indices.existsAlias({ name: this.alias }))) {
      await this.createIndex();
    }

    await this.waitForShards();
    await this.checkDimensions();
  }

  private async setUp(failedBefore: boolean) {
    try {
      await this.ensureIndex();
      if (failedBefore) {
        this.logger.log(`chunk index ${this.alias} is ready`);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (isPermanent(error)) {
        this.logger.error(`could not set up chunk index ${this.alias}: ${reason}`);
        return;
      }
      if (!failedBefore) {
        this.logger.warn(`could not set up chunk index ${this.alias}, retrying: ${reason}`);
      }
      if (!this.stopped) {
        this.retryTimer = setTimeout(() => void this.setUp(true), RETRY_DELAY_MS);
      }
    }
  }

  private async createIndex() {
    const index = chunkIndexName(this.alias);
    try {
      await this.client.indices.create({
        index,
        aliases: { [this.alias]: { is_write_index: true } },
        settings: { number_of_shards: PRIMARY_SHARDS },
        mappings: chunkMappings(this.dimensions),
      });
      this.logger.log(`created chunk index ${index} behind alias ${this.alias}`);
    } catch (error) {
      if (!isAlreadyExists(error)) {
        throw error;
      }
    }
  }

  // An instance that lost the create race gets here before the winner's primary has started, and a
  // search then fails with no_shard_available. Health reports a new index as yellow even with no
  // primary active, so wait for the primaries instead of the status.
  private async waitForShards() {
    const health = await this.client.cluster.health({
      index: this.alias,
      wait_for_active_shards: PRIMARY_SHARDS,
      timeout: SHARD_WAIT_TIMEOUT,
    });
    if (health.timed_out) {
      throw new Error(`chunk index ${this.alias} is not ready yet (status ${health.status})`);
    }
  }

  private async checkDimensions() {
    const indices = await this.client.indices.getMapping({ index: this.alias });

    for (const [index, { mappings }] of Object.entries(indices)) {
      const embedding = mappings.properties?.embedding as
        estypes.MappingDenseVectorProperty | undefined;
      if (embedding?.dims !== this.dimensions) {
        throw new ChunkIndexMismatchError(
          `index ${index} has embedding dims ${embedding?.dims}, EMBEDDING_DIMENSIONS is ${this.dimensions}`
        );
      }
    }
  }
}

function isAlreadyExists(error: unknown): boolean {
  return (
    error instanceof errors.ResponseError &&
    error.body?.error?.type === 'resource_already_exists_exception'
  );
}

function isPermanent(error: unknown): boolean {
  if (error instanceof ChunkIndexMismatchError) {
    return true;
  }
  if (!(error instanceof errors.ResponseError) || error.statusCode === undefined) {
    return false;
  }

  const status = error.statusCode;
  return status >= 400 && status < 500 && ![404, 408, 429].includes(status);
}
