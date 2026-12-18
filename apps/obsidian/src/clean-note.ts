// Keep Markdown examples out of both media lookup and prose cleanup.
export function codeLines(raw: string, spans = true): Set<number> {
  const lines = new Set<number>();
  let fence = '';
  let math = false;
  let html = '';
  let inline = '';
  raw.split('\n').forEach((line,i) => {
    const body = line.replace(/^(?:\s*>\s?)*\s*/, '');
    lines.add(i);
    if (inline) {
      for (const run of line.match(/`+/g) ?? []) if (run === inline) { inline = ''; break; }
      return;
    }
    if (html) {
      if (body.toLowerCase().includes(html)) html = '';
      return;
    }
    if (fence) {
      if (body.startsWith(fence) && /^(`+|~+)\s*$/.test(body)) fence = '';
      return;
    }
    if (math || body.startsWith('$$')) {
      if ((body.match(/\$\$/g)?.length ?? 0) % 2) math = !math;
      return;
    }
    const start = /^(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})/.exec(body);
    if (start) { fence = start[1]; return; }
    const tag = /<(pre|code|script|style)\b/i.exec(body);
    if (tag) {
      const end = '</' + tag[1].toLowerCase() + '>';
      if (!body.toLowerCase().includes(end)) html = end;
      return;
    }
    if (spans && line.includes('`')) {
      for (const run of line.match(/(?<!\\)`+/g) ?? []) {
        if (!inline) inline = run;
        else if (inline === run) inline = '';
      }
      return;
    }
    lines.delete(i);
  });
  return lines;
}

// Only change prose. Preserve original line endings and protected Markdown.
export function cleanNote(raw: string, removeEmphasis = false): string {
  let front = /^\uFEFF?---[ \t]*\r?\n/.test(raw);
  const protectedLines = codeLines(raw);
  return raw.split('\n').map((line,i) => {
    if (front) {
      if (i && /^(---|\.\.\.)\s*$/.test(line)) front = false;
      return line;
    }
    const body = line.replace(/^(?:\s*>\s?)*\s*/, '');
    if (protectedLines.has(i)) return line;
    if (/^(?: {4}|\t)|\$|\[|https?:|<|\||\\(?!\*)|^\s*\*\s*\*\s*\*+\s*$/i.test(line)) return line;
    const clean = (s: string) => {
      let t = s.replace(/([，。；：、])\1+/g, '$1')
        .replace(/\\\*\\\*([^*\\\n]+?)\\\*\\\*/g, '$1')
        .replace(/\*\*[ \t]+([^*]+?)[ \t]+\*\*/g, '$1');
      if (removeEmphasis) t = t.replace(/(?<![\\*])(\*{1,3})(?!\s)([^*]+?)(?<!\s)\1(?!\*)/g, '$2');
      if ((t.match(/\*/g) ?? []).length === 2 && !t.includes('\\')) {
        t = t.replace(/^((?:>\s*)*(?:#{1,6} )?)\*\*(?=[\p{L}])/u, '$1')
          .replace(/([\p{L}。，！？])\*\*(?=[。，！？；：\s]|$)/gu, '$1');
      }
      return t;
    };
    return clean(line);
  }).join('\n');
}
