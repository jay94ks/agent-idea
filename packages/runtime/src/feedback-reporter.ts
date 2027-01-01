import type {
  DeliveryLevel,
  FeedbackRecord,
  ReportRecord,
  ReviewItem,
  ReviewVerdict,
} from '@agent-idea/contracts';

export class FeedbackAndReportingEngine {
  private reports = new Map<string, ReportRecord>();
  private feedbacks = new Map<string, FeedbackRecord>();
  private reviewItems = new Map<string, ReviewItem>();
  private publishedKeys = new Set<string>();

  registerReviewItem(item: ReviewItem): void {
    this.reviewItems.set(item.id, item);
  }

  recordFeedback(feedback: FeedbackRecord): void {
    this.feedbacks.set(feedback.id, { ...feedback });
  }

  resolveReviewItem(
    reviewItemId: string,
    decision: 'APPROVED' | 'CHANGES_REQUESTED',
    targetGeneration: number,
    feedbackId: string,
  ): { ok: boolean; reason?: string } {
    const item = this.reviewItems.get(reviewItemId);
    if (!item) return { ok: false, reason: 'REVIEW_ITEM_NOT_FOUND' };
    if (item.target.generation !== targetGeneration) {
      item.state = 'SUPERSEDED';
      return { ok: false, reason: 'STALE_REVIEW_ITEM_GENERATION' };
    }
    item.state = decision;
    item.decisionFeedbackId = feedbackId;
    return { ok: true };
  }

  /**
   * INV-12: No false completion. Final publication requires current target generations,
   * no open REQUIRED review items, PASS verdict, and matching delivery level.
   */
  publishReport(
    report: ReportRecord,
    publicationKey: string,
    verdicts: ReviewVerdict[],
    requiredDeliveryLevel: DeliveryLevel,
    currentChecklistGenerations: Record<string, number>,
  ): { published: boolean; deduplicated?: boolean; reason?: string } {
    if (this.publishedKeys.has(publicationKey)) {
      return { published: true, deduplicated: true };
    }

    if (report.kind === 'FINAL') {
      // Check current target generations
      for (const target of report.targets) {
        const currentGen = currentChecklistGenerations[target.checklistId];
        if (currentGen === undefined || currentGen !== target.generation) {
          return { published: false, reason: `STALE_REPORT_GENERATION:${target.checklistId}` };
        }
      }

      // Check open REQUIRED review items
      for (const itemId of report.reviewItemIds) {
        const item = this.reviewItems.get(itemId);
        if (item && item.mode === 'REQUIRED' && item.state === 'OPEN') {
          return { published: false, reason: `OPEN_REQUIRED_REVIEW_GATE:${itemId}` };
        }
      }

      // Check independent PASS verdict
      const hasPass = verdicts.some((v) => v.verdict === 'PASS');
      if (!hasPass) {
        return { published: false, reason: 'MISSING_PASS_VERDICT' };
      }

      // Check delivery level
      const rank: Record<DeliveryLevel, number> = {
        INTERNALLY_VERIFIED: 1,
        DELIVERABLE_READY: 2,
        APPLIED_TO_TARGET: 3,
      };
      if (rank[report.deliveryLevel] < rank[requiredDeliveryLevel]) {
        return {
          published: false,
          reason: `DELIVERY_LEVEL_INSUFFICIENT:${report.deliveryLevel}<${requiredDeliveryLevel}`,
        };
      }
    }

    this.publishedKeys.add(publicationKey);
    this.reports.set(report.id, { ...report });
    return { published: true };
  }

  getReport(id: string): ReportRecord | undefined {
    return this.reports.get(id);
  }
}
