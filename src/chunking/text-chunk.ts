export interface ChunkOptions {
  maxTokens: number;
  overlapTokens: number;
}

export interface TextChunk {
  content: string;
  headingPath: string[];
  tokenCount: number;
}
