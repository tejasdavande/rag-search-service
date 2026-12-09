import { plainToInstance } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
  validateSync,
} from 'class-validator';

class EnvironmentVariables {
  @IsNumber()
  PORT: number;

  @IsString()
  @Matches(/^https?:\/\/[^\s/]+\/?$/)
  ELASTICSEARCH_URL: string;

  @IsOptional()
  @IsNotEmpty()
  @IsString()
  ELASTICSEARCH_API_KEY?: string;

  @IsString()
  @Matches(/^[a-z0-9][a-z0-9_-]{0,99}$/)
  CHUNKS_INDEX: string = 'chunks';

  @IsInt()
  @Min(1)
  @Max(4096)
  EMBEDDING_DIMENSIONS: number = 1536;

  @IsString()
  @IsNotEmpty()
  OPENAI_API_KEY: string;

  @IsOptional()
  @IsString()
  @Matches(/^https?:\/\/[^\s/]+(\/[^\s]*)?$/)
  OPENAI_BASE_URL?: string;

  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{1,100}$/)
  EMBEDDING_MODEL: string = 'text-embedding-3-small';

  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{1,100}$/)
  CHAT_MODEL: string = 'gpt-4.1-mini';

  @IsOptional()
  @IsString()
  @Matches(/^https?:\/\/[^\s/]+(\/[^\s]*)?$/)
  RERANK_URL?: string;

  @IsOptional()
  @IsNotEmpty()
  @IsString()
  RERANK_API_KEY?: string;

  @IsString()
  @Matches(/^[A-Za-z0-9._:/-]{1,100}$/)
  RERANK_MODEL: string = 'rerank-v3.5';
}

export function validate(config: Record<string, unknown>): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
  });
  const errors = validateSync(validated, { skipMissingProperties: false });

  if (errors.length > 0) {
    throw new Error(errors.toString());
  }

  return validated;
}
