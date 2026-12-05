import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from '@elastic/elasticsearch';
import { CHUNK_STRATEGIES, ChunkRecord } from './chunk-record';
import { ChunkWriteError } from './chunk-write.error';

@Injectable()
export class ChunkRepository {
  private readonly alias: string;

  constructor(
    private readonly client: Client,
    config: ConfigService
  ) {
    this.alias = config.getOrThrow<string>('CHUNKS_INDEX');
  }

  async replaceDocument(documentId: string, chunks: ChunkRecord[]): Promise<void> {
    if (chunks.length > 0) {
      const result = await this.client.bulk({
        index: this.alias,
        require_alias: true,
        refresh: 'wait_for',
        operations: chunks.flatMap((chunk) => [
          { index: { _id: `${documentId}-${chunk.strategy}-${chunk.position}` } },
          chunk,
        ]),
      });
      const failed = result.items.find((item) => item.index?.error)?.index?.error;
      if (failed) {
        throw new ChunkWriteError(`could not write chunk: ${failed.type}: ${failed.reason}`);
      }
    }

    await this.client.deleteByQuery({
      index: this.alias,
      refresh: true,
      conflicts: 'proceed',
      query: {
        bool: {
          filter: [{ term: { document_id: documentId } }],
          should: CHUNK_STRATEGIES.map((strategy) => ({
            bool: {
              filter: [
                { term: { strategy } },
                {
                  range: {
                    position: {
                      gte: chunks.filter((chunk) => chunk.strategy === strategy).length,
                    },
                  },
                },
              ],
            },
          })),
          minimum_should_match: 1,
        },
      },
    });
  }
}
