import { InvalidPDFException, PasswordException, PDFParse } from 'pdf-parse';
import { escapeBlockMarkers } from './escape-block-markers';
import { MarkdownDocument } from './markdown-document';
import { UnreadablePdfError } from './unreadable-pdf.error';

export async function parsePdfDocument(data: Uint8Array): Promise<MarkdownDocument> {
  const parser = new PDFParse({ data });
  try {
    const { pages } = await parser.getText();
    const { info } = await parser.getInfo();

    const body = pages
      .filter((page) => page.text.trim())
      .map((page) => `## Page ${page.num}\n\n${escapeBlockMarkers(page.text.trim())}`)
      .join('\n\n');
    const title = typeof info?.Title === 'string' ? info.Title.replace(/\s+/g, ' ').trim() : '';

    return { body, title: title || undefined };
  } catch (error) {
    if (error instanceof PasswordException) {
      throw new UnreadablePdfError('pdf is password protected');
    }
    if (error instanceof InvalidPDFException) {
      throw new UnreadablePdfError('file is not a readable pdf');
    }
    throw error;
  } finally {
    await parser.destroy();
  }
}
