import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class IngestPdfDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  source?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(256)
  title?: string;
}
