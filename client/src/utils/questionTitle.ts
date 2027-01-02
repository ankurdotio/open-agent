export function questionTitle(content: string): string {
  const normalized = content.trim().replace(/\s+/gu, ' ');
  if (normalized.length === 0) return '';

  let characters: string[];
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    characters = Array.from(segmenter.segment(normalized), (part) => part.segment);
  } else {
    characters = splitGraphemesFallback(normalized);
  }
  if (characters.length <= 60) return normalized;
  return `${characters.slice(0, 59).join('').trimEnd()}…`;
}

export function questionTitleFallback(content: string): string {
  const normalized = content.trim().replace(/\s+/gu, ' ');
  if (normalized.length === 0) return '';
  const characters = splitGraphemesFallback(normalized);
  if (characters.length <= 60) return normalized;
  return `${characters.slice(0, 59).join('').trimEnd()}…`;
}

function splitGraphemesFallback(value: string): string[] {
  const codePoints = Array.from(value);
  const clusters: string[] = [];

  for (const codePoint of codePoints) {
    if (isMark(codePoint) && clusters.length > 0) {
      clusters[clusters.length - 1] += codePoint;
      continue;
    }

    if (codePoint === '\u200d' && clusters.length > 0) {
      clusters[clusters.length - 1] += codePoint;
      continue;
    }

    if (clusters.length > 0 && clusters[clusters.length - 1].endsWith('\u200d')) {
      clusters[clusters.length - 1] += codePoint;
      continue;
    }

    if (isRegionalIndicator(codePoint) && isRegionalIndicator(clusters.at(-1))) {
      clusters[clusters.length - 1] += codePoint;
      continue;
    }

    clusters.push(codePoint);
  }
  return clusters;
}

function isMark(value: string | undefined): boolean {
  return value !== undefined && /\p{Mark}/u.test(value);
}

function isRegionalIndicator(value: string | undefined): boolean {
  return value !== undefined && /^[\u{1F1E6}-\u{1F1FF}]$/u.test(value);
}
