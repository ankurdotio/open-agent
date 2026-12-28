
export interface Source {
  title: string;
  url: string;
}

export interface ToolArtifact {
  sources: Source[];
}

const MAX_SOURCES = 5;

/**
 * Validates sources against tool-specific public hosts,
 * removes duplicate URLs and limits the result to five.
 */
export function normalizeSources(
  sources: readonly Source[],
  allowedHosts: readonly string[],
): Source[] {
  const uniqueSources: Source[] = [];
  const seen = new Set<string>();
  const allowedHostSet = new Set(allowedHosts);

  for (const source of sources) {
    const title = source.title.trim();
    const rawUrl = source.url.trim();

    if (!title || !rawUrl) {
      continue;
    }

    let url: URL;

    try {
      url = new URL(rawUrl);
    } catch {
      continue;
    }

    if (
      url.protocol !== 'https:' ||
      !allowedHostSet.has(url.hostname) ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    ) {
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
  allowedHosts: readonly string[],
): [string, ToolArtifact] {
  return [
    content,
    {
      sources: normalizeSources(sources, allowedHosts),
    },
  ];
}
