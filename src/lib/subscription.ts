import { prisma } from './prisma';

export type SubscriptionStatus = {
  hasActiveSubscription: boolean;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  pastDue?: boolean;
};

const DAY = 24 * 60 * 60 * 1000;

// Access policy (tune here)
export const ACCESS_POLICY = {
  // Extra time after currentPeriodEnd before an "active" sub is treated as
  // expired. Covers webhook delay / Stripe's renewal processing window.
  PERIOD_END_BUFFER_DAYS: 2,
  // Failed-payment grace: keep access this long after the period end while
  // Stripe retries the card (status = past_due).
  PAST_DUE_GRACE_DAYS: 3,
};

export const ACCESS_STATUSES = ['active', 'trialing', 'past_due'];

type SubLike = {
  stripeSubscriptionId: string;
  status: string;
  currentPeriodEnd: Date | null;
};

/** Pure check: does this subscription grant access right now? */
export function hasAccessNow(sub: SubLike, now = new Date()): boolean {
  // Legacy one-time (lifetime) purchases never expire
  if (sub.stripeSubscriptionId.startsWith('onetime_') && sub.status === 'active') return true;

  const end = sub.currentPeriodEnd?.getTime() ?? null;

  if (sub.status === 'active' || sub.status === 'trialing') {
    if (end === null) return true;
    return end + ACCESS_POLICY.PERIOD_END_BUFFER_DAYS * DAY > now.getTime();
  }

  if (sub.status === 'past_due') {
    if (end === null) return false;
    return end + ACCESS_POLICY.PAST_DUE_GRACE_DAYS * DAY > now.getTime();
  }

  return false;
}

/** The newest subscription that currently grants access, or null. */
export async function getAccessSubscription(userId: string) {
  const subs = await prisma.subscription.findMany({
    where: { userId, status: { in: ACCESS_STATUSES } },
    orderBy: { createdAt: 'desc' },
  });
  return subs.find(s => hasAccessNow(s)) ?? null;
}

/**
 * Check if a user has access to premium content.
 * Call this from any API route to gate premium content.
 */
export async function checkSubscription(userId: string): Promise<SubscriptionStatus> {
  const subscription = await getAccessSubscription(userId);

  if (!subscription) {
    return {
      hasActiveSubscription: false,
      status: 'none',
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    };
  }

  return {
    hasActiveSubscription: true,
    status: subscription.status,
    currentPeriodEnd: subscription.currentPeriodEnd,
    cancelAtPeriodEnd: subscription.cancelAtPeriodEnd ?? false,
    pastDue: subscription.status === 'past_due',
  };
}
