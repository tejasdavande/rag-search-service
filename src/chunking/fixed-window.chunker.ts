import { assertChunkOptions, packUnits, wordUnits } from './pack-units';
import { ChunkOptions, TextChunk } from './text-chunk';
import { countTokens } from './token-counter';

export function chunkFixedWindow(text: string, options: ChunkOptions): TextChunk[] {
  assertChunkOptions(options);

  return packUnits(wordUnits(text, options.maxTokens), options).map((content) => ({
    content,
    headingPath: [],
    tokenCount: countTokens(content),
  }));
}
