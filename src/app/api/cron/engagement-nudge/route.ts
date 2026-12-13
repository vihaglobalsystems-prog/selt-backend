import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sendEngagementNudge } from '@/lib/email';
import { EMAIL_POLICY, recentlyEmailedUserIds } from '@/lib/emailLimits';

async function runEngagementNudge(req: NextRequest) {
  // Allow: correct CRON_SECRET header/param OR Netlify internal scheduler
  const cronSecret =
    req.headers.get('x-cron-secret') ||
    new URL(req.url).searchParams.get('secret');
  const isNetlifyCron = req.headers.get('x-netlify-cron') === '1';
  if (!isNetlifyCron && cronSecret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const now = new Date();
    const DAY = 24 * 60 * 60 * 1000;
    const startCutoff = new Date(now.getTime() - EMAIL_POLICY.NUDGE_START_AFTER_DAYS * DAY);
    const intervalCutoff = new Date(now.getTime() - EMAIL_POLICY.NUDGE_INTERVAL_DAYS * DAY);
    const recentlyEmailed = await recentlyEmailedUserIds(EMAIL_POLICY.MIN_DAYS_BETWEEN_MARKETING);

    // Users who:
    // 1. Signed up 8+ days ago (after the day 1/3/7 nurture emails)
    // 2. Have NOT paid (no active/trialing subscription)
    // 3. Have had fewer than 3 nudges ever, and none in the last 14 days
    const candidates = await prisma.user.findMany({
      where: {
        createdAt: { lte: startCutoff },
        subscriptions: { none: { status: { in: ['active', 'trialing', 'past_due'] } } },
      },
      include: {
        testResults: { select: { id: true } },
        userProfile: { select: { profile: true } },
        emailLogs: {
          where: { emailType: 'engagement_nudge' },
          select: { sentAt: true },
          orderBy: { sentAt: 'desc' },
        },
      },
    });

    let nudged = 0;
    let skipped = 0;

    for (const user of candidates) {
      // Skip if opted out of marketing emails
      const profile = (user.userProfile?.profile ?? {}) as Record<string, unknown>;
      if (profile.emailOptOut === true) { skipped++; continue; }

      // Skip if lifetime cap reached, nudged within the interval, or any
      // marketing email was sent very recently
      const last = user.emailLogs[0]?.sentAt;
      if (
        user.emailLogs.length >= EMAIL_POLICY.NUDGE_MAX_LIFETIME ||
        (last && last >= intervalCutoff) ||
        recentlyEmailed.has(user.id)
      ) {
        skipped++;
        continue;
      }

      const testsTaken = user.testResults.length;

      // Nudge users with 0 tests, 1 test, or 2 tests (payment CTA)
      // Skip users with 3+ tests who still haven't paid — they've had enough nudges
      if (testsTaken > 2) {
        skipped++;
        continue;
      }

      const success = await sendEngagementNudge(
        { id: user.id, email: user.email, name: user.name },
        testsTaken
      );

      if (success) nudged++;
    }

    return NextResponse.json({
      message: `Checked ${candidates.length} users, nudged ${nudged}, skipped ${skipped}`,
      nudged,
      skipped,
      total: candidates.length,
    });
  } catch (err: any) {
    console.error('Engagement nudge cron error:', err);
    return NextResponse.json({ error: 'Cron job failed' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return runEngagementNudge(req);
}

export async function POST(req: NextRequest) {
  return runEngagementNudge(req);
}
