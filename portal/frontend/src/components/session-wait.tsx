'use client';

import type { SessionProblem } from '@/lib/api';
import { SESSION_WAIT } from '@/lib/session-wording';

/** Shown instead of the sign-in page when the session is still there but DCC could not ask who it belongs to. */
export function SessionWait({ problem }: { problem: SessionProblem }) {
  const text = SESSION_WAIT[problem];
  return (
    <main className="empty-state" style={{ minHeight: '100vh' }}>
      <div role="alert">
        <strong>{text.title}</strong>
        <p>{text.body}</p>
        <div style={{ marginTop: 20 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.location.reload()}
          >
            {SESSION_WAIT.retry}
          </button>
        </div>
      </div>
    </main>
  );
}
