import {
  Body,
  Controller,
  ParseFilePipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DocumentIngestionService } from './document-ingestion.service';
import { IngestDocumentDto } from './dto/ingest-document.dto';
import { IngestPdfDto } from './dto/ingest-pdf.dto';
import { IngestedDocumentDto } from './dto/ingested-document.dto';

export const MAX_PDF_BYTES = 20 * 1024 * 1024;

@Controller('documents')
export class DocumentsController {
  constructor(private readonly ingestion: DocumentIngestionService) {}

  @Post('markdown')
  ingestMarkdown(@Body() dto: IngestDocumentDto): Promise<IngestedDocumentDto> {
    return this.ingestion.ingestMarkdown(dto);
  }

  @Post('html')
  ingestHtml(@Body() dto: IngestDocumentDto): Promise<IngestedDocumentDto> {
    return this.ingestion.ingestHtml(dto);
  }

  @Post('pdf')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_PDF_BYTES, files: 1 } }))
  ingestPdf(
    @UploadedFile(new ParseFilePipe()) file: Express.Multer.File,
    @Body() dto: IngestPdfDto
  ): Promise<IngestedDocumentDto> {
    return this.ingestion.ingestPdf(file.buffer, dto.source ?? file.originalname, dto.title);
  }
}
