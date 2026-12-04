import { chunkMarkdownByHeading } from './markdown-heading.chunker';
import { countTokens } from './token-counter';

const options = { maxTokens: 200, overlapTokens: 0 };

describe('chunkMarkdownByHeading', () => {
  it('gives each section its heading path and skips headings with no body of their own', () => {
    const markdown = [
      'Some text before any heading.',
      '',
      '# Guide',
      '',
      'Intro to the guide.',
      '',
      '## Install',
      '',
      '### Docker',
      '',
      'Run docker compose up.',
      '',
      '## Usage',
      '',
      'Call the search endpoint.',
      '',
      '- with a query',
      '- and a limit',
    ].join('\n');

    const chunks = chunkMarkdownByHeading(markdown, options);

    expect(chunks.map((chunk) => [chunk.headingPath, chunk.content])).toEqual([
      [[], 'Some text before any heading.'],
      [['Guide'], '# Guide\n\nIntro to the guide.'],
      [['Guide', 'Install', 'Docker'], '### Docker\n\nRun docker compose up.'],
      [
        ['Guide', 'Usage'],
        '## Usage\n\nCall the search endpoint.\n\n- with a query\n- and a limit',
      ],
    ]);
  });

  it('does not take a comment inside a code fence for a heading', () => {
    const markdown = ['# Setup', '', '```sh', '# install deps', 'npm ci', '```'].join('\n');

    const chunks = chunkMarkdownByHeading(markdown, options);

    expect(chunks).toHaveLength(1);
    expect(chunks[0].headingPath).toEqual(['Setup']);
    expect(chunks[0].content).toBe('# Setup\n\n```sh\n# install deps\nnpm ci\n```');
  });

  it('understands setext headings and skipped heading levels', () => {
    const markdown = ['Title', '=====', '', '### Deep', '', 'Body.'].join('\n');

    expect(chunkMarkdownByHeading(markdown, options).map((chunk) => chunk.headingPath)).toEqual([
      ['Title', 'Deep'],
    ]);
  });

  it('splits a long section between paragraphs and keeps its heading path', () => {
    const paragraphs = Array.from(
      { length: 30 },
      (_, i) => `Paragraph ${i} describes one step of the deployment in a few words.`
    );
    const markdown = ['## Deploy', '', ...paragraphs.flatMap((p) => [p, ''])].join('\n');

    const chunks = chunkMarkdownByHeading(markdown, { maxTokens: 80, overlapTokens: 0 });

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.headingPath).toEqual(['Deploy']);
      expect(chunk.tokenCount).toBeLessThanOrEqual(80);
      for (const block of chunk.content.split('\n\n')) {
        expect(['## Deploy', ...paragraphs]).toContain(block);
      }
    }
    expect(chunks.flatMap((chunk) => chunk.content.split('\n\n'))).toEqual([
      '## Deploy',
      ...paragraphs,
    ]);
  });

  it('repeats the last paragraph of a split section when it fits the overlap', () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `Short paragraph number ${i}.`);
    const markdown = paragraphs.join('\n\n');

    const chunks = chunkMarkdownByHeading(markdown, { maxTokens: 40, overlapTokens: 10 });

    for (let i = 1; i < chunks.length; i++) {
      expect(chunks[i].content.split('\n\n')[0]).toBe(chunks[i - 1].content.split('\n\n').at(-1));
    }
  });

  it('carries less overlap when the next block needs the room', () => {
    const words: string[] = [];
    while (countTokens(`${words.join(' ')}\n\n`) < 37) {
      words.push(`step${words.length}`);
    }
    const markdown = ['First short note.', 'Second short note.', words.join(' ')].join('\n\n');

    const chunks = chunkMarkdownByHeading(markdown, { maxTokens: 40, overlapTokens: 30 });

    expect(chunks.map((chunk) => chunk.content)).toEqual([
      'First short note.\n\nSecond short note.',
      words.join(' '),
    ]);
  });

  it('falls back to words for a paragraph bigger than maxTokens', () => {
    const paragraph = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');

    const chunks = chunkMarkdownByHeading(`# Long\n\n${paragraph}`, {
      maxTokens: 60,
      overlapTokens: 0,
    });

    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(60);
      expect(chunk.headingPath).toEqual(['Long']);
    }
    expect(chunks.map((chunk) => chunk.content).join(' ')).toBe(`# Long\n\n${paragraph}`);
  });
});
