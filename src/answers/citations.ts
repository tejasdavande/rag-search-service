const CITATION_PATTERN = /\[(\d+(?:\s*,\s*\d+)*)\]/g;

export function citedSourceNumbers(answer: string, sourceCount: number): number[] {
  const cited = new Set<number>();

  for (const [, group] of answer.matchAll(CITATION_PATTERN)) {
    for (const number of group.split(',').map((part) => Number(part.trim()))) {
      if (number >= 1 && number <= sourceCount) {
        cited.add(number);
      }
    }
  }

  return [...cited];
}
