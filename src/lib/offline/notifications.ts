export type NotificationCandidateInput = {
  id?: string;
  source: string;
  amount: string;
  currency: "ARS" | "USD" | null;
  provider?: string;
  direction?: "expense" | "income" | "transfer" | "unknown";
  confidence?: "high" | "low";
  parseIssues?: string[];
  fingerprint?: string;
  occurredAt: string;
  rawText: string;
  merchant?: string;
  accountHint?: string;
};

export type NotificationCandidate = Omit<NotificationCandidateInput, "rawText"> & {
  id: string;
  rawText?: string;
  sources: string[];
  status: "needs_review" | "deferred" | "confirmed" | "ignored";
};

const DEDUPLICATION_WINDOW_MS = 60_000;

function normalize(value: string | undefined): string {
  return value?.trim().toLocaleLowerCase("es-AR") ?? "";
}

function isGooglePay(source: string): boolean {
  return /google\s*(pay|wallet)/i.test(source);
}

function isGalicia(source: string): boolean {
  return /galicia|banco\s*galicia/i.test(source);
}

function areRelatedProviders(first: string, second: string): boolean {
  return (
    (isGooglePay(first) && isGalicia(second)) ||
    (isGalicia(first) && isGooglePay(second))
  );
}

function canGroup(
  first: Omit<NotificationCandidateInput, "rawText">,
  second: Omit<NotificationCandidateInput, "rawText">,
): boolean {
  if (!first.currency || !second.currency || !first.amount || !second.amount || first.currency !== second.currency || first.amount !== second.amount) return false;
  if (first.direction && second.direction && first.direction !== second.direction) return false;
  if (normalize(first.source) === normalize(second.source)) {
    return Boolean((first.id && first.id === second.id) || (first.fingerprint && first.fingerprint === second.fingerprint));
  }

  const elapsed = Math.abs(
    new Date(first.occurredAt).getTime() - new Date(second.occurredAt).getTime(),
  );
  if (elapsed > DEDUPLICATION_WINDOW_MS) return false;

  const firstAccount = normalize(first.accountHint);
  const secondAccount = normalize(second.accountHint);
  if (firstAccount && firstAccount === secondAccount) return true;

  const firstMerchant = normalize(first.merchant);
  const secondMerchant = normalize(second.merchant);
  if (firstMerchant && firstMerchant === secondMerchant) return true;

  return areRelatedProviders(first.source, second.source);
}

export function groupNotificationCandidates(
  inputs: NotificationCandidateInput[],
): NotificationCandidate[] {
  const groups: NotificationCandidate[] = [];

  for (const [index, input] of inputs.entries()) {
    const group = groups.find((candidate) => canGroup(candidate, input));
    if (!group) {
      groups.push({
        ...input,
        id: input.id ?? `notification-${index}`,
        sources: [input.source],
        status: "needs_review",
      });
      continue;
    }

    if (!group.sources.includes(input.source)) group.sources.push(input.source);
    if (!group.merchant && input.merchant) group.merchant = input.merchant;
    if (!group.accountHint && input.accountHint) group.accountHint = input.accountHint;
    group.rawText = `${group.rawText}\n${input.rawText}`;
  }

  return groups.sort(
    (first, second) =>
      new Date(second.occurredAt).getTime() - new Date(first.occurredAt).getTime(),
  );
}
