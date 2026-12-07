export function reciprocalRankFusion<T extends { id: string; score: number }>(
  rankings: T[][],
  rankConstant: number
): T[] {
  const fused = new Map<string, T>();

  for (const ranking of rankings) {
    for (const [index, item] of ranking.entries()) {
      const contribution = 1 / (rankConstant + index + 1);
      const seen = fused.get(item.id);
      fused.set(item.id, { ...(seen ?? item), score: (seen?.score ?? 0) + contribution });
    }
  }

  return [...fused.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
