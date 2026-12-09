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
import { SEARCH_MODES, SearchMode } from '../../search/search-mode';

export class AskQuestionDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(1000)
  question: string;

  @IsIn(CHUNK_STRATEGIES)
  strategy: ChunkStrategy = 'heading';

  @IsIn(SEARCH_MODES)
  mode: SearchMode = 'hybrid';

  @IsInt()
  @Min(1)
  @Max(20)
  limit: number = 5;

  @IsBoolean()
  rerank: boolean = true;
}
