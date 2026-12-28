/** Maximum characters kept for one sanitized tool input value. */
export const MAX_TOOL_STEP_VALUE_LENGTH = 200;

/** Maximum characters kept for a single step's combined input summary. */
export const MAX_TOOL_STEP_INPUT_LENGTH = 500;

/** Maximum number of tool steps stored on one assistant message. */
export const MAX_TOOL_STEPS = 20;

/** Safe, displayable argument fields for each registered tool. Unknown tools show no input. */
const DISPLAYABLE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  air_quality: ['place'],
  arxiv_search: ['query', 'maxResults'],
  book_search: ['query'],
  calculator: ['expression'],
  convert_time_zone: ['isoInstant', 'timeZone'],
  current_time: ['timeZone'],
  date_difference: ['from', 'to'],
  dictionary_lookup: ['word'],
  dns_lookup: ['domain', 'type'],
  domain_lookup: ['domain'],
  get_current_weather: ['place'],
  github_repo_summary: ['owner', 'repo'],
  hacker_news_top_stories: ['limit'],
  huggingface_model_search: ['search', 'task'],
  ifsc_lookup: ['ifsc'],
  ip_country: ['ip'],
  loan_emi: ['principal', 'annualRatePercent', 'months'],
  npm_package_info: ['packageName'],
  postal_code_lookup: ['pin'],
  public_holidays: ['country', 'year'],
  recent_earthquakes: ['period', 'minMagnitude'],
  related_words: ['word', 'relation'],
  safe_joke: [],
  tv_show_info: ['name'],
  unit_converter: ['value', 'from', 'to'],
  wikipedia_summary: ['topic'],
  youtube_transcript: ['videoId'],
};

const SENSITIVE_VALUE = /(?:bearer\s+\S+|(?:api[-_ ]?key|token|secret|password|passwd|authorization)\s*[:=]\s*\S+|\bsk-[A-Za-z0-9_-]{16,}|\bgh[pousr]_[A-Za-z0-9]{20,})/i;

/** Minimum shared run with transient attachment text that counts as a leak. */
const MIN_TRANSIENT_OVERLAP_LENGTH = 8;

/** Minimum attachment token length considered distinctive enough to redact. */
const MIN_TRANSIENT_TOKEN_LENGTH = 6;

/** Removes control characters and normalizes whitespace before display. */
function cleanText(value: string): string {
  let cleaned = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    cleaned += code < 0x20 || code === 0x7f ? ' ' : character;
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

/** Builds a matcher that detects the full or an excerpt of transient attachment text. */
function createTransientMatcher(transientText?: string): ((value: string) => boolean) | undefined {
  if (!transientText) return undefined;
  const normalized = cleanText(transientText).toLowerCase();
  if (!normalized) return undefined;
  const windowSize = Math.min(MIN_TRANSIENT_OVERLAP_LENGTH, normalized.length);
  const windows = new Set<string>();
  for (let index = 0; index + windowSize <= normalized.length; index += 1) {
    windows.add(normalized.slice(index, index + windowSize));
  }
  const tokens = new Set<string>();
  for (const rawToken of normalized.split(' ')) {
    const token = rawToken.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (token.length >= MIN_TRANSIENT_TOKEN_LENGTH) tokens.add(token);
  }
  return (value: string) => {
    const candidate = cleanText(value).toLowerCase();
    if (!candidate) return false;
    if (candidate.includes(normalized)) return true;
    for (const token of tokens) {
      if (candidate.includes(token)) return true;
    }
    if (candidate.length < windowSize) return false;
    for (let index = 0; index + windowSize <= candidate.length; index += 1) {
      if (windows.has(candidate.slice(index, index + windowSize))) return true;
    }
    return false;
  };
}

/** Turns a primitive value into a bounded display string, omitting unsafe values. */
function displayValue(
  value: unknown,
  isTransientText?: (value: string) => boolean,
): string | undefined {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    const text = String(value);
    return isTransientText?.(text) ? '[redacted]' : text;
  }
  if (typeof value === 'boolean') return String(value);
  if (typeof value !== 'string') return undefined;
  const cleaned = cleanText(value);
  if (!cleaned) return undefined;
  if (SENSITIVE_VALUE.test(cleaned) || isTransientText?.(cleaned)) return '[redacted]';
  return cleaned.length > MAX_TOOL_STEP_VALUE_LENGTH
    ? cleaned.slice(0, MAX_TOOL_STEP_VALUE_LENGTH)
    : cleaned;
}

/**
 * Builds a short, safe summary of a tool call's arguments using an allowlist of displayable fields.
 * Unknown tools, nested values, fields outside each tool's allowlist, and any transient attachment
 * text passed through the arguments are omitted or redacted.
 */
export function summarizeToolInput(name: string, args: unknown, transientText?: string): string {
  if (!Object.hasOwn(DISPLAYABLE_FIELDS, name)) return '';
  const fields = DISPLAYABLE_FIELDS[name];
  if (fields.length === 0) return '';
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return '';

  const isTransientText = createTransientMatcher(transientText);
  const record = args as Record<string, unknown>;
  let summary = '';
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) continue;
    const value = displayValue(record[field], isTransientText);
    if (value === undefined) continue;
    const part = `${field}: ${value}`;
    const separator = summary ? ', ' : '';
    if (summary.length + separator.length + part.length > MAX_TOOL_STEP_INPUT_LENGTH) break;
    summary += `${separator}${part}`;
  }
  return summary;
}
