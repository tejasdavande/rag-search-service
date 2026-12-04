import { chunkFixedWindow } from './fixed-window.chunker';
import { countTokens } from './token-counter';

function words(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

const text = Array.from(
  { length: 400 },
  (_, i) => `Sentence ${i} explains how the service retries a failed upload.`
).join(' ');

describe('chunkFixedWindow', () => {
  it('returns one chunk for text that fits', () => {
    const chunks = chunkFixedWindow('  Short text here.\n', { maxTokens: 50, overlapTokens: 10 });

    expect(chunks).toEqual([
      { content: 'Short text here.', headingPath: [], tokenCount: countTokens('Short text here.') },
    ]);
  });

  it('returns nothing for blank text', () => {
    expect(chunkFixedWindow(' \n\t ', { maxTokens: 50, overlapTokens: 0 })).toEqual([]);
  });

  it('keeps every chunk within maxTokens and loses no words', () => {
    const chunks = chunkFixedWindow(text, { maxTokens: 100, overlapTokens: 0 });

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(100);
      expect(chunk.tokenCount).toBe(countTokens(chunk.content));
    }
    expect(chunks.flatMap((chunk) => words(chunk.content))).toEqual(words(text));
  });

  it('starts each chunk with the tail of the previous one', () => {
    const chunks = chunkFixedWindow(text, { maxTokens: 100, overlapTokens: 20 });

    for (let i = 1; i < chunks.length; i++) {
      const previous = words(chunks[i - 1].content);
      const next = words(chunks[i].content);
      const overlap = next.findIndex((word, j) => previous.at(-1) === word && j > 0) + 1;

      expect(overlap).toBeGreaterThan(0);
      expect(next.slice(0, overlap)).toEqual(previous.slice(-overlap));
      expect(countTokens(next.slice(0, overlap).join(' '))).toBeLessThanOrEqual(20);
      expect(chunks[i].tokenCount).toBeLessThanOrEqual(100);
    }
    expect(words(chunks[0].content)[0]).toBe('Sentence');
    expect(words(chunks.at(-1)!.content).at(-1)).toBe('upload.');
  });

  it('splits a word longer than maxTokens without dropping characters', () => {
    const blob = 'aGVsbG8gd29ybGQ'.repeat(200);
    const chunks = chunkFixedWindow(`before ${blob} after`, { maxTokens: 64, overlapTokens: 0 });

    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(64);
    }
    const joined = chunks.map((chunk) => chunk.content).join('');
    expect(joined.replace(/\s/g, '')).toBe(`before${blob}after`);
  });

  it('treats special tokens in the text as plain text', () => {
    expect(() =>
      chunkFixedWindow('a model prompt ends with <|endoftext|> here', {
        maxTokens: 50,
        overlapTokens: 0,
      })
    ).not.toThrow();
  });

  it('rejects options that cannot make progress', () => {
    expect(() => chunkFixedWindow(text, { maxTokens: 0, overlapTokens: 0 })).toThrow(RangeError);
    expect(() => chunkFixedWindow(text, { maxTokens: 50, overlapTokens: 50 })).toThrow(RangeError);
    expect(() => chunkFixedWindow(text, { maxTokens: 50, overlapTokens: -1 })).toThrow(RangeError);
  });
});
