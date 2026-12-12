import { DocumentSummary } from '../../chunks/document-summary';

export class DocumentPageDto {
  documents: DocumentSummary[];
  nextCursor: string | null;
}
