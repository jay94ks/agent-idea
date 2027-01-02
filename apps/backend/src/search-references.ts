import { createHash } from 'node:crypto';

interface SearchHistory {
  events: ReadonlyArray<{ kind: string; title: string; detail?: unknown }>;
}

interface ReferenceMatch {
  id: string;
  position: number;
  line: number;
  column: number;
  readIndex: number;
}

/** Use only the report text already returned by an authorized read and the owning project's events. */
export function matchSearchReferences(body: string, sessions: readonly SearchHistory[], readIndex: number): ReferenceMatch[] {
  const text = body.slice(0, 256 * 1024);
  const ids = new Set<string>();
  for (const match of text.matchAll(/\bWS-[a-f0-9]{16}\b/g)) {
    ids.add(match[0]);
    if (ids.size === 24) break;
  }
  if (!ids.size) return [];

  // The controller issues unique IDs. Conflicting or malformed records cannot attest to an address.
  const receipts = new Map<string, string[] | null>();
  for (const session of sessions) {
    for (const event of session.events) {
      if (event.kind !== 'TOOL' || event.title !== 'Tool Call: builtin.web_search') continue;
      const detail = event.detail as { ok?: unknown; receipt?: { id?: unknown; sourceSha256?: unknown } } | undefined;
      const id = detail?.receipt?.id;
      if (detail?.ok !== true || typeof id !== 'string' || !ids.has(id)) continue;
      const hashes = detail.receipt?.sourceSha256;
      if (receipts.has(id) || !Array.isArray(hashes) || hashes.length > 12 ||
          !hashes.every(v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v))) {
        receipts.set(id, null);
      } else receipts.set(id, hashes);
    }
  }
  if (!receipts.size) return [];

  // Require an explicit closing delimiter so a cut-off URL cannot match a shorter address.
  const links = /(?:\bhref\s*=\s*"([^"]{1,2048})"|\bhref\s*=\s*'([^']{1,2048})'|\]\((https?:\/\/[^\s<>]{1,2048}?)\)(?=[\s.,;:!?]|$)|<(https?:\/\/[^\s<>]{1,2048})>)/gi;
  const matches: ReferenceMatch[] = [];
  let line = 1, cursor = 0, start = 0, count = 0;
  for (const link of text.matchAll(links)) {
    if (++count > 256) break;
    const raw = link[1] ?? link[2] ?? link[3] ?? link[4]!;
    if (!/^https?:\/\//i.test(raw)) continue;
    const index = link.index + link[0].indexOf(raw);
    while (cursor < index) {
      if (text[cursor++] === '\n') { line++; start = cursor; }
    }
    const url = link[1] || link[2] ? raw.replaceAll('&amp;', '&') : raw;
    const hash = createHash('sha256').update(url).digest('hex');
    for (const [id, hashes] of receipts) {
      if (!hashes) continue;
      const position = hashes.indexOf(hash) + 1;
      if (position > 0) matches.push({ id, position, line, column: index - start + 1, readIndex });
      if (matches.length === 24) return matches;
    }
  }
  return matches;
}
