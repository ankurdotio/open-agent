import { useState, useEffect } from 'react';

export type TextSize = 'small' | 'default' | 'large';

const STORAGE_KEY = 'text-size';

export function useTextSize() {
  const [textSize, setTextSize] = useState<TextSize>(() => {
    try {
      const savedSize = localStorage.getItem(STORAGE_KEY);

      if (savedSize === 'small' || savedSize === 'default' || savedSize === 'large') {
        return savedSize;
      }
    } catch {
      // localStorage may be unavailable.
      console.warn('Unable to read text size from localStorage.');
    }

    return 'default';
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, textSize);
    } catch {
      // Continue working if localStorage is blocked.
      console.warn('Unable to save text size to localStorage.');
    }
  }, [textSize]);

  return { textSize, setTextSize };
}
