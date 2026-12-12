import { ServiceUnavailableException } from '@nestjs/common';
import { errors } from '@elastic/elasticsearch';
import { ChunkRepository } from '../chunks/chunk.repository';
import { DocumentSummary } from '../chunks/document-summary';
import { DocumentCatalogService } from './document-catalog.service';

function summary(documentId: string): DocumentSummary {
  return {
    documentId,
    source: `${documentId}.md`,
    title: documentId,
    chunks: { fixed: 1, heading: 2 },
    indexedAt: '2026-12-12T00:00:00.000Z',
  };
}

describe('DocumentCatalogService', () => {
  let listDocuments: jest.Mock;
  let service: DocumentCatalogService;

  beforeEach(() => {
    listDocuments = jest.fn();
    service = new DocumentCatalogService({ listDocuments } as unknown as ChunkRepository);
  });

  it('asks for one extra document and returns a cursor when there is a next page', async () => {
    listDocuments.mockResolvedValue([summary('a'), summary('b'), summary('c')]);

    await expect(service.list({ limit: 2, after: 'x' })).resolves.toEqual({
      documents: [summary('a'), summary('b')],
      nextCursor: 'b',
    });
    expect(listDocuments).toHaveBeenCalledWith(3, 'x');
  });

  it('returns no cursor on the last page', async () => {
    listDocuments.mockResolvedValue([summary('a'), summary('b')]);

    await expect(service.list({ limit: 2 })).resolves.toEqual({
      documents: [summary('a'), summary('b')],
      nextCursor: null,
    });
  });

  it('answers 503 when elasticsearch fails', async () => {
    listDocuments.mockRejectedValue(new errors.ConnectionError('connect ECONNREFUSED'));

    await expect(service.list({ limit: 2 })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
