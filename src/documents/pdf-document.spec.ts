import { makePdf } from '../../test/make-pdf';
import { parseMarkdownDocument } from './markdown-document';
import { parsePdfDocument } from './pdf-document';
import { UnreadablePdfError } from './unreadable-pdf.error';

describe('parsePdfDocument', () => {
  it('turns each page with text into a "Page n" section', async () => {
    const pdf = await makePdf([
      ['Deploy guide', 'How the service gets shipped.'],
      [],
      ['Secrets', 'Rotate the api_keys every month.'],
    ]);

    const doc = await parsePdfDocument(pdf);

    expect(doc.body).toBe(
      [
        '## Page 1',
        '',
        'Deploy guide',
        'How the service gets shipped.',
        '',
        '## Page 3',
        '',
        'Secrets',
        'Rotate the api_keys every month.',
      ].join('\n')
    );
  });

  it('takes the title from the pdf metadata', async () => {
    expect((await parsePdfDocument(await makePdf([['x']], '  Deploy\n guide '))).title).toBe(
      'Deploy guide'
    );
    expect((await parsePdfDocument(await makePdf([['x']]))).title).toBeUndefined();
    expect((await parsePdfDocument(await makePdf([['x']], ' '))).title).toBeUndefined();
  });

  it('escapes page text that would read as a markdown heading or list', async () => {
    const doc = await parsePdfDocument(await makePdf([['# of keys: 3', '- not a list']]));

    expect(doc.body).toBe('## Page 1\n\n\\# of keys: 3\n\\- not a list');
    expect(parseMarkdownDocument(doc.body).title).toBeUndefined();
  });

  it('returns an empty body for a pdf without text', async () => {
    expect((await parsePdfDocument(await makePdf([[], []]))).body).toBe('');
  });

  it.each([Buffer.from('not a pdf'), Buffer.from('%PDF-1.7\ngarbage')])(
    'refuses a file that is not a readable pdf',
    async (data) => {
      await expect(parsePdfDocument(data)).rejects.toThrow(
        new UnreadablePdfError('file is not a readable pdf')
      );
    }
  );
});
