import { Type } from 'class-transformer';
import { IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import { DOCUMENT_ID_PATTERN } from '../document-id';

export class ListDocumentsQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @IsOptional()
  @Matches(DOCUMENT_ID_PATTERN)
  after?: string;
}
