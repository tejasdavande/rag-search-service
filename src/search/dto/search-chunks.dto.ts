import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { CHUNK_STRATEGIES, ChunkStrategy } from '../../chunks/chunk-record';
import { SEARCH_MODES, SearchMode } from '../search-mode';

export class SearchChunksDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(1000)
  query: string;

  @IsIn(CHUNK_STRATEGIES)
  strategy: ChunkStrategy = 'heading';

  @IsIn(SEARCH_MODES)
  mode: SearchMode = 'hybrid';

  @IsInt()
  @Min(1)
  @Max(50)
  limit: number = 10;

  @IsBoolean()
  rerank: boolean = true;
}
