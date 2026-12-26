
export interface Source {
  title: string;
  url: string;
}

export interface ToolArtifact {
  sources: Source[];
}

const MAX_SOURCES = 5;

/**
 * Validates sources, removes duplicate URLs
 * and limits the result to five sources.
 */
export function normalizeSources(sources: readonly Source[]): Source[] {
  const uniqueSources: Source[] = [];
  const seen = new Set<string>();

  for (const source of sources) {
    const title = source.title.trim();

    if (!title || !source.url.trim()) {
      continue;
    }

    let url: URL;

    try {
      url = new URL(source.url);
    } catch {
      continue;
    }

    if (url.protocol !== 'https:') {
      continue;
    }

    const normalizedUrl = url.href;

    if (seen.has(normalizedUrl)) {
      continue;
    }

    seen.add(normalizedUrl);

    uniqueSources.push({
      title,
      url: normalizedUrl,
    });

    if (uniqueSources.length >= MAX_SOURCES) {
      break;
    }
  }

  return uniqueSources;
}

/**
 * Returns tool content and source metadata separately.
 */
export function withSources(
  content: string,
  sources: readonly Source[],
): [string, ToolArtifact] {
  return [
    content,
    {
      sources: normalizeSources(sources),
    },
  ];
}
