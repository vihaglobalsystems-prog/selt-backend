import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours

function secret(): string {
  // Set ADMIN_SESSION_SECRET in Netlify (any long random string).
  // Falls back to CRON_SECRET so the portal works before it is set.
  const s = process.env.ADMIN_SESSION_SECRET || process.env.CRON_SECRET;
  if (!s) throw new Error('ADMIN_SESSION_SECRET is not configured');
  return s;
}

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

function sign(payload: string): string {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .filter(e => e.length > 0);
}

/** Create a signed, expiring session token for an admin email. */
export function createAdminSession(email: string): { token: string; expiresAt: number } {
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const payload = b64url(JSON.stringify({ email: email.toLowerCase(), exp: expiresAt }));
  return { token: `${payload}.${sign(payload)}`, expiresAt };
}

/** Verify a Google Sign-In ID token via Google's tokeninfo endpoint. */
export async function verifyGoogleIdToken(
  idToken: string
): Promise<{ email: string; name?: string; picture?: string } | null> {
  const clientId = process.env.GOOGLE_CLIENT_ID ||
    '632882354824-85ud62oabaot047csq46p0ika33rfgcv.apps.googleusercontent.com';
  try {
    const res = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
    );
    if (!res.ok) return null;
    const info: any = await res.json();
    if (info.aud !== clientId) return null;
    if (info.email_verified !== 'true' && info.email_verified !== true) return null;
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(info.iss)) return null;
    if (Number(info.exp) * 1000 < Date.now()) return null;
    return { email: String(info.email).toLowerCase(), name: info.name, picture: info.picture };
  } catch {
    return null;
  }
}

// Validate that the request carries a valid admin session token
// (Authorization: Bearer <token>) for an email on the ADMIN_EMAILS list.
export function validateAdmin(req: NextRequest): { valid: boolean; email?: string; error?: NextResponse } {
  const unauthorized = () => ({
    valid: false,
    error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
  });

  const header = req.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return unauthorized();

  try {
    const expected = sign(payload);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return unauthorized();

    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!data.email || !data.exp || data.exp < Date.now()) return unauthorized();

    if (!adminEmails().includes(String(data.email).toLowerCase())) {
      return { valid: false, error: NextResponse.json({ error: 'Forbidden: not an admin' }, { status: 403 }) };
    }
    return { valid: true, email: data.email };
  } catch {
    return unauthorized();
  }
}
