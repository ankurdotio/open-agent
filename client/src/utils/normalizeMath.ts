/**
 * Converts LaTeX math delimiters into Markdown math delimiters.
 * Preserves math-like text inside code blocks and inline code.
 */
function normalizeOutsideFences(content: string): string {
  const codePattern = /```[\s\S]*?```|~~~[\s\S]*?~~~|(`+)[\s\S]*?\1/g;

  const normalize = (text: string) =>
    text
      .replace(/\\\(([\s\S]*?)\\\)/g, (_, formula: string) => `$$${formula}$$`)
      .replace(/\\\[([\s\S]*?)\\\]/g, (_, formula: string) => `\n$$\n${formula}\n$$\n`);

  let result = '';
  let lastIndex = 0;

  for (const match of content.matchAll(codePattern)) {
    const index = match.index!;

    result += normalize(content.slice(lastIndex, index));
    result += match[0];

    lastIndex = index + match[0].length;
  }

  result += normalize(content.slice(lastIndex));

  return result;
}


/** Protect open fences too: streamed answers may not yet contain their closing fence. */
export function normalizeMath(content: string): string {
  let result = '';
  let start = 0;
  let offset = 0;
  let fence: string | undefined;
  for (const line of content.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (!fence) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.replace(/\r?\n$/, ''));
      if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
        result += normalizeOutsideFences(content.slice(start, offset));
        start = offset;
        fence = open[1];
      }
    } else {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*\r?\n?$/.exec(line);
      if (close && close[1][0] === fence[0] && close[1].length >= fence.length) {
        result += content.slice(start, offset + line.length);
        start = offset + line.length;
        fence = undefined;
      }
    }
    offset += line.length;
  }
  return result + (fence ? content.slice(start) : normalizeOutsideFences(content.slice(start)));
}
