/**
 * Template for strict boundary contracts and explicit discriminated results.
 * Adapt with Zod or equivalent runtime validator at untrusted boundaries.
 */
export type Result<T, E extends string = string> =
  | { ok: true; value: T }
  | { ok: false; error: E; detail?: string };

export interface CommandEnvelope<TPayload> {
  readonly schemaVersion: 1;
  readonly requestId: string;
  readonly actorId: string;
  readonly issuedAtMs: number;
  readonly payload: TPayload;
}

export function validatePositiveInt(raw: unknown, field: string): Result<number, 'INVALID_FIELD'> {
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw <= 0) {
    return { ok: false, error: 'INVALID_FIELD', detail: `${field} must be a positive integer` };
  }
  return { ok: true, value: raw };
}
