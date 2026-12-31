// Words that start a question someone can answer with "Yes", such as "Would you like me to…?".
const YES_NO_START = /^(would|do|does|did|shall|should|can|could|may|will|want|is|are)\b/i;

/** Returns true when the text ends with a yes/no question, so the chat can offer a "Yes" reply. */
export function endsWithYesNoQuestion(text: string): boolean {
  const lastLine = text.trim().split('\n').at(-1) ?? '';
  // Ignore markdown emphasis around the question, such as **Want me to continue?**
  const cleaned = lastLine.replace(/^[\s>*_#-]+|[\s*_]+$/g, '');
  if (!cleaned.endsWith('?')) return false;
  const lastSentence = cleaned.split(/(?<=[.!?])\s+/).at(-1) ?? '';
  return YES_NO_START.test(lastSentence);
}
