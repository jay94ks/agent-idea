export type DataClassification = 'PUBLIC' | 'INTERNAL' | 'RESTRICTED' | 'SECRET';

export interface InfoPolicy {
  classification: DataClassification;
  allowedRecipients: string[]; // '*' or specific project/session/destination IDs
  allowedDestinations: string[]; // e.g. 'local', 'openai', 'mcp:server-1'
  retention: 'EPHEMERAL' | 'PROJECT' | 'AUDIT';
}

const CLASS_RANK: Record<DataClassification, number> = {
  PUBLIC: 0,
  INTERNAL: 1,
  RESTRICTED: 2,
  SECRET: 3,
};

/**
 * INV-11: Derivatives inherit the most restrictive classification and the intersection of allowed destinations/recipients.
 */
export function mergeInfoPolicies(policies: InfoPolicy[]): InfoPolicy {
  if (policies.length === 0) {
    return {
      classification: 'RESTRICTED',
      allowedRecipients: [],
      allowedDestinations: ['local'],
      retention: 'PROJECT',
    };
  }

  let maxClass: DataClassification = 'PUBLIC';
  let recipients: Set<string> | null = null;
  let destinations: Set<string> | null = null;
  let retention: InfoPolicy['retention'] = 'EPHEMERAL';

  for (const p of policies) {
    if (CLASS_RANK[p.classification] > CLASS_RANK[maxClass]) {
      maxClass = p.classification;
    }
    if (p.retention === 'AUDIT') retention = 'AUDIT';
    else if (p.retention === 'PROJECT' && retention === 'EPHEMERAL') retention = 'PROJECT';

    const rSet = new Set(p.allowedRecipients);
    if (recipients === null) {
      recipients = rSet;
    } else if (!rSet.has('*')) {
      const curRecipients: Set<string> = recipients;
      recipients = curRecipients.has('*')
        ? rSet
        : new Set([...curRecipients].filter((x) => rSet.has(x)));
    }

    const dSet = new Set(p.allowedDestinations);
    if (destinations === null) {
      destinations = dSet;
    } else if (!dSet.has('*')) {
      const curDestinations: Set<string> = destinations;
      destinations = curDestinations.has('*')
        ? dSet
        : new Set([...curDestinations].filter((x) => dSet.has(x)));
    }
  }

  return {
    classification: maxClass,
    allowedRecipients: [...(recipients ?? [])],
    allowedDestinations: [...(destinations ?? [])],
    retention,
  };
}

export function canDiscloseTo(
  policy: InfoPolicy | undefined,
  recipientId: string,
  destination: string,
): { allowed: boolean; reason?: string } {
  if (!policy) {
    return { allowed: false, reason: 'UNKNOWN_CLASSIFICATION_DENIES_DISCLOSURE' };
  }
  if (policy.classification === 'SECRET' && destination !== 'local') {
    return { allowed: false, reason: 'SECRET_CANNOT_LEAVE_LOCAL' };
  }
  const recOk =
    policy.allowedRecipients.includes('*') || policy.allowedRecipients.includes(recipientId);
  if (!recOk) {
    return { allowed: false, reason: `RECIPIENT_NOT_ALLOWED:${recipientId}` };
  }
  const destOk =
    policy.allowedDestinations.includes('*') || policy.allowedDestinations.includes(destination);
  if (!destOk) {
    return { allowed: false, reason: `DESTINATION_NOT_ALLOWED:${destination}` };
  }
  return { allowed: true };
}

export function redactSecrets(text: string): string {
  return text
    .replace(/(\b(?:x-api-key|(?:anthropic|openai|xai)_api_key)["']?[ \t]*[:=][ \t]*["']?)[a-zA-Z0-9._+/=-]+/gi, '$1[REDACTED_API_KEY]')
    .replace(/\bxai-[a-zA-Z0-9._~+/=-]+/gi, '[REDACTED_API_KEY]')
    .replace(/sk-(?:ant-[a-zA-Z0-9_-]+|[a-zA-Z0-9_-]{12,})/g, '[REDACTED_API_KEY]')
    .replace(/Bearer\s+[a-zA-Z0-9._~+\/=-]{12,}/gi, 'Bearer [REDACTED_TOKEN]');
}
