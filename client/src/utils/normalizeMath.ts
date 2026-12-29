/**
 * Converts LaTeX math delimiters into Markdown math delimiters.
 * Preserves math-like text inside code blocks and inline code.
 */
export function normalizeMath(content: string): string {
  const codePattern = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g;

  return content
    .split(codePattern)
    .map((part, index) => {
      // Odd-indexed parts are protected code segments.
      if (index % 2 !== 0) {
        return part;
      }

      return part
        .replace(/\\\(([\s\S]*?)\\\)/g, (_, formula: string) => `$${formula}$`)
        .replace(/\\\[([\s\S]*?)\\\]/g, (_, formula: string) => `$$${formula}$$`);
    })
    .join('');
}
