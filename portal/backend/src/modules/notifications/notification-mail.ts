import type { NotificationDto } from '@dcc/contracts';

/**
 * Premortem PM-01: the e-mail that mirrors an in-app notification, so that an approver who does not have DCC open is told
 * that something waits for them (or that their post was decided). This file is only the rules and the words; writing the
 * outbox rows is `NotificationsService`, sending them is `NotificationMailService` (the sweep job `notification-mail`).
 *
 * What is mailed is the notification's own short summary (it never carries a post's text) and a link. No address, token or
 * password is stored: the address is read from the person's account at send time.
 */

type EventType = NotificationDto['eventType'];

interface MailEvent {
  /** The start of the subject line. */
  subject: string;
  /** What the person is asked to do, in one sentence. */
  ask: string;
  /** The screen (an address segment of the web app) the link opens. */
  segment: string;
}

/**
 * The events that are mailed: someone must act, or learn how their work was decided. NOT mailed:
 *  - `incident.opened` / `incident.closed` / `incident.review_*`: incidents already alert by SMS, Teams and e-mail (alerts module);
 *  - `alert.delivery_failed`: it reports a failed mail, so mailing it could only repeat the failure.
 */
export const MAIL_EVENTS: Partial<Record<EventType, MailEvent>> = {
  'content.submitted': {
    subject: 'A post is waiting for your approval',
    ask: 'Open DCC and review it.',
    segment: 'approvals',
  },
  'approval.reminder': {
    subject: 'Reminder: a post is still waiting for your approval',
    ask: 'Open DCC and review it.',
    segment: 'approvals',
  },
  'approval.escalated': {
    subject: 'An approval has waited too long and was passed to you',
    ask: 'Open DCC and decide it.',
    segment: 'approvals',
  },
  'approval.expired': {
    subject: 'An approval request expired',
    ask: 'Open DCC to send it for approval again if it is still needed.',
    segment: 'approvals',
  },
  'approval.emergency': {
    subject: 'An emergency post needs your confirmation',
    ask: 'Open DCC and confirm or refuse it.',
    segment: 'approvals',
  },
  'approval.followup_due': {
    subject: 'An emergency post needs its follow-up',
    ask: 'Open DCC and complete the follow-up.',
    segment: 'approvals',
  },
  'content.approved': {
    subject: 'Your post was approved',
    ask: 'Open DCC to publish or schedule it.',
    segment: 'content',
  },
  'content.rejected': {
    subject: 'Your post was not approved',
    ask: 'Open DCC to read the reason and change it.',
    segment: 'content',
  },
  'content.reviewed': {
    subject: 'A reviewer commented on your post',
    ask: 'Open DCC to read the comment and change the post.',
    segment: 'content',
  },
  'publishing.frozen': {
    subject: 'Publishing was frozen',
    ask: 'Open DCC to see why. Nothing will be published until the freeze is lifted.',
    segment: 'publishing',
  },
  'incident.freeze_lift_requested': {
    subject: 'A request to lift a publishing freeze needs your decision',
    ask: 'Open DCC and decide it.',
    segment: 'publishing',
  },
  'incident.freeze_lifted': {
    subject: 'Publishing is possible again',
    ask: 'Open DCC to see what changed.',
    segment: 'publishing',
  },
  'engine.down': {
    subject: 'The publishing engine is not answering',
    ask: 'Open DCC to see the engine status, and ask IT to check the engine computer.',
    segment: 'engine',
  },
  'engine.recovered': {
    subject: 'The publishing engine answers again',
    ask: 'Open DCC and check Publishing for posts that did not go out.',
    segment: 'publishing',
  },
  'account.channel_lost': {
    subject: 'An account you own can no longer publish',
    ask: 'Open DCC to see which account, then ask an engine administrator to connect it again.',
    segment: 'social-accounts',
  },
  'publication.held': {
    subject: 'A scheduled post was cancelled: its network is not allowed yet',
    ask: 'Open DCC to see which post. It stays approved and can be scheduled again.',
    segment: 'publishing',
  },
  'inbox.assigned': {
    subject: 'A message was assigned to you',
    ask: 'Open DCC and answer it.',
    segment: 'inbox',
  },
  'inbox.escalated': {
    subject: 'A message in the inbox has waited too long',
    ask: 'Open DCC and answer it.',
    segment: 'inbox',
  },
  'inbox.reply_requested': {
    subject: 'A reply needs your approval',
    ask: 'Open DCC and approve or refuse the text.',
    segment: 'inbox',
  },
  'inbox.reply_decided': {
    subject: 'Your reply was decided',
    ask: 'Open DCC to see the decision.',
    segment: 'inbox',
  },
  'publication.removed': {
    subject: 'A published post was removed',
    ask: 'Open DCC to see who removed it and why.',
    segment: 'publishing',
  },
  'publication.correction_requested': {
    subject: 'A correction was requested on a published post',
    ask: 'Open DCC to see what is asked.',
    segment: 'publishing',
  },
};

type Env = Record<string, string | undefined>;

/**
 * Whether notifications are mailed at all. On by default; `DCC_NOTIFICATION_MAIL=false` switches it off. It also needs the
 * e-mail channel to be configured (DCC_SMTP_*): with no mail server nothing is queued, so nothing sits pending for ever.
 */
export const notificationMailOn = (env: Env = process.env): boolean =>
  (env.DCC_NOTIFICATION_MAIL ?? 'true').trim().toLowerCase() !== 'false';

/** The address of a screen: the full address when DCC knows its public address, otherwise the path. */
export const linkTo = (path: string, env: Env = process.env): string => {
  const origin = (env.DCC_WEB_ORIGIN ?? '').trim().replace(/\/+$/, '');
  const base = (env.DCC_WEB_BASE_PATH ?? '').trim();
  return `${origin}${base}${path}`;
};

/** The subject and text of the mail for one notification, or null when this kind of event is not mailed. */
export function composeNotificationMail(
  notification: {
    eventType: EventType;
    targetType: string;
    targetId: string;
    summary: string;
  },
  env: Env = process.env,
): { subject: string; body: string } | null {
  const event = MAIL_EVENTS[notification.eventType];
  if (!event) return null;
  const detail =
    notification.targetType === 'content_item' && event.segment === 'content'
      ? `/${event.segment}/${encodeURIComponent(notification.targetId)}`
      : `/${event.segment}`;
  const body = [
    notification.summary.trim(),
    '',
    event.ask,
    linkTo(detail, env),
    '',
    'You are told by e-mail because DCC asks you to act, or because your work was decided. Sign in with your Group account; DCC never asks for your password by e-mail.',
  ].join('\n');
  return { subject: `DCC: ${event.subject}`, body: body.slice(0, 4000) };
}
