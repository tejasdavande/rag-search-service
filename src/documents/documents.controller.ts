import { Body, Controller, Post } from '@nestjs/common';
import { DocumentIngestionService } from './document-ingestion.service';
import { IngestDocumentDto } from './dto/ingest-document.dto';
import { IngestedDocumentDto } from './dto/ingested-document.dto';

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
}
