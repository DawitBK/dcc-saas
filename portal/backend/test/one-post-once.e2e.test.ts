import { FakeEngine, type EnginePost } from '@dcc/engine-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SweepService } from '../src/modules/working-hours/sweep.service';
import { startHarness, type Harness } from './replies-harness';

/**
 * One approved post goes out once. The engine's delete answers OK whatever became of the post: for one that already went out it only
 * drops the engine's own record. DCC used to believe that answer, call the post "cancelled" and free its key, so the same version could
 * be sent a second time while the first was public and could no longer be taken down through DCC.
 */
class Engine extends FakeEngine {
  silent = false;
  override async listPosts(range: { from: Date; to: Date }): Promise<EnginePost[]> {
    if (this.silent) throw new Error('engine unavailable');
    return super.listPosts(range);
  }
}

const HOUR = 3_600_000;

describe('one approved post goes out once', () => {
  let h: Harness;
  const engine = new Engine();

  beforeAll(async () => {
    h = await startHarness({ engine });
  });
  afterAll(() => h.stop());
  beforeEach(() => {
    engine.silent = false;
  });

  const approved = async (text: string) => {
    const item = await h.json(
      await h.send('POST', '/api/content-items', 'writerA', {
        companyId: h.f.companyA,
        body: text,
        targetAccountIds: [h.f.accountA],
      }),
    );
    const request = await h.json(
      await h.send('POST', `/api/content-items/${item.id}/submit`, 'writerA'),
    );
    await h.send('POST', `/api/approval-requests/${request.id}/approve`, 'mgrA', {});
    return (hours?: number) =>
      h.send('POST', `/api/content-items/${item.id}/publish`, 'execA', {
        socialAccountId: h.f.accountA,
        ...(hours && { scheduledAt: new Date(Date.now() + hours * HOUR).toISOString() }),
      });
  };
  const scheduled = async (text: string) => {
    const publish = await approved(text);
    const row = await h.json(await publish(48));
    expect(row.status).toBe('scheduled');
    return { publish, row, id: row.id as string };
  };
  const cancel = (id: string) => h.send('POST', `/api/publications/${id}/cancel`, 'execA');
  const stored = async (id: string) =>
    (await h.query(`select status, scheduled_at, error from publications where id = $1`, [id]))[0];
  /** The engine sent it at its time; DCC has not asked yet. */
  const engineSent = (operationId: string) =>
    Object.assign(engine.posts.get(operationId)!, { state: 'published' });

  it('a post the engine already sent is not "cancelled", stays in the engine and is not sent again', async () => {
    const { publish, row, id } = await scheduled('Sent a moment ago.');
    engineSent(row.engineOperationId);
    const sent = engine.published.length;

    const answer = await cancel(id);
    expect(answer.status).toBe(409);
    expect((await h.json(answer)).message).toMatch(/already.*(gone|went) out/i);
    expect(engine.posts.has(row.engineOperationId)).toBe(true);

    await publish();
    expect(engine.published).toHaveLength(sent);
    await h.app.get(SweepService).runOnce();
    expect((await stored(id)).status).toBe('published');
  });

  it('nor is one whose time has come: it may be on its way', async () => {
    const { row, id } = await scheduled('Due this very second.');
    await h.query(
      `update publications set scheduled_at = now() - interval '2 seconds' where id = $1`,
      [id],
    );
    expect((await cancel(id)).status).toBe(409);
    expect(engine.posts.has(row.engineOperationId)).toBe(true);
    expect((await stored(id)).status).toBe('scheduled');
    // The engine answers that it no longer holds the post at all: it will not send it, so the record can be closed.
    engine.posts.delete(row.engineOperationId);
    expect((await cancel(id)).status).toBe(200);
  });

  it('when the engine does not answer, nothing is called cancelled', async () => {
    const { id } = await scheduled('The engine is silent.');
    engine.silent = true;
    expect((await cancel(id)).status).toBe(502);
    expect((await stored(id)).status).toBe('scheduled');
    engine.silent = false;
    expect((await cancel(id)).status).toBe(200);
  });

  it('a freeze cancels what still waits and leaves alone what went out, saying so', async () => {
    const out = await scheduled('Went out just before the freeze.');
    const waiting = await scheduled('Still waiting at the freeze.');
    engineSent(out.row.engineOperationId);
    const answer = await h.send('POST', '/api/publishing-freezes', 'adminA', {
      companyId: h.f.companyA,
    });
    expect(answer.status).toBe(201);
    const freeze = await h.json(answer);
    try {
      expect((await stored(waiting.id)).status).toBe('cancelled');
      expect((await stored(out.id)).status).toBe('scheduled');
      expect(engine.posts.has(out.row.engineOperationId)).toBe(true);
      expect(freeze.scheduledNotCancelled).toBeGreaterThanOrEqual(1);
    } finally {
      // Lifting asks for a fresh sign-in, which is not what this test is about.
      await h.query(`delete from publishing_freezes where id = $1`, [freeze.id]);
    }
    await h.app.get(SweepService).runOnce();
    expect((await stored(out.id)).status).toBe('published');
  });

  it('asking again for a post that is out changes nothing, whether for now or for later', async () => {
    const publish = await approved('Published, then asked for again.');
    const first = await h.json(await publish());
    expect(first.status).toBe('published');
    const sent = engine.published.length;
    for (const hours of [undefined, 48]) {
      const again = await h.json(await publish(hours));
      expect(again).toMatchObject({ id: first.id, status: 'published' });
    }
    expect(engine.published).toHaveLength(sent);
    expect((await cancel(first.id)).status).toBe(409);
  });

  it('a waiting post keeps its time: another time is refused, "now" does not hide it from Cancel', async () => {
    const { publish, row, id } = await scheduled('Planned once.');
    const other = await publish(72);
    expect(other.status).toBe(409);
    expect((await h.json(other)).message).toMatch(/cancel it first/i);
    expect((await publish()).status).toBe(409);
    expect((await stored(id)).scheduled_at.toISOString()).toBe(row.scheduledAt);
    expect((await cancel(id)).status).toBe(200);
  });

  it('cancelled and scheduled again: DCC shows the new time, not the old one', async () => {
    const { publish, id } = await scheduled('Moved to another day.');
    expect((await cancel(id)).status).toBe(200);
    const again = await h.json(await publish(72));
    expect(again.id).toBe(id);
    expect(new Date(again.scheduledAt).getTime()).toBeGreaterThan(Date.now() + 71 * HOUR);
    expect((await cancel(id)).status).toBe(200);
    const now = await h.json(await publish());
    expect(now).toMatchObject({ status: 'published', scheduledAt: null });
  });

  it('two clicks at the same moment reach the engine once', async () => {
    const publish = await approved('Double click.');
    const sent = engine.published.length;
    const answers = await Promise.all([publish(), publish(), publish()]);
    expect(engine.published).toHaveLength(sent + 1);
    for (const answer of answers) expect([201, 409]).toContain(answer.status);
  });
});
