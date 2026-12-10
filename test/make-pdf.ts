import { PDFDocument, StandardFonts } from 'pdf-lib';

export async function makePdf(pages: string[][], title?: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  if (title !== undefined) {
    doc.setTitle(title);
  }
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage();
    lines.forEach((line, i) => page.drawText(line, { x: 50, y: 700 - i * 20, size: 12, font }));
  }

  return Buffer.from(await doc.save());
}
