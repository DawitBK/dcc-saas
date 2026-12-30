import { cookies, headers } from 'next/headers';
import type { MeResponse } from '@dcc/contracts';

const API = process.env.DCC_API_INTERNAL_URL ?? 'http://127.0.0.1:7716';

/** Why DCC cannot say who is asking: too many calls in a short time, or the API does not answer. Not the same as signed out. */
export type SessionProblem = 'busy' | 'unreachable';
export type SessionAnswer =
  { me: MeResponse; problem: null } | { me: null; problem: SessionProblem | null };

/**
 * Server-side: ask the API who the browser's session belongs to, forwarding the cookie and the address the browser's request came
 * from (the API limits calls per address; without it every page load of every person counts against this server).
 * Only a 401 means signed out (`me` and `problem` both null). The API is the authority; the web app never decodes a token.
 */
export async function getSession(): Promise<SessionAnswer> {
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  if (!cookieHeader) return { me: null, problem: null };
  const from = (await headers()).get('x-forwarded-for');
  try {
    const res = await fetch(`${API}/api/me`, {
      headers: { cookie: cookieHeader, ...(from && { 'x-forwarded-for': from }) },
      cache: 'no-store',
    });
    if (res.ok) return { me: (await res.json()) as MeResponse, problem: null };
    if (res.status === 401) return { me: null, problem: null };
    return { me: null, problem: res.status === 429 ? 'busy' : 'unreachable' };
  } catch {
    return { me: null, problem: 'unreachable' };
  }
}
