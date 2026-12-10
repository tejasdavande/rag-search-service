import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class IngestDocumentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  source: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  title?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1_000_000)
  content: string;
}
