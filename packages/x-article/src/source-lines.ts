/** Map top-level Markdown tokens onto zero-based source lines. */
export function tokenSourceLines<T extends { raw?: string }>(markdown: string, tokens: readonly T[]): Map<T, number> {
  const text = markdown.replace(/\r\n?/g, '\n');
  const locations = new Map<T, number>();
  let offset = 0;
  let line = 0;
  for (const token of tokens) {
    const raw = token.raw ?? '';
    const found = raw ? text.indexOf(raw, offset) : offset;
    const start = found < 0 ? offset : found;
    for (; offset < start; offset++) if (text.charCodeAt(offset) === 10) line++;
    locations.set(token, line);
    const end = Math.min(text.length, start + raw.length);
    for (; offset < end; offset++) if (text.charCodeAt(offset) === 10) line++;
  }
  return locations;
}
