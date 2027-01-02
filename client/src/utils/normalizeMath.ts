/**
 * Converts LaTeX math delimiters into Markdown math delimiters.
 * Preserves math-like text inside code blocks and inline code.
 */
export function normalizeMath(content: string): string {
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
