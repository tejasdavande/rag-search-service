import MarkdownIt from 'markdown-it';
import { assertChunkOptions, packUnits, TokenUnit, toUnit, wordUnits } from './pack-units';
import { ChunkOptions, TextChunk } from './text-chunk';
import { countTokens } from './token-counter';

interface Section {
  headingPath: string[];
  blocks: string[];
  hasBody: boolean;
}

const parser = new MarkdownIt('commonmark');

export function chunkMarkdownByHeading(markdown: string, options: ChunkOptions): TextChunk[] {
  assertChunkOptions(options);

  return splitSections(markdown)
    .filter((section) => section.hasBody)
    .flatMap((section) => {
      const units = section.blocks.flatMap((block) => blockUnits(block, options.maxTokens));

      return packUnits(units, options).map((content) => ({
        content,
        headingPath: section.headingPath,
        tokenCount: countTokens(content),
      }));
    });
}

function splitSections(markdown: string): Section[] {
  const lines = markdown.split(/\r?\n/);
  const tokens = parser.parse(markdown, {});
  const headings: string[] = [];
  const sections: Section[] = [];
  let section: Section = { headingPath: [], blocks: [], hasBody: false };

  tokens.forEach((token, i) => {
    if (token.level !== 0 || token.nesting === -1 || !token.map) {
      return;
    }

    const block = lines.slice(token.map[0], token.map[1]).join('\n');
    if (token.type !== 'heading_open') {
      section.blocks.push(block);
      section.hasBody = true;
      return;
    }

    sections.push(section);
    const depth = Number(token.tag.slice(1));
    headings.splice(depth - 1);
    headings[depth - 1] = tokens[i + 1].content.trim();
    section = {
      headingPath: headings.filter((heading) => heading !== undefined),
      blocks: [block],
      hasBody: false,
    };
  });
  sections.push(section);

  return sections;
}

function blockUnits(block: string, maxTokens: number): TokenUnit[] {
  const unit = toUnit(`${block}\n\n`);

  return unit.tokens <= maxTokens ? [unit] : wordUnits(`${block}\n\n`, maxTokens);
}
