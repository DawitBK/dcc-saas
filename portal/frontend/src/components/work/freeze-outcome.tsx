'use client';

import type { FreezeWithLiftDto } from '@dcc/contracts';
import { Dialog, DialogActions } from '@/components/dialog';
import { Callout } from '@/components/kit/parts';

const TEXT = {
  title: 'Publishing frozen',
  nothing: 'Publishing is frozen. No post was scheduled, so none had to be cancelled.',
  cancelled: (count: number) =>
    count === 1
      ? 'Publishing is frozen. 1 scheduled post was cancelled and will not go out. Schedule it again after the freeze is lifted.'
      : `Publishing is frozen. ${count} scheduled posts were cancelled and will not go out. Schedule them again after the freeze is lifted.`,
  warnTitle: (count: number) =>
    count === 1
      ? '1 scheduled post could not be cancelled'
      : `${count} scheduled posts could not be cancelled`,
  warnBody:
    'Publishing is frozen, but these posts could not be cancelled: the engine did not confirm it, or their time had already come. They may go out, or be out already. Open Publishing, then Scheduled, and check them with the engine now. Each one is recorded in the audit trail.',
  close: 'Close',
};

/** What a new freeze did to the posts that were already scheduled, from the answer of `POST /api/publishing-freezes`. */
export function freezeOutcome(freeze: Partial<FreezeWithLiftDto> | undefined): {
  message: string;
  notCancelled: number;
} {
  const cancelled = freeze?.scheduledCancelled ?? 0;
  const notCancelled = freeze?.scheduledNotCancelled ?? 0;
  return {
    message: cancelled > 0 ? TEXT.cancelled(cancelled) : TEXT.nothing,
    notCancelled,
  };
}

/**
 * Shown instead of a toast when the engine refused to cancel some scheduled posts: a toast would disappear, and this is
 * the one thing a person freezing in an emergency must not miss.
 */
export function FreezeNotCancelledDialog({
  count,
  message,
  onClose,
}: {
  count: number;
  message: string;
  onClose: () => void;
}) {
  return (
    <Dialog title={TEXT.title} description={message} onClose={onClose}>
      <Callout tone="warn" title={TEXT.warnTitle(count)}>
        {TEXT.warnBody}
      </Callout>
      <DialogActions>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {TEXT.close}
        </button>
      </DialogActions>
    </Dialog>
  );
}
