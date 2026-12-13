import { prisma } from './prisma';

// Central email-frequency policy. Tune here, not in each cron.
export const EMAIL_POLICY = {
  // No two marketing emails (nurture/nudge/win-back) within this many days
  MIN_DAYS_BETWEEN_MARKETING: 3,
  // Engagement nudges start only after the 7-day nurture sequence has finished
  NUDGE_START_AFTER_DAYS: 8,
  NUDGE_INTERVAL_DAYS: 14,
  NUDGE_MAX_LIFETIME: 3,
  // Win-back: at most once per this many days
  WINBACK_INTERVAL_DAYS: 90,
  // Win-back / nudge wait this long after any other marketing email
  WINBACK_QUIET_DAYS: 14,
};

export const MARKETING_TYPES = [
  'engagement_nudge',
  'nurture_day1',
  'nurture_day3',
  'nurture_day7',
  'win_back',
];

/** User IDs that received any marketing email in the last `days` days. */
export async function recentlyEmailedUserIds(
  days: number,
  types: string[] = MARKETING_TYPES,
): Promise<Set<string>> {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const logs = await prisma.emailLog.findMany({
    where: { emailType: { in: types }, sentAt: { gte: since } },
    select: { userId: true },
    distinct: ['userId'],
  });
  return new Set(logs.map(l => l.userId).filter((id): id is string => !!id));
}
