const BLANK_PATTERN = /\{\{\s*([^{}]+?)\s*\}\}/g;

/**
 * Returns each different blank name in a prompt template, in first-seen order.
 * Empty blanks such as `{{}}` or `{{ }}` are not blanks and stay as text.
 */
export function promptBlanks(template: string): string[] {
  const blanks: string[] = [];
  for (const match of template.matchAll(BLANK_PATTERN)) {
    const name = match[1].trim();
    if (name && !blanks.includes(name)) blanks.push(name);
  }
  return blanks;
}

/**
 * Fills blanks in one pass. A value that itself contains `{{...}}` is
 * inserted as plain text and is never treated as another blank. Blanks with
 * no supplied value are left exactly as written.
 */
export function fillPromptTemplate(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(BLANK_PATTERN, (whole, rawName: string) => {
    const name = rawName.trim();
    return name && Object.hasOwn(values, name) ? values[name] : whole;
  });
}
