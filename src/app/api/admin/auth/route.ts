import { NextRequest, NextResponse } from 'next/server';
import { adminEmails, createAdminSession, verifyGoogleIdToken } from '@/lib/admin';

// POST { credential } — Google ID token from Sign-In.
// The token is verified with Google; the email is never taken from the client.
export async function POST(req: NextRequest) {
  try {
    const { credential } = await req.json();
    if (!credential) {
      return NextResponse.json({ error: 'Credential required' }, { status: 400 });
    }

    const google = await verifyGoogleIdToken(credential);
    if (!google) {
      return NextResponse.json({ error: 'Invalid Google sign-in. Please try again.' }, { status: 401 });
    }

    if (!adminEmails().includes(google.email)) {
      return NextResponse.json({ error: 'Access denied. This email is not authorized.' }, { status: 403 });
    }

    const { token, expiresAt } = createAdminSession(google.email);
    return NextResponse.json({
      authenticated: true,
      email: google.email,
      name: google.name,
      picture: google.picture,
      token,
      expiresAt,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Auth failed' }, { status: 500 });
  }
}
