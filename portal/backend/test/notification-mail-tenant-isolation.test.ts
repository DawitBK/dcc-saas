import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/platform/database/database';
import { TenantDb } from '../src/platform/tenancy/tenant-db';
import { appUrl, ctx, ownerUrl, resetTestDatabase, seedFixture, type Fixture } from './helpers';

/**
 * Attack tests for `notification_mail` (premortem PM-01): another company's person can neither read nor write these
 * rows, connecting as the restricted application role; there is no way to delete one; and a mail belongs to exactly
 * one notification.
 */
describe('notification_mail: company isolation and grants', () => {
  let database: Database;
  let tenant: TenantDb;
  let f: Fixture;
  let notificationId: string;
  let mailId: string;

  const owner = async <T>(fn: (c: pg.Client) => Promise<T>): Promise<T> => {
    const c = new pg.Client({ connectionString: ownerUrl() });
    await c.connect();
    try {
      return await fn(c);
    } finally {
      await c.end();
    }
  };

  beforeAll(async () => {
    await resetTestDatabase();
    f = await seedFixture();
    await owner(async (c) => {
      notificationId = (
        await c.query(
          `insert into notifications (company_id, recipient_user_id, event_type, target_type, target_id, summary)
           values ($1, $2, 'content.submitted', 'content_item', gen_random_uuid(), 'Content was submitted for review.') returning id`,
          [f.companyA, f.users.adminA],
        )
      ).rows[0].id;
      mailId = (
        await c.query(
          `insert into notification_mail (company_id, notification_id, recipient_user_id, event_type, subject, body)
           values ($1, $2, $3, 'content.submitted', 'DCC: s', 'b') returning id`,
          [f.companyA, notificationId, f.users.adminA],
        )
      ).rows[0].id;
    });
    database = createDatabase(appUrl(), 1);
    tenant = new TenantDb(database);
  });
  afterAll(async () => {
    await database.close();
  });

  const asA = () => ctx(f.users.adminA, [], [f.companyA]);
  const asB = () => ctx(f.users.creatorB, [], [f.companyB]);

  it('with no tenant context nothing is visible (fails closed)', async () => {
    const { rows } = await database.pool.query(`select count(*)::int as n from notification_mail`);
    expect(rows[0].n).toBe(0);
  });

  it("company A's person sees the row; company B's person sees none", async () => {
    const count = (c: ReturnType<typeof ctx>) =>
      tenant.run(
        c,
        async (trx) => (await trx.selectFrom('notification_mail').selectAll().execute()).length,
      );
    expect(await count(asA())).toBe(1);
    expect(await count(asB())).toBe(0);
  });

  it("company B's person cannot change the row (zero rows) or insert one for company A", async () => {
    const changed = await tenant.run(asB(), (trx) =>
      trx
        .updateTable('notification_mail')
        .set({ status: 'sent', sent_at: new Date() })
        .where('id', '=', mailId)
        .executeTakeFirst(),
    );
    expect(changed.numUpdatedRows).toBe(0n);
    await expect(
      tenant.run(asB(), (trx) =>
        trx
          .insertInto('notification_mail')
          .values({
            company_id: f.companyA,
            notification_id: notificationId,
            recipient_user_id: f.users.adminA,
            event_type: 'content.submitted',
            subject: 'x',
            body: 'y',
          })
          .execute(),
      ),
    ).rejects.toThrow();
    const [row] = await owner(
      async (c) =>
        (await c.query(`select status from notification_mail where id = $1`, [mailId])).rows,
    );
    expect(row.status).toBe('pending');
  });

  it('there is no delete: the application role cannot remove a mail from the record', async () => {
    await expect(
      tenant.run(asA(), (trx) =>
        trx.deleteFrom('notification_mail').where('id', '=', mailId).execute(),
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it('a notification has at most one mail (the database says so)', async () => {
    await expect(
      owner((c) =>
        c.query(
          `insert into notification_mail (company_id, notification_id, recipient_user_id, event_type, subject, body)
           values ($1, $2, $3, 'content.submitted', 's', 'b')`,
          [f.companyA, notificationId, f.users.adminA],
        ),
      ),
    ).rejects.toThrow(/unique/i);
  });
});
