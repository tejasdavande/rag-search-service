import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, estypes } from '@elastic/elasticsearch';
import { ChunkHit, StoredChunk } from './chunk-hit';
import { CHUNK_STRATEGIES, ChunkRecord, ChunkStrategy } from './chunk-record';
import { ChunkWriteError } from './chunk-write.error';
import { DocumentSummary } from './document-summary';

export const TEXT_SEARCH_FIELDS = ['title^2', 'heading_path^2', 'content'];
export const MIN_NUM_CANDIDATES = 100;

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

  async deleteDocument(documentId: string): Promise<number> {
    const result = await this.client.deleteByQuery({
      index: this.alias,
      refresh: true,
      conflicts: 'proceed',
      query: { term: { document_id: documentId } },
    });

    return result.deleted ?? 0;
  }

  async listDocuments(size: number, after?: string): Promise<DocumentSummary[]> {
    const result = await this.client.search<StoredChunk, { documents: DocumentsAggregate }>({
      index: this.alias,
      size: 0,
      aggs: {
        documents: {
          composite: {
            size,
            sources: [{ document_id: { terms: { field: 'document_id' } } }],
            ...(after ? { after: { document_id: after } } : {}),
          },
          aggs: {
            latest: {
              top_hits: {
                size: 1,
                sort: [{ created_at: 'desc' }],
                _source: ['source', 'title', 'created_at'],
              },
            },
            strategies: { terms: { field: 'strategy', size: CHUNK_STRATEGIES.length } },
          },
        },
      },
    });

    return (result.aggregations?.documents.buckets ?? []).map((bucket) => {
      const latest = bucket.latest.hits.hits[0]._source!;
      const chunks = { fixed: 0, heading: 0 };
      for (const { key, doc_count } of bucket.strategies.buckets) {
        chunks[key] = doc_count;
      }
      return {
        documentId: bucket.key.document_id,
        source: latest.source,
        title: latest.title,
        chunks,
        indexedAt: latest.created_at,
      };
    });
  }

  async searchText(text: string, strategy: ChunkStrategy, size: number): Promise<ChunkHit[]> {
    const result = await this.client.search<StoredChunk>({
      index: this.alias,
      size,
      _source: { excludes: ['embedding'] },
      query: {
        bool: {
          must: { multi_match: { query: text, fields: TEXT_SEARCH_FIELDS } },
          filter: [{ term: { strategy } }],
        },
      },
    });

    return toHits(result.hits.hits);
  }

  async searchVector(vector: number[], strategy: ChunkStrategy, k: number): Promise<ChunkHit[]> {
    const result = await this.client.search<StoredChunk>({
      index: this.alias,
      size: k,
      _source: { excludes: ['embedding'] },
      knn: {
        field: 'embedding',
        query_vector: vector,
        k,
        num_candidates: Math.max(MIN_NUM_CANDIDATES, k * 2),
        filter: { term: { strategy } },
      },
    });

    return toHits(result.hits.hits);
  }
}

interface DocumentsAggregate {
  buckets: {
    key: { document_id: string };
    latest: {
      hits: { hits: { _source?: Pick<StoredChunk, 'source' | 'title' | 'created_at'> }[] };
    };
    strategies: { buckets: { key: ChunkStrategy; doc_count: number }[] };
  }[];
}

function toHits(hits: estypes.SearchHit<StoredChunk>[]): ChunkHit[] {
  return hits.map((hit) => ({ id: hit._id!, score: hit._score!, chunk: hit._source! }));
}
