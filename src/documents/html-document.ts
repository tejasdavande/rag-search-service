import { createDocument } from '@mixmark-io/domino';
import TurndownService from 'turndown';
import { MarkdownDocument, parseMarkdownDocument } from './markdown-document';

const NOT_CONTENT = 'script, style, noscript, template, svg, canvas, iframe, nav, aside, form';
const PAGE_CHROME = 'header, footer';

// Only escape what would change the block structure. Turndown's default also escapes
// `_` and `*` inside words, which would leave api\_key in the indexed text.
const BLOCK_MARKERS: [RegExp, string][] = [
  [/^(\s*)(#{1,6})(?=\s|$)/gm, '$1\\$2'],
  [/^(\s*)([-+*>])(?=\s)/gm, '$1\\$2'],
  [/^(\s*)(\d+)([.)])(?=\s)/gm, '$1$2\\$3'],
  [/^(\s*)(`{3,}|~{3,}|={3,})/gm, '$1\\$2'],
];

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
});
turndown.escape = (text) =>
  BLOCK_MARKERS.reduce(
    (escaped, [pattern, replacement]) => escaped.replace(pattern, replacement),
    text
  );

turndown.addRule('tableSection', {
  filter: ['thead', 'tbody', 'tfoot'],
  replacement: (content) => content,
});
turndown.addRule('tableCell', {
  filter: ['th', 'td'],
  replacement: (content) => ` ${content.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()} |`,
});
turndown.addRule('tableRow', {
  filter: 'tr',
  replacement: (content, node) => {
    const row = `\n|${content}`;
    const isFirst = node.parentElement?.closest('table')?.querySelector('tr') === node;
    return isFirst ? `${row}\n|${' --- |'.repeat(node.childElementCount)}` : row;
  },
});
turndown.addRule('table', {
  filter: 'table',
  replacement: (content) => `\n\n${content.trim()}\n\n`,
});

export function parseHtmlDocument(html: string): MarkdownDocument {
  const document = createDocument(html);
  const root = document.querySelector('main') ?? document.querySelector('article') ?? document.body;

  for (const element of [...root.querySelectorAll(NOT_CONTENT)]) {
    element.remove();
  }
  for (const element of [...root.querySelectorAll(PAGE_CHROME)]) {
    if (!element.parentElement?.closest('main, article')) {
      element.remove();
    }
  }

  const body = turndown.turndown(root);
  const pageTitle = document.title.replace(/\s+/g, ' ').trim();

  return { body, title: parseMarkdownDocument(body).title ?? (pageTitle || undefined) };
}
