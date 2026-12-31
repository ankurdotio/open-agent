import { describe, expect, it } from 'vitest';
import { endsWithYesNoQuestion } from './endsWithYesNoQuestion.ts';

describe('endsWithYesNoQuestion', () => {
  it('finds a yes/no question at the end of the answer', () => {
    expect(endsWithYesNoQuestion('Here is the page.\n\nWould you like me to add more features?')).toBe(true);
    expect(endsWithYesNoQuestion('You can edit the CSS. Do you want a dark theme?')).toBe(true);
    expect(endsWithYesNoQuestion('Done!\n**Shall I continue?**  ')).toBe(true);
  });

  it('ignores open questions and answers that do not end with a question', () => {
    expect(endsWithYesNoQuestion('Which color do you prefer?')).toBe(false);
    expect(endsWithYesNoQuestion('Would you like this? Here it is.')).toBe(false);
    expect(endsWithYesNoQuestion('')).toBe(false);
  });
});
