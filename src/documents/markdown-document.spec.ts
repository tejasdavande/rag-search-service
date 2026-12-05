import { parseMarkdownDocument } from './markdown-document';

describe('parseMarkdownDocument', () => {
  it('strips yaml frontmatter at the start', () => {
    const doc = parseMarkdownDocument('---\ntitle: Guide\ntags: [a]\n---\n# Install\n\nRun it.\n');

    expect(doc.body).toBe('# Install\n\nRun it.\n');
  });

  it('strips empty frontmatter, crlf frontmatter and one closed with ...', () => {
    expect(parseMarkdownDocument('---\n---\nText').body).toBe('Text');
    expect(parseMarkdownDocument('---\r\na: 1\r\n---\r\nText').body).toBe('Text');
    expect(parseMarkdownDocument('---\na: 1\n...\nText').body).toBe('Text');
    expect(parseMarkdownDocument('\uFEFF---\na: 1\n---\nText').body).toBe('Text');
  });

  it('leaves a thematic break that is not at the start alone', () => {
    const markdown = 'Intro\n\n---\n\nMore\n\n---\n';

    expect(parseMarkdownDocument(markdown).body).toBe(markdown);
  });

  it('takes the first top-level h1 as the title', () => {
    expect(parseMarkdownDocument('Intro\n\n## Setup\n\n# Real title #\n\n# Second').title).toBe(
      'Real title'
    );
    expect(parseMarkdownDocument('Setext title\n===\n\ntext').title).toBe('Setext title');
  });

  it('has no title without an h1, ignoring # lines in code and quotes', () => {
    expect(parseMarkdownDocument('```sh\n# not a title\n```\n\n> # quoted').title).toBeUndefined();
    expect(parseMarkdownDocument('#\n\ntext').title).toBeUndefined();
  });

  it('does not take a title from the frontmatter body', () => {
    expect(parseMarkdownDocument('---\n# yaml comment\n---\ntext').title).toBeUndefined();
  });
});
