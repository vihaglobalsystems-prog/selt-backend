import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { stripe } from '@/lib/stripe';

// Nightly safety net: reconciles subscription status with Stripe so a missed
// webhook can never leave a lapsed subscriber with access (or a paying one
// without). Only touches real Stripe subscriptions (not onetime_/manual_).
async function runSync(req: NextRequest) {
  const cronSecret =
    req.headers.get('x-cron-secret') ||
    new URL(req.url).searchParams.get('secret');
  const isNetlifyCron = req.headers.get('x-netlify-cron') === '1';
  if (!isNetlifyCron && cronSecret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Subscriptions that look live but whose period has ended (stale), or
    // that are past_due and need re-checking.
    const candidates = await prisma.subscription.findMany({
      where: {
        status: { in: ['active', 'trialing', 'past_due'] },
        NOT: [
          { stripeSubscriptionId: { startsWith: 'onetime_' } },
          { stripeSubscriptionId: { startsWith: 'manual_' } },
        ],
        OR: [
          { currentPeriodEnd: { lt: oneDayAgo } },
          { status: 'past_due' },
        ],
      },
    });

    let updated = 0, canceled = 0, errors = 0;

    for (const sub of candidates) {
      try {
        const fresh = await stripe.subscriptions.retrieve(sub.stripeSubscriptionId);
        await prisma.subscription.update({
          where: { id: sub.id },
          data: {
            status: fresh.status,
            currentPeriodStart: new Date(fresh.current_period_start * 1000),
            currentPeriodEnd: new Date(fresh.current_period_end * 1000),
            cancelAtPeriodEnd: fresh.cancel_at_period_end,
            updatedAt: new Date(),
          },
        });
        if (fresh.status !== sub.status) updated++;
      } catch (err: any) {
        if (err?.statusCode === 404 || err?.code === 'resource_missing') {
          // Gone from Stripe — treat as cancelled
          await prisma.subscription.update({
            where: { id: sub.id },
            data: { status: 'canceled', cancelAtPeriodEnd: false, updatedAt: new Date() },
          });
          canceled++;
        } else {
          errors++;
          console.error('sync-subscriptions error for', sub.stripeSubscriptionId, err?.message);
        }
      }
    }

    return NextResponse.json({
      message: `Checked ${candidates.length}, status changed ${updated}, cancelled ${canceled}, errors ${errors}`,
      checked: candidates.length, updated, canceled, errors,
    });
  } catch (err: any) {
    console.error('sync-subscriptions cron error:', err);
    return NextResponse.json({ error: 'Cron job failed' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) { return runSync(req); }
export async function POST(req: NextRequest) { return runSync(req); }
