import {
  BadGatewayException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { errors } from '@elastic/elasticsearch';
import { ChunkRecord } from '../chunks/chunk-record';
import { ChunkWriteError } from '../chunks/chunk-write.error';
import { ChunkRepository } from '../chunks/chunk.repository';
import { EmbeddingFailedError } from '../embeddings/embedding-failed.error';
import { EmbeddingService } from '../embeddings/embedding.service';
import { DocumentIngestionService, documentIdFor } from './document-ingestion.service';

const MARKDOWN = [
  '---',
  'draft: true',
  '---',
  '# Deploy guide',
  '',
  'How to ship it.',
  '',
  '## Docker',
  '',
  'Build the image.',
].join('\n');

describe('DocumentIngestionService', () => {
  let embed: jest.Mock;
  let replaceDocument: jest.Mock;
  let service: DocumentIngestionService;

  const written = (): ChunkRecord[] => replaceDocument.mock.calls[0][1];

  beforeEach(() => {
    embed = jest.fn((texts: string[]) => Promise.resolve(texts.map((_, i) => [i])));
    replaceDocument = jest.fn().mockResolvedValue(undefined);
    service = new DocumentIngestionService(
      { embed } as unknown as EmbeddingService,
      { replaceDocument } as unknown as ChunkRepository
    );
  });

  it('writes chunks from both strategies under one id derived from the source', async () => {
    const result = await service.ingestMarkdown({ source: 'docs/deploy.md', content: MARKDOWN });

    expect(result).toEqual({
      documentId: documentIdFor('docs/deploy.md'),
      source: 'docs/deploy.md',
      title: 'Deploy guide',
      chunks: { fixed: 1, heading: 2 },
    });
    expect(replaceDocument).toHaveBeenCalledWith(result.documentId, expect.any(Array));
    expect(
      written().map(({ strategy, position, heading_path }) => [strategy, position, heading_path])
    ).toEqual([
      ['fixed', 0, ''],
      ['heading', 0, 'Deploy guide'],
      ['heading', 1, 'Deploy guide > Docker'],
    ]);
  });

  it('keeps the frontmatter out of the chunks', async () => {
    await service.ingestMarkdown({ source: 'a.md', content: MARKDOWN });

    expect(written().some((chunk) => chunk.content.includes('draft'))).toBe(false);
  });

  it('embeds each chunk with its title and heading path and stores the vector with it', async () => {
    await service.ingestMarkdown({ source: 'a.md', content: MARKDOWN });

    const texts: string[] = embed.mock.calls[0][0];
    expect(texts[2]).toBe('Deploy guide\n\nDeploy guide > Docker\n\n## Docker\n\nBuild the image.');
    expect(written().map((chunk) => chunk.embedding)).toEqual([[0], [1], [2]]);
  });

  it('prefers the given title, then the h1, then the source', async () => {
    const titled = await service.ingestMarkdown({
      source: 'a.md',
      title: 'Mine',
      content: MARKDOWN,
    });
    const untitled = await service.ingestMarkdown({ source: 'b.md', content: 'Just text.' });

    expect(titled.title).toBe('Mine');
    expect(untitled.title).toBe('b.md');
  });

  it('refuses a document with no text and writes nothing', async () => {
    await expect(
      service.ingestMarkdown({ source: 'a.md', content: '---\na: 1\n---\n  \n' })
    ).rejects.toThrow(UnprocessableEntityException);
    expect(embed).not.toHaveBeenCalled();
    expect(replaceDocument).not.toHaveBeenCalled();
  });

  it('answers 502 and writes nothing when embedding fails', async () => {
    embed.mockRejectedValue(new EmbeddingFailedError('embedding request failed: 500'));

    await expect(service.ingestMarkdown({ source: 'a.md', content: MARKDOWN })).rejects.toThrow(
      BadGatewayException
    );
    expect(replaceDocument).not.toHaveBeenCalled();
  });

  it('answers 503 when elasticsearch fails or rejects a chunk', async () => {
    replaceDocument.mockRejectedValueOnce(new errors.ConnectionError('connect ECONNREFUSED'));
    await expect(service.ingestMarkdown({ source: 'a.md', content: MARKDOWN })).rejects.toThrow(
      ServiceUnavailableException
    );

    replaceDocument.mockRejectedValueOnce(new ChunkWriteError('could not write chunk'));
    await expect(service.ingestMarkdown({ source: 'a.md', content: MARKDOWN })).rejects.toThrow(
      ServiceUnavailableException
    );
  });
});
