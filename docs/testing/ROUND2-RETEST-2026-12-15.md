# Round 2 retest: what changed since Round 1 (2026-12-15)

Owner: Dawit. Written in plain words for the whole team. About 45 minutes. **No programming is needed.** Use your own laptop and practice data, as in the team test guide (section "How to start", way A). The rules at the top of that guide apply: practice data only, write what you saw, one finding per note, never merge your own pull request.

**Why this round.** Round 1 found that the **Check with the engine** button looked broken, that a practice post was described in two contradicting ways, and that nobody could say which network had really been tried. All three are fixed, and one real network, Bluesky, has now been tried end to end by Dawit. You cannot test Bluesky yourself (it is Dawit's own account), so this round checks what you _can_ see.

## What to know before you start

- **Bluesky is the only real network that has been tried.** Facebook, Instagram, LinkedIn, YouTube, TikTok and X have not. On your laptop everything is the fake engine and the practice channels. Nothing is ever sent anywhere.
- **Two engines look different.** With the practice engine you see "practice" wording. The line "Tested on the live engine: Bluesky only" appears only where the real Postiz engine runs (Dawit's PC and the mirror). If you do not see it on your laptop, that is correct, not a finding.
- **Which role you use matters.** Make one ticket per role (see the guide): `publisher@example.test` as `publisher`, and `creator@example.test` as `content_creator`, both for company `examplecorp-coffee`. Use two different browsers or a private window for the second one.

## R1. "Check with the engine" (this was Round 1 test T3, step 40, still recorded as incomplete)

1. Sign in as the **creator**. Draft a post for the practice Facebook channel and send it for approval. Sign in as a **reviewer** and approve it (it cannot be the same person who wrote it).
2. As the **publisher**, open **Publishing** and publish it now. **Expect:** the post shows **Published** with a plain note that it was a practice post and was never sent to a network.
3. Still as the publisher, press **Check with the engine** on **Publishing**. **Expect:** it runs and answers "Nothing was waiting for an answer from the engine." (or "Checked N: ..." if something was waiting). The first answer is correct here: a post that already says Published is not waiting, so the button has nothing to settle.
4. Sign in as the **creator** and open **Calendar**. **Expect:** the **Check with the engine** button is greyed out, and when you hover over it, it says which roles may publish. On **Publishing** the creator sees "not available for your current role".
5. Write down: the role you used, the screen, and what the button did or said. **If the button is greyed out for the publisher, that is a finding.** Include the exact text you saw when you hovered over it.

## R2. A practice post is described one way only

1. Open the post from R1 and look at its **timeline** (the history of what happened to it).
2. **Expect:** the line says "The practice engine took this post. It was recorded but never sent to any network." **It must not say** the post "went out to the network" anywhere on the page.
3. **Finding if** you see both a practice wording and a "went out" wording for the same post.

## R3. What the engine page says each network can do

1. Open **Engine** (sign in as `group_admin` if your role cannot see it).
2. Find the row for **Bluesky**. **Expect** it to offer: Schedule, Read comments, Hide a comment, Block a person, Take a post down. It must **not** offer Delete a comment or Direct messages.
3. Find the rows for **Threads, Mastodon, Telegram, Pinterest and Discord**. **Expect** none of them to offer reading comments, hiding or taking a post down.
4. **Finding if** a network promises something its row cannot do, or the page and the Social accounts page disagree about a network.

## R4. Practice inbox: answer, hide, block, remove

On the practice channels (sample comments are already there).

1. As the **creator** or a **marketing manager**, open **Inbox**. Answer one comment. **Expect:** the reply is recorded and the comment shows as answered.
2. As the **creator**, hide one comment (a button, no reason asked). **Expect:** it is recorded. The creator must **not** see Delete or Block.
3. As the **marketing manager**, block one person and delete one comment. **Expect:** each asks for a reason of at least 5 characters, is recorded in the audit trail, and says plainly when the network offers no way.
4. As the **marketing manager**, remove a published practice post with a written reason of at least 10 characters. **Expect:** the post stays in the list as **Removed**, and the reason and your name are in the audit trail.
5. **Finding if** an action reports success without leaving a record, or a role that should not be able to do it can.

## R5. Words that must not mislead (read, do not click)

Open **Publishing**, **Engine**, **Social accounts** and **Security**. On each, find the line about the engine's state. **Finding if** any page says the engine is "verified", says every network is proven, or says nothing at all about what has been tried.

## How to report

Use the finding template at the end of the team test guide. One finding per note, with the role, the screen, the exact steps and the exact words you saw. Put the notes in a new file `docs/testing/results/2026-12-15-ROUND2-<your name>.md` on a branch and open a pull request (do not merge it yourself).

## For Dawit only: the mirror

The mirror was rebuilt and restarted on 2026-12-15. Sign in through the Group SSO and look at **Engine**: the Bluesky row, and the line "Tested on the live engine: Bluesky only". Real posts on the mirror go to your own Bluesky account, so each one needs your say-so.
