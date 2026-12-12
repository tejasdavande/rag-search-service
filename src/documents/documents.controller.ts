import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  ParseFilePipe,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DocumentCatalogService } from './document-catalog.service';
import { DocumentIngestionService } from './document-ingestion.service';
import { DocumentIdParamDto } from './dto/document-id-param.dto';
import { DocumentPageDto } from './dto/document-page.dto';
import { IngestDocumentDto } from './dto/ingest-document.dto';
import { IngestPdfDto } from './dto/ingest-pdf.dto';
import { IngestedDocumentDto } from './dto/ingested-document.dto';
import { ListDocumentsQueryDto } from './dto/list-documents-query.dto';

export const MAX_PDF_BYTES = 20 * 1024 * 1024;

@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly ingestion: DocumentIngestionService,
    private readonly catalog: DocumentCatalogService
  ) {}

  @Get()
  list(@Query() query: ListDocumentsQueryDto): Promise<DocumentPageDto> {
    return this.catalog.list(query);
  }

  @Delete(':documentId')
  @HttpCode(204)
  remove(@Param() params: DocumentIdParamDto): Promise<void> {
    return this.catalog.remove(params.documentId);
  }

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
