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
import { makePdf } from '../../test/make-pdf';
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

  it('ingests html through the same chunkers, using the page h1 as the title', async () => {
    const result = await service.ingestHtml({
      source: 'https://docs.example.test/deploy',
      content:
        '<html><head><title>Deploy | Docs</title></head><body><nav>Home</nav><main>' +
        '<h1>Deploy guide</h1><p>How to ship it.</p><h2>Docker</h2><p>Build the image.</p>' +
        '</main></body></html>',
    });

    expect(result).toMatchObject({ title: 'Deploy guide', chunks: { fixed: 1, heading: 2 } });
    expect(
      written().map(({ strategy, heading_path, content }) => [strategy, heading_path, content])
    ).toEqual([
      [
        'fixed',
        '',
        expect.stringMatching(/^# Deploy guide\s+How to ship it\.[\s\S]*Build the image\.$/),
      ],
      ['heading', 'Deploy guide', '# Deploy guide\n\nHow to ship it.'],
      ['heading', 'Deploy guide > Docker', '## Docker\n\nBuild the image.'],
    ]);
  });

  it('refuses an html page with no text', async () => {
    await expect(
      service.ingestHtml({ source: 'a.html', content: '<html><body><nav>Home</nav></body></html>' })
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('ingests a pdf with a section per page, titled from its metadata', async () => {
    const pdf = await makePdf([['How to ship it.'], ['Build the image.']], 'Deploy guide');

    const result = await service.ingestPdf(pdf, 'deploy.pdf', undefined);

    expect(result).toMatchObject({ title: 'Deploy guide', chunks: { fixed: 1, heading: 2 } });
    expect(
      written()
        .filter((chunk) => chunk.strategy === 'heading')
        .map(({ heading_path, content }) => [heading_path, content])
    ).toEqual([
      ['Page 1', '## Page 1\n\nHow to ship it.'],
      ['Page 2', '## Page 2\n\nBuild the image.'],
    ]);
  });

  it('answers 422 for a file that is not a readable pdf, or one without text', async () => {
    await expect(service.ingestPdf(Buffer.from('nope'), 'a.pdf', undefined)).rejects.toThrow(
      new UnprocessableEntityException('file is not a readable pdf')
    );
    await expect(service.ingestPdf(await makePdf([[]]), 'b.pdf', undefined)).rejects.toThrow(
      new UnprocessableEntityException('document has no text to index')
    );
    expect(replaceDocument).not.toHaveBeenCalled();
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
