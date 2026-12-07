import { Injectable } from '@nestjs/common';
import type {
  ApprovalDecision,
  ApprovalVerifier as ApprovalVerifierPort,
  PublishRequest,
} from '@dcc/engine-client';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import { systemCheckContext } from '../shared/tenant-scope';
import { usableApproval } from './approval-state';

/**
 * RLS context for a company-scoped system check, not a signed-in person: app.user_id is not read by
 * any policy this class touches (content_items/content_versions/content_version_targets/
 * approval_requests only use app_company_allowed(company_id)), so no real user needs to "own" it.
 */
const notApproved = (reason: string): ApprovalDecision => ({ ok: false, reason });

/**
 * H-04 part 3: implements the interface `GovernedEngine` calls before it will ever publish anything
 * (`portal/engine-client/src/governed.ts`). Given a publish request, answers "is THIS exact content
 * version approved for THIS exact channel?" from Harper's own tables - never trusts anything the
 * engine or the caller supplies beyond what is looked up here.
 *
 * An approval is good for 7 calendar days from the moment the request was settled as approved (Round 2, C1-07);
 * after that the version is refused here, whatever the request's stored state says.
 *
 * Deliberately conservative: an older version that was approved before a later edit does NOT verify,
 * even though its approval_requests row still says 'approved' (H-04 step 6: a new version needs a new
 * approval). Only the content item's CURRENT version can ever pass.
 */
@Injectable()
export class ContentApprovalVerifier implements ApprovalVerifierPort {
  constructor(private readonly tenant: TenantDb) {}

  /** `now` is the moment the check is made: only a test passes it (an approval lasts 7 days, see approval-state.ts). */
  async verify(request: PublishRequest, now: Date = new Date()): Promise<ApprovalDecision> {
    return this.tenant.run(systemCheckContext(request.companyId), async (trx) => {
      const item = await trx
        .selectFrom('content_items')
        .select(['id', 'company_id', 'current_version_id'])
        .where('id', '=', request.dccContentId)
        .where('company_id', '=', request.companyId)
        .executeTakeFirst();
      if (!item) return notApproved('Content item not found.');

      // A suspended or archived company publishes nothing, whatever was approved before.
      const company = await trx
        .selectFrom('companies')
        .select('status')
        .where('id', '=', request.companyId)
        .executeTakeFirst();
      if (!company || company.status !== 'active')
        return notApproved(`The company is ${company?.status ?? 'unknown'}.`);

      const version = await trx
        .selectFrom('content_versions')
        .select(['id'])
        .where('content_item_id', '=', item.id)
        .where('version_number', '=', request.approvalVersion)
        .executeTakeFirst();
      if (!version) return notApproved('That version does not exist.');

      if (item.current_version_id !== version.id)
        return notApproved('A newer version exists; this version is no longer current.');

      const account = await trx
        .selectFrom('social_accounts')
        .select(['id', 'status'])
        .where('engine_channel_id', '=', request.channelId)
        .where('company_id', '=', request.companyId)
        .executeTakeFirst();
      if (!account) return notApproved('Unknown channel.');
      // An account taken out of use must not receive posts, whatever was approved before.
      if (account.status === 'archived' || account.status === 'disconnected')
        return notApproved(`The account is ${account.status}.`);

      const target = await trx
        .selectFrom('content_version_targets')
        .select(['id'])
        .where('content_version_id', '=', version.id)
        .where('social_account_id', '=', account.id)
        .executeTakeFirst();
      if (!target) return notApproved("This channel is not one of the version's approved targets.");

      // A version can have several requests (an expired one, then a new one); one approved request that is
      // still inside its seven days is what counts.
      const approvals = await trx
        .selectFrom('approval_requests')
        .select(['id', 'status', 'valid_until', 'requested_at'])
        .where('content_version_id', '=', version.id)
        .execute();
      const approval = usableApproval(approvals, now);
      if (!approval.ok) return notApproved(approval.reason);

      return { ok: true };
    });
  }
}
