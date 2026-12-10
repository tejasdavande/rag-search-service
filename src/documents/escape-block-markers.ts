// Only escapes what would change the markdown block structure, so text like api_key or
// 2*3 is indexed as written.
const BLOCK_MARKERS: [RegExp, string][] = [
  [/^(\s*)(#{1,6})(?=\s|$)/gm, '$1\\$2'],
  [/^(\s*)([-+*>])(?=\s)/gm, '$1\\$2'],
  [/^(\s*)(\d+)([.)])(?=\s)/gm, '$1$2\\$3'],
  [/^(\s*)(`{3,}|~{3,}|={3,})/gm, '$1\\$2'],
];

export function escapeBlockMarkers(text: string): string {
  return BLOCK_MARKERS.reduce(
    (escaped, [pattern, replacement]) => escaped.replace(pattern, replacement),
    text
  );
}
