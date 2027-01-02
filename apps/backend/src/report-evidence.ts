import { createHash } from 'node:crypto';
import { redactSecrets } from '@agent-idea/workspace';

interface ReportScope {
  reportRef: string;
  reviewRefs: readonly string[];
  handoffRefs?: readonly string[];
  verdict: string;
  reviewSummary?: string;
  targetsComplete?: () => boolean;
  execution?: () => { runningMilestones: number; handedOff: number; historicalHandoffs: number };
}

function validRef(ref: string, directory: 'reviews' | 'reports' | 'handoffs'): boolean {
  const root = '.agent-idea/docs/' + directory + '/';
  return ref.length <= 240 && ref.startsWith(root) && ref.endsWith('.md') &&
    ref.slice(root.length).split('/').every(part => /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(part) &&
      !part.endsWith(' ') && !part.endsWith('.')) && redactSecrets(ref) === ref;
}

// Keep bounded excerpts of ordinary prose. Discard lines containing local paths,
// URLs, opaque tokens or credentials rather than copying them into another turn.
function excerpt(body: string, limit: number): string {
  const sensitive = /(?:[a-z]:[\\/]|\\\\|(?:^|[\s"'=:(\x60])[~/\\]|https?:|[\w+./=-]{40,}|(?:api[_-]?key|password|token|secret|authorization)\s*["']?\s*[:=])/i;
  return redactSecrets(body.slice(0, limit * 3)).split(/\r?\n/)
    .filter(line => !sensitive.test(line))
    .join(' ').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, limit);
}

function receipt(ref: string, body: string, limit: number) {
  return {
    ref, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex'),
    excerpt: excerpt(body, limit),
  };
}

// Match only first-person retrieval claims about the current work. Source
// corroboration, interpretation and other documents remain open questions.
function readKind(subject: string) {
  if (/^(?:인수인계서|인계 문서|인수인계 문서|handoff)$/i.test(subject)) return 'handoff';
  if (/^(?:검토 전문|검토 문서|검토문|review|review document)$/i.test(subject)) return 'review';
  if (/^(?:연구 문서|연구 보고서|study|research document)$/i.test(subject)) return 'workspace';
  return undefined;
}

// Sentence boundaries avoid rewriting attributed statements and earlier turns.
const deniedReadKo = /((?:^|[.!?。])[ \t]*(?:[-•][ \t]+)?)([가-힣][가-힣 ,·]{1,79}?)(?:은|는|을|를)\s*(?:이번에\s*)?(다시\s*)?읽지\s*(?:않았|못했)습니다(?=[.!?。]|$)/gm;
const deniedReadEn = /((?:^|[.!?])[ \t]*(?:[-•][ \t]+)?)(?:I|we) (?:did not|didn't|could not|couldn't) (re-?)?read (?:the )?([a-z ,]{1,90})(?=[.!?]|$)/gim;
const deniedFileKo = /((?:^|[.!?。])[ \t]*(?:[-•][ \t]+)?)(?:도구 사용 회차가 끝나\s+)?(?:요청된\s+|별도(?:의)?\s+)?보고(?:서(?:\s*파일)?|\s*문서)(?:\s*\(`?([^`()\r\n]{1,240})`?\))?(?:도|를|을|는|가|이|은)?\s*(?:(?:작성|저장|생성)(?:하|되)지\s*(?:못했|않았)|쓰지\s*못했)습니다(?=[.!?。]|$)/gm;
const deniedFileEn = /((?:^|[.!?])[ \t]*(?:[-•][ \t]+)?)(?:(?:I|we) (?:did not|didn't|could not|couldn't) (?:write|save|create) (?:a |the )?(?:requested |separate )?report(?: file)?(?: \(`?([^`()\r\n]{1,240})`?\))?|no (?:separate )?report(?: file)? was (?:written|created|saved))(?=[.!?]|$)/gim;

// Narrow checks for explicit denials of a report save. A missing experiment,
// an unverified claim or an unfinished final report may still be reported.
function deniesReportSave(text: string) {
  const subject = /(?:^|[.!?。:\n])\s*(?:[-•]\s*)?(?:이번(?:에|에도|에는)?\s*)?(?:별도(?:의)?\s*)?보고(?:서(?:\s*파일)?|\s*문서)(?:도|를|을|는|가|이|조차)?\s*(?:따로\s*)?/gu;
  const negative = /^(?:(?:작성|저장|생성)(?:하|되)지\s*(?:못했|못하였|않았)|(?:작성|저장|생성)에\s*실패했|쓰지\s*못했|못\s*썼)/u;
  for (const match of text.matchAll(subject)) {
    if (negative.test(text.slice(match.index! + match[0].length))) return true;
  }
  return /\b(?:I|we)\s+(?:did(?:n't| not)|could(?:n't| not)|(?:was|were) unable to|have(?:n't| not)|haven't)\s+(?:write|create|save|written|created|saved)\s+(?:(?:a|the|any|my|our)\s+)?(?:separate\s+)?report\b/i.test(text) ||
    /\b(?:no (?:separate )?report(?: (?:file|document))? (?:was|has been)|(?:the|a) (?:separate )?report(?: (?:file|document))? (?:wasn't|was not|hasn't been|has not been)) (?:written|created|saved)\b/i.test(text);
}

/** One reporting turn. No I/O, no history scan and no transfer to a reused session. */
export class ReportEvidence {
  private readonly requestedRef?: string;
  private readonly verdict: string;
  private readonly reviewSummary: string;
  private readonly targetsComplete?: () => boolean;
  private readonly execution?: ReportScope['execution'];
  private readonly reviews = new Map<string, ReturnType<typeof receipt> | undefined>();
  private readonly handoffs: Set<string>;
  private readonly seen = new Set<string>();
  private readonly retrievals = {
    handoff: { reads: 0, repeats: 0 },
    review: { reads: 0, repeats: 0 },
    workspace: { reads: 0, repeats: 0 },
  };
  private lastSave?: ReturnType<typeof receipt>;
  private requestedSaved = false;
  private saves = 0;
  private rejection?: string;

  constructor(scope: ReportScope) {
    if (validRef(scope.reportRef, 'reports')) this.requestedRef = scope.reportRef;
    this.verdict = /^(PASS|PARTIAL|FAIL|STALE|BLOCKED)$/.test(scope.verdict) ? scope.verdict : 'UNKNOWN';
    this.reviewSummary = excerpt(scope.reviewSummary ?? '', 800);
    this.targetsComplete = scope.targetsComplete;
    this.execution = scope.execution;
    this.handoffs = new Set(scope.handoffRefs?.slice(-24).filter(ref => validRef(ref, 'handoffs')));
    for (const ref of scope.reviewRefs.slice(-2)) {
      if (validRef(ref, 'reviews')) this.reviews.set(ref, undefined);
    }
  }

  /** Called after a successful gateway read. An older read cannot replace a newer wave. */
  read(ref: string, body: string) {
    const kind = this.reviews.has(ref) ? 'review' : this.handoffs.has(ref) ? 'handoff'
      : ref.length <= 512 && /\.(?:md|markdown|txt|html?)$/i.test(ref) &&
          ref.split('/').every(part => /^[\p{L}\p{N}_-][\p{L}\p{N}\p{M}_. -]*$/u.test(part))
        ? 'workspace' : undefined;
    if (!kind) return;
    if (kind === 'review') this.reviews.set(ref, receipt(ref, body, 800));
    // Count successful returns by canonical path. No workspace/handoff text
    // or filenames enter the context. Eviction can only undercount rereads.
    const key = createHash('sha256').update(ref).digest('hex');
    this.retrievals[kind].reads++;
    if (this.seen.delete(key)) this.retrievals[kind].repeats++;
    this.seen.add(key);
    if (this.seen.size > 24) this.seen.delete(this.seen.values().next().value!);
  }

  /** An EXEC checklist can remain open long after an executor has handed off. */
  reconcileActivity(text: string) {
    if (this.execution?.().runningMilestones !== 0) return text;
    return text
      .replace(/(?:아직\s*|현재\s*)?실행\s*중\s*\(EXEC\)(?=입니다|이다|[.,\n]|$)/gu,
        '체크리스트상 EXEC이며 실행 중인 마일스톤은 없는 상태')
      .replace(/\b(is|are) (?:still |currently )?running\s*\(EXEC\)(?=[.,\n]|$)/gi,
        '$1 in checklist phase EXEC with no running milestone');
  }

  /** Reconcile a narrowly identified self-report even on the last tool round. */
  reconcileReads(text: string): string {
    const returned = (subjects: string, again: boolean) => subjects.split(/(?:,\s*(?:and )?| and |·)/i).every(part => {
      const kind = readKind(part.trim().replace(/^the /i, ''));
      return kind && (again ? this.retrievals[kind].repeats : this.retrievals[kind].reads) > 0;
    });
    return text.replace(deniedReadKo, (line, lead, subjects, again) =>
      returned(subjects, !!again)
        ? lead + '조회 기록상 도구가 관련 문서를 ' + (again ? '여러 차례 ' : '') +
          '반환했습니다. 내용 검증 여부는 별도 확인이 필요합니다'
        : line)
      .replace(deniedReadEn, (line, lead, again, subjects) =>
        returned(subjects, !!again)
          ? lead + 'The tools returned relevant documents' + (again ? ' more than once' : '') +
            '. Retrieval alone does not establish verification'
          : line);
  }

  /** Use this version only after a successful controller write. Preserve
   * unrelated limitations, including failure to produce a final report. */
  controllerCopy(text: string): string {
    const named = (name?: string) => !name || name === this.requestedRef || name === this.requestedRef?.split('/').at(-1);
    return text.replace(deniedFileKo, (line, lead, name) => named(name)
      ? lead + '컨트롤러가 이 답변을 보고서 사본으로 저장했습니다' : line)
      .replace(deniedFileEn, (line, lead, name) => named(name)
        ? lead + 'The controller saved a copy of this response' : line);
  }

  /** Called only after documents.write succeeds, including when a different report name was used. */
  saved(ref: string, body: string) {
    if (!validRef(ref, 'reports')) return;
    this.saves++;
    if (ref === this.requestedRef) this.requestedSaved = true;
    this.lastSave = receipt(ref, body, 1200);
  }

  get savedRef(): string | undefined {
    return this.lastSave?.ref;
  }

  get savedRefs(): string[] {
    const refs = this.savedRef ? [this.savedRef] : [];
    if (this.requestedSaved && this.requestedRef && this.requestedRef !== this.savedRef) refs.push(this.requestedRef);
    return refs;
  }

  /** Return as untrusted user data. Receipt hashes describe tool outcomes, not current disk contents. */
  context(): string {
    return 'REPORT_EVIDENCE\n' + JSON.stringify({
      requestedReportRef: this.requestedRef, requestedReportSaved: this.requestedSaved,
      observedSaves: this.saves, latestSavedReport: this.lastSave,
      reviewVerdict: this.verdict, reviewSummary: this.reviewSummary,
      execution: this.execution?.(),
      retrievals: this.retrievals,
      lastSubmissionRejection: this.rejection,
      currentReviewsInWaveOrder: Array.from(this.reviews, ([ref, observed]) => observed ?? { ref, read: false }),
    });
  }

  checkSubmission(summary: string, verdict: string) {
    this.rejection = this.conflict(summary, verdict);
    return this.rejection;
  }

  /** Reject a contradiction before acceptance, or keep the accepted summary over a conflicting follow-up. */
  conflict(summary: string, verdict?: string): string | undefined {
    if (this.reconcileActivity(summary) !== summary) {
      return 'EXEC is a checklist phase. No milestone is running. Check the current execution record.';
    }
    const plain = summary.normalize('NFKC').replace(/[*_\x60]/g, '').replace(/’/g, "'");
    const claimsPass = /^(?:[-•] )?(?:(?:final|current) (?:review )?verdict|(?:최종|현재)\s*(?:검토\s*)?판정)\s*[:=]\s*PASS\b/im;
    if (verdict?.trim().toUpperCase() === 'PASS' || claimsPass.test(plain)) {
      if (this.verdict !== 'PASS') {
        return 'The current independent review did not pass. Preserve its verdict and disclose the remaining gaps.';
      }
      if (this.targetsComplete?.() === false) return 'The original targets are incomplete or superseded. Report remaining gaps.';
    }
    if (this.lastSave?.bytes && (deniesReportSave(plain) || (this.requestedSaved && this.controllerCopy(summary) !== summary))) {
      return 'A report document was saved in this turn. Reconcile the latest saved report and review with the summary. A saved file does not establish completion.';
    }
    if (this.reconcileReads(summary) !== summary) {
      return 'The current retrieval records contradict an explicit read denial. Separate successful retrieval from verification.';
    }
    return undefined;
  }
}
