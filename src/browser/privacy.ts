// Privacy-safe token redaction, class sanitization, and bounded selector formatting.

export const REDACTED_TOKEN = '[redacted]';

const DEFAULT_TOKEN_MAX_LENGTH = 80;
const DEFAULT_SELECTOR_MAX_LENGTH = 120;
// How much of a name is checked beyond the part that is kept.
const CHECKED_MARGIN = 512;
const MAX_SELECTOR_CLASSES = 3;

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  /[^\s@]+@[^\s@]+\.[^\s@]+/,
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/,
  /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/,
  /(?:^|[-_:\s])(?:bearer|secret|token)(?:[-_=:\s]|$)/i,
  /(?:access|refresh|csrf|auth|id|client|user|api|session|bearer)(?:Token|Secret|Key)\b/,
  /(?:api[-_]?key|password|passwd|session|auth|cookie)/i,
  /[?&][^=\s]+=[^&\s]+/,
  /https?:\/\/\S+/i,
  /url\([^)]+\)/i,
  /(?:file:\/\/|(?:^|[\s'"(])\/(?:Users|home)\/|[A-Za-z]:\\[^\s]+)/i,
  /(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]+/,
  /sk-(?:proj|ant)-[A-Za-z0-9_-]+/,
  /\bA[KS]IA[0-9A-Z]{16}\b/,
  /gh[pousr]_[A-Za-z0-9]+/,
  /github_pat_\w+/,
  /(?:npm|whsec|hf)_[A-Za-z0-9]{16,}/,
  /(?:xox[a-z]|xapp|glpat|GOCSPX)-[\w-]{8,}/,
  /ya29\.[\w-]{8,}/,
  /AIza[\w-]{20,}/,
  // A long run of mixed letters and several digits: nobody writes such a name, and many keys look so.
  /(?=(?:[A-Za-z+/]*\d){3})(?=[\da-z+/]*[A-Z])(?=[\dA-Z+/]*[a-z])[A-Za-z\d+/]{36,}/,
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  /(?:^|[^0-9a-fA-F])[0-9a-fA-F]{16,}(?:[^0-9a-fA-F]|$)/,
  /\d{6,}/,
];

export interface RedactedSelectorInput {
  readonly tag: string;
  readonly migaKey: string | null;
  readonly domId: string | null;
  readonly classes: readonly string[];
  readonly nthOfType: number;
  readonly parentSelector: string | null;
  readonly maxLength?: number;
  readonly tokenMaxLength?: number;
}

function truncateText(value: string, maxLength: number): string {
  const limit = Math.max(0, maxLength);
  if (value.length <= limit) {
    return value;
  }
  return value.slice(0, limit);
}

function isSensitiveToken(value: string): boolean {
  for (const pattern of SENSITIVE_PATTERNS) {
    if (pattern.test(value)) {
      return true;
    }
  }
  return false;
}

export function sanitizeToken(raw: string, maxLength = DEFAULT_TOKEN_MAX_LENGTH): string {
  // A name ends up in the Markdown that an agent reads: one line, and nothing that closes its quotes.
  const trimmed = raw
    .slice(0, maxLength + CHECKED_MARGIN)
    .replace(/`/g, '')
    .replace(/[\s\p{C}]+/gu, ' ')
    .trim();
  if (trimmed.length === 0) {
    return '';
  }
  if (isSensitiveToken(trimmed)) {
    return REDACTED_TOKEN;
  }
  return truncateText(trimmed, maxLength);
}

// Keeps only a short one-way fingerprint, so two images can be told apart but not identified.
export function redactUrls(value: string): string {
  return value.replace(/url\((?:"[^"\\]*(?:\\.[^"\\]*)*"|[^)]*)\)/g, (url) => {
    let hash = 5381;
    for (let index = 0; index < url.length; index += 1) {
      hash = (hash * 33 + url.charCodeAt(index)) % 16777213;
    }
    return `url([redacted:${hash.toString(36)}])`;
  });
}

export function sanitizeClasses(
  classList: Iterable<string>,
  maxLength = DEFAULT_TOKEN_MAX_LENGTH,
): readonly string[] {
  const safe = new Set<string>();
  for (const rawClass of classList) {
    const cleaned = sanitizeToken(rawClass, maxLength);
    if (cleaned.length > 0) {
      safe.add(cleaned);
    }
  }
  return Object.freeze([...safe].sort());
}

// Selector classes per frozen list (what sanitizeClasses returns), so one list shared by many nodes
// is sanitized for selectors once. A mutable list is sanitized on every call.
const leafClassMemo = new WeakMap<
  readonly string[],
  { readonly maxLength: number; readonly leaf: readonly string[] }
>();

function selectLeafClasses(classes: readonly string[], maxLength: number): readonly string[] {
  const memo = leafClassMemo.get(classes);
  if (memo?.maxLength === maxLength) {
    return memo.leaf;
  }
  const leaf = sanitizeClasses(classes, maxLength).slice(0, MAX_SELECTOR_CLASSES);
  if (Object.isFrozen(classes)) {
    leafClassMemo.set(classes, { maxLength, leaf });
  }
  return leaf;
}

function capSelectorPath(fullSelector: string, leafSegment: string, maxLength: number): string {
  const limit = Math.max(0, maxLength);
  if (fullSelector.length <= limit) {
    return fullSelector;
  }
  const parts = fullSelector.split(' > ');
  while (parts.length > 1 && parts.join(' > ').length > limit) {
    parts.shift();
  }
  const candidate = parts.join(' > ');
  if (candidate.length <= limit) {
    return candidate;
  }
  return truncateText(leafSegment, limit);
}

function buildLeafSegment(
  info: RedactedSelectorInput,
  tag: string,
): {
  readonly segment: string;
  readonly anchored: boolean;
} {
  const tokenMaxLength = info.tokenMaxLength ?? DEFAULT_TOKEN_MAX_LENGTH;
  const key = info.migaKey !== null ? sanitizeToken(info.migaKey, tokenMaxLength) : '';
  if (key.length > 0) {
    return {
      segment: `${tag}[data-miga-key="${key}"]`,
      anchored: key !== REDACTED_TOKEN,
    };
  }
  const domId = info.domId !== null ? sanitizeToken(info.domId, tokenMaxLength) : '';
  if (domId.length > 0) {
    return {
      segment: `${tag}#${domId}`,
      anchored: domId !== REDACTED_TOKEN,
    };
  }
  const classes = selectLeafClasses(info.classes, tokenMaxLength);
  const classSuffix = classes.length > 0 ? `.${classes.join('.')}` : '';
  const nthSuffix =
    info.nthOfType > 1 || classes.length === 0
      ? `:nth-of-type(${Math.max(1, info.nthOfType)})`
      : '';
  return {
    segment: `${tag}${classSuffix}${nthSuffix}`,
    anchored: false,
  };
}

export function buildRedactedSelector(info: RedactedSelectorInput): string {
  const tag = info.tag.trim().toLowerCase() || 'unknown';
  const maxLength = info.maxLength ?? DEFAULT_SELECTOR_MAX_LENGTH;
  const { segment, anchored } = buildLeafSegment(info, tag);
  const parent = info.parentSelector?.trim() ?? '';
  const full = !anchored && parent.length > 0 ? `${parent} > ${segment}` : segment;
  return capSelectorPath(full, segment, maxLength);
}
