import { estypes } from '@elastic/elasticsearch';

export const CHUNK_MAPPING_VERSION = 1;

export function chunkIndexName(alias: string): string {
  return `${alias}-v${CHUNK_MAPPING_VERSION}`;
}

export function chunkMappings(embeddingDimensions: number): estypes.MappingTypeMapping {
  return {
    dynamic: 'strict',
    _meta: { mapping_version: CHUNK_MAPPING_VERSION },
    properties: {
      document_id: { type: 'keyword' },
      source: { type: 'keyword' },
      title: {
        type: 'text',
        analyzer: 'english',
        fields: { keyword: { type: 'keyword', ignore_above: 256 } },
      },
      strategy: { type: 'keyword' },
      position: { type: 'integer' },
      heading_path: { type: 'text', analyzer: 'english' },
      content: { type: 'text', analyzer: 'english' },
      token_count: { type: 'integer' },
      embedding: {
        type: 'dense_vector',
        dims: embeddingDimensions,
        index: true,
        similarity: 'cosine',
      },
      created_at: { type: 'date' },
    },
  };
}
