import { Body, Controller, Post } from '@nestjs/common';
import { DocumentIngestionService } from './document-ingestion.service';
import { IngestMarkdownDto } from './dto/ingest-markdown.dto';
import { IngestedDocumentDto } from './dto/ingested-document.dto';

@Controller('documents')
export class DocumentsController {
  constructor(private readonly ingestion: DocumentIngestionService) {}

  @Post('markdown')
  ingestMarkdown(@Body() dto: IngestMarkdownDto): Promise<IngestedDocumentDto> {
    return this.ingestion.ingestMarkdown(dto);
  }
}
