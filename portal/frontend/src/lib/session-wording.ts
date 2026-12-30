/** What a signed-in person reads when DCC limits the calls or its API does not answer. Neither ends the session. */
export const SESSION_WAIT = {
  busy: {
    title: 'Too many requests in a short time',
    body: 'DCC limits how many requests it takes in a minute. You are still signed in. Wait a minute, then try again.',
  },
  unreachable: {
    title: 'DCC is not answering right now',
    body: 'This does not end your session. Try again in a minute; if it keeps happening, tell the DCC team.',
  },
  retry: 'Try again',
};

/** The same message for a button or a list that was refused while the page stays open. */
export const TOO_MANY_REQUESTS =
  'Too many requests in a short time. Nothing was changed. Wait a minute, then try again.';
