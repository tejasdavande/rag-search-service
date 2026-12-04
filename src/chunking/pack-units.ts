import { ChunkOptions } from './text-chunk';
import { countTokens } from './token-counter';

export interface TokenUnit {
  text: string;
  tokens: number;
}

export function assertChunkOptions({ maxTokens, overlapTokens }: ChunkOptions) {
  if (!Number.isInteger(maxTokens) || maxTokens < 1) {
    throw new RangeError(`maxTokens must be a positive integer, got ${maxTokens}`);
  }
  if (!Number.isInteger(overlapTokens) || overlapTokens < 0 || overlapTokens >= maxTokens) {
    throw new RangeError(
      `overlapTokens must be an integer in [0, maxTokens), got ${overlapTokens}`
    );
  }
}

export function toUnit(text: string): TokenUnit {
  return { text, tokens: countTokens(text) };
}

export function splitToFit(text: string, maxTokens: number): TokenUnit[] {
  const unit = toUnit(text);
  const chars = Array.from(text);
  if (unit.tokens <= maxTokens || chars.length === 1) {
    return [unit];
  }

  const middle = Math.ceil(chars.length / 2);
  return [
    ...splitToFit(chars.slice(0, middle).join(''), maxTokens),
    ...splitToFit(chars.slice(middle).join(''), maxTokens),
  ];
}

export function wordUnits(text: string, maxTokens: number): TokenUnit[] {
  const words = text.match(/\S+\s*/g) ?? [];

  return words.flatMap((word) => splitToFit(word, maxTokens));
}

export function packUnits(units: TokenUnit[], options: ChunkOptions): string[] {
  const chunks: string[] = [];
  let current: TokenUnit[] = [];
  let currentTokens = 0;

  for (const unit of units) {
    if (current.length > 0 && currentTokens + unit.tokens > options.maxTokens) {
      chunks.push(joinUnits(current));
      current = overlapTail(
        current,
        Math.min(options.overlapTokens, options.maxTokens - unit.tokens)
      );
      currentTokens = current.reduce((sum, carried) => sum + carried.tokens, 0);
    }
    current.push(unit);
    currentTokens += unit.tokens;
  }
  if (current.length > 0) {
    chunks.push(joinUnits(current));
  }

  return chunks.filter((chunk) => chunk.length > 0);
}

function overlapTail(units: TokenUnit[], budget: number): TokenUnit[] {
  const tail: TokenUnit[] = [];
  let tokens = 0;

  for (let i = units.length - 1; i > 0; i--) {
    if (tokens + units[i].tokens > budget) {
      break;
    }
    tail.unshift(units[i]);
    tokens += units[i].tokens;
  }

  return tail;
}

function joinUnits(units: TokenUnit[]): string {
  return units
    .map((unit) => unit.text)
    .join('')
    .trim();
}
