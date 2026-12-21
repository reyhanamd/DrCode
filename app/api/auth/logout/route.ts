import { NextRequest, NextResponse } from 'next/server';
import {
  SESSION_COOKIE_NAME,
  deleteSessionToken,
  isAllowedRequestOrigin,
} from '@/lib/oauth';

export async function POST(request: NextRequest) {
  if (!isAllowedRequestOrigin(request.headers.get('origin') ?? undefined)) {
    return NextResponse.json({ error: 'Forbidden origin' }, { status: 403 });
  }

  const sessionId = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  deleteSessionToken(sessionId);

  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/',
    maxAge: 0,
  });
  return response;
}
