import { Client } from '@elastic/elasticsearch';
import { chunkIndexName } from '../src/chunks/chunk-index.mapping';

export async function dropChunkIndexes(...aliases: string[]) {
  const client = new Client({ node: process.env.ELASTICSEARCH_URL });
  try {
    await client.indices.delete({ index: aliases.map(chunkIndexName) }, { ignore: [404] });
  } finally {
    await client.close();
  }
}
