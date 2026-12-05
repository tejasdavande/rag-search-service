import MarkdownIt from 'markdown-it';

export interface MarkdownDocument {
  body: string;
  title?: string;
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

const parser = new MarkdownIt('commonmark');

export function parseMarkdownDocument(markdown: string): MarkdownDocument {
  const body = markdown.replace(FRONTMATTER, '');
  const tokens = parser.parse(body, {});
  const h1 = tokens.findIndex(
    (token) => token.type === 'heading_open' && token.tag === 'h1' && token.level === 0
  );
  const title = h1 === -1 ? undefined : tokens[h1 + 1].content.trim();

  return { body, title: title || undefined };
}
