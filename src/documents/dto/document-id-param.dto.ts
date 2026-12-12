import { Matches } from 'class-validator';
import { DOCUMENT_ID_PATTERN } from '../document-id';

export class DocumentIdParamDto {
  @Matches(DOCUMENT_ID_PATTERN)
  documentId: string;
}
