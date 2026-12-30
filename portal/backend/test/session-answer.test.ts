import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const browser = vi.hoisted(() => ({
  cookies: [{ name: 'dcc_sid', value: 'a-session' }],
  forwardedFor: null as string | null,
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => browser.cookies }),
  headers: async () => ({
    get: (name: string) => (name === 'x-forwarded-for' ? browser.forwardedFor : null),
  }),
}));

import { getSession } from '../../frontend/src/lib/api';
import { apiRequest } from '../../frontend/src/lib/browser-api';
import { SESSION_WAIT } from '../../frontend/src/lib/session-wording';

/**
 * Round 3 leftover (2026-12-24): above 300 calls a minute a signed-in person was shown the sign-in page, because every refusal of
 * `/api/me` was read as "signed out". Only a 401 is.
 */
describe('who is asking, when the API refuses to say', () => {
  const answer = (status: number, body: unknown = {}) =>
    vi.fn(async (_url: string, _init?: RequestInit) => Response.json(body, { status }));
  beforeEach(() => {
    browser.forwardedFor = null;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [401, null],
    [429, 'busy'],
    [500, 'unreachable'],
    [503, 'unreachable'],
  ])('an answer of %i means: %s', async (status, problem) => {
    vi.stubGlobal('fetch', answer(status));
    expect(await getSession()).toEqual({ me: null, problem });
  });

  it('an API that does not answer at all is not a sign-out either', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    expect(await getSession()).toEqual({ me: null, problem: 'unreachable' });
  });

  it('passes on the address the request came from, so one person’s calls do not count against everybody', async () => {
    const fetched = answer(200, { user: { id: 'u1' } });
    vi.stubGlobal('fetch', fetched);
    browser.forwardedFor = '203.0.113.9';
    expect(await getSession()).toEqual({ me: { user: { id: 'u1' } }, problem: null });
    expect(fetched.mock.calls[0]![1]!.headers).toEqual({
      cookie: 'dcc_sid=a-session',
      'x-forwarded-for': '203.0.113.9',
    });
  });

  it('the page says the person is still signed in and must wait', () => {
    expect(SESSION_WAIT.busy.body).toMatch(/still signed in.*Wait a minute/);
  });

  it('a button refused for the same reason says it in plain words and does not leave the page', async () => {
    const assign = vi.fn();
    vi.stubGlobal('window', { location: { assign } });
    vi.stubGlobal('fetch', answer(429, { message: 'ThrottlerException: Too Many Requests' }));
    const refused = apiRequest('/content-items');
    await expect(refused).rejects.toMatchObject({ status: 429 });
    await expect(refused).rejects.toThrow(/Too many requests in a short time.*Wait a minute/);
    expect(assign).not.toHaveBeenCalled();
  });
});
