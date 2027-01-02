import { createHash } from 'node:crypto';

interface SearchHistory {
  projectId?: string;
  events: ReadonlyArray<{ kind: string; title: string; detail?: unknown }>;
}

interface ReferenceMatch {
  id: string;
  position: number;
  line: number;
  column: number;
  readIndex: number;
}

type Link = Pick<ReferenceMatch, 'line' | 'column' | 'readIndex'> & { hash: string };
interface ReportRead { ids: Set<string>; links: Link[] }
const limit = 24;
const linkLimit = 256;

function receiptIds(text: string) {
  const ids = new Set<string>();
  for (const match of text.matchAll(/\bWS-[a-f0-9]{16}\b/g)) {
    ids.add(match[0]);
    if (ids.size === limit) break;
  }
  return ids;
}

type DeclaredPositions = Map<number, string | null>;
type Handoff = Map<string, DeclaredPositions | undefined>;
type Selection = { id: string; position: number };

// Only an explicit reader citation on a line with a single receipt can
// disambiguate a shared link. Ignore the inventory of other returned URLs.
function readerSelections(line: string, selected: Map<string, Selection | null>) {
  const pattern = /(?:\breader (?:citation|(?:arxiv )?link) is (?:exactly )?position|독자용 (?:링크|인용)(?:는|은)? 순번)\s+(\d{1,2})\s+`(https?:\/\/[^\s<>`]{1,2048})`/gi;
  let ids: Set<string> | undefined;
  for (const match of line.matchAll(pattern)) {
    ids ??= receiptIds(line);
    const [id] = ids;
    const position = Number(match[1]);
    const hash = createHash('sha256').update(match[2]!).digest('hex');
    const prior = selected.get(hash);
    if (prior === undefined && selected.size >= linkLimit) break;
    if (!id || ids.size !== 1 || position < 1 || position > 12 ||
        (prior !== undefined && (prior?.id !== id || prior.position !== position))) {
      selected.set(hash, null);
    } else selected.set(hash, { id, position });
  }
}

// A handoff can inventory earlier searches, then cite just one. Do not credit
// an earlier search merely because it returned the same address.
function handoffSources(text: string, truncated: boolean, selected: Map<string, Selection | null>): Handoff {
  const declared: Handoff = new Map();
  let positions: DeclaredPositions | undefined;
  const lines = text.split(/\r?\n/);
  if (truncated) lines.pop();
  for (const line of lines) {
    readerSelections(line, selected);
    if (/^#{1,6}\s/.test(line)) {
      const id = /^#{1,6}\s+(?:Search|검색)\s+(WS-[a-f0-9]{16})\s*$/i.exec(line)?.[1];
      positions = undefined;
      if (!id || (!declared.has(id) && declared.size >= limit)) continue;
      positions = declared.get(id) ?? new Map();
      declared.set(id, positions);
    } else if (positions) {
      const claim = /^\s*(?:[-*]\s+)?(?:position|순번)\s+(\d{1,2})\s*:\s+(https?:\/\/[^\s<>]{1,2048})(?=\s|$)/i.exec(line);
      if (!claim) continue;
      const position = Number(claim[1]);
      if (position < 1 || position > 12) continue;
      const hash = createHash('sha256').update(claim[2]!).digest('hex');
      const previous = positions.get(position);
      positions.set(position, previous === undefined || previous === hash ? hash : null);
    }
  }
  if (!declared.size) for (const id of receiptIds(text)) declared.set(id, undefined);
  return declared;
}

function matchReads(reports: ReportRead[], handoff: Handoff, sessions: readonly SearchHistory[],
  selected?: ReadonlyMap<string, Selection | null>) {
  const ids = new Set(handoff.keys());
  for (const report of reports) for (const id of report.ids) ids.add(id);
  if (!ids.size || !reports.length) return [];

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
  const matches: ReferenceMatch[] = [];
  for (const report of reports) {
    // Explicit in-report IDs take precedence over the current handoff. IDs in
    // another report cannot be used to attest to this one's links.
    for (const { hash, ...location } of report.links) {
      const chosen = report.ids.size ? undefined : selected?.get(hash);
      if (chosen === null) continue;
      for (const id of report.ids.size ? report.ids : handoff.keys()) {
        const hashes = receipts.get(id);
        if (!hashes) continue;
        if (chosen && (chosen.id !== id || hashes[chosen.position - 1] !== hash)) continue;
        const position = chosen?.position ?? hashes.indexOf(hash) + 1;
        const declared = handoff.get(id);
        if (declared?.size && declared.get(position) !== hash) continue;
        if (position > 0) matches.push({ id, position, ...location });
        if (matches.length === limit) return matches;
      }
    }
  }
  return matches;
}

// Markdown allows a particle (e.g. 의) or punctuation immediately after a
// link. Find the actual closing delimiter, including balanced URL parentheses.
// Reject truncated destinations and unsupported escapes instead of guessing.
function markdownDestination(text: string, start: number) {
  let depth = 0;
  for (let i = start; i < text.length && i <= start + 2048; i++) {
    const char = text[i]!;
    if (/[\s<>\\]/.test(char)) break;
    if (char === '(') depth++;
    if (char === ')' && depth-- === 0) return text.slice(start, i);
  }
  return undefined;
}

function reportLinks(text: string, readIndex: number): Link[] {
  const links = /(?:\bhref\s*=\s*"([^"]{1,2048})"|\bhref\s*=\s*'([^']{1,2048})'|<(https?:\/\/[^\s<>]{1,2048})>|\]\((?=https?:\/\/))/gi;
  const found: Link[] = [];
  let line = 1, cursor = 0, start = 0, count = 0;
  let link;
  while (++count <= linkLimit && (link = links.exec(text))) {
    const markdown = link[0] === '](';
    const raw = markdown ? markdownDestination(text, links.lastIndex) : link[1] ?? link[2] ?? link[3];
    if (!raw || !/^https?:\/\//i.test(raw)) continue;
    const index = markdown ? links.lastIndex : link.index + link[0].indexOf(raw);
    if (markdown) links.lastIndex += raw.length + 1;
    while (cursor < index) {
      if (text[cursor++] === '\n') { line++; start = cursor; }
    }
    const url = link[1] || link[2] ? raw.replaceAll('&amp;', '&') : raw;
    const hash = createHash('sha256').update(url).digest('hex');
    found.push({ hash, line, column: index - start + 1, readIndex });
  }
  return found;
}

/** One Reviewer turn. Accept only authorized reads, retaining no report or URL text. */
export class ReviewSearchReferences {
  private readonly projectId: string;
  private readonly handoff: Handoff = new Map();
  private readonly selected = new Map<string, Selection | null>();
  private readonly reports: ReportRead[] = [];
  private linkCount = 0;

  constructor(projectId: string) {
    this.projectId = projectId;
  }

  observe(body: string, readIndex: number, kind: 'report' | 'handoff') {
    const text = body.slice(0, 256 * 1024);
    if (kind === 'handoff') {
      for (const [id, positions] of handoffSources(text, body.length > text.length, this.selected)) {
        const previous = this.handoff.get(id);
        this.handoff.delete(id);
        this.handoff.set(id, positions?.size ? positions : previous);
        if (this.handoff.size > limit) this.handoff.delete(this.handoff.keys().next().value!);
      }
      return;
    }
    const links = reportLinks(text, readIndex);
    if (!links.length) return;
    this.reports.unshift({ ids: receiptIds(text), links });
    this.linkCount += links.length;
    while (this.reports.length > limit || this.linkCount > linkLimit) {
      this.linkCount -= this.reports.pop()!.links.length;
    }
  }

  matches(sessions: readonly SearchHistory[]) {
    return matchReads(this.reports, this.handoff, sessions.filter(s => s.projectId === this.projectId), this.selected);
  }
}

/** Standalone check for a single document and its owning project's events. */
export function matchSearchReferences(body: string, sessions: readonly SearchHistory[], readIndex: number): ReferenceMatch[] {
  const text = body.slice(0, 256 * 1024);
  return matchReads([{ ids: receiptIds(text), links: reportLinks(text, readIndex) }], new Map(), sessions);
}
