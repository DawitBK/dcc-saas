# Bluesky (no developer app): the first account to connect

**Status: run end to end on 2026-11-30 and 2026-12-01 on a developer PC** (a real text post, a real picture). A video was refused by Bluesky until the account's e-mail is verified (step 1).
What DCC does with it: text up to 300 characters (Bluesky counts graphemes, so an emoji or a letter with an accent counts as one), up to 4 pictures or one video (a post carries pictures or a video, not both). DCC reads and answers replies on Bluesky, can hide a reply (Bluesky's own hidden replies) and block a person, and can take a post down. Bluesky does not let an account delete other people's replies, and the engine does not read Bluesky direct messages; a person does those on bsky.app.

## You need

- A Bluesky account for the Group (free, at bsky.app). The person who owns it, and a phone or e-mail for its verification.
- The engine running, and its administrator signed in.

## Steps

1. **Verify the account's e-mail.** bsky.app, Settings, Account, Email: verify it with the code Bluesky sends. Without it, pictures and text work but **videos are refused** ("unconfirmed_email", seen 2026-12-01).
2. **Make an app password.** Settings, Privacy and security, App passwords, Add App Password. Name it `DCC`. **Leave "Allow access to direct messages" off:** DCC only posts. Copy the password it shows (it looks like `xxxx-xxxx-xxxx-xxxx`): **Bluesky shows it once.** It is not your Bluesky password, and you can delete it any time (that cuts DCC off from the account).
3. **Add the channel in the engine.** Open `http://localhost:4007` on the engine's computer, sign in as the engine administrator, and **check the organisation in the top bar** is the one that owns DCC's API key. Add Channel, Bluesky. In the box:
   - Service: `https://bsky.social` (leave it)
   - **Identifier: the account's handle, for example `dawitbk.bsky.social`**, in lowercase, without `@`. **Not** the app password's name (a mistake made on 2026-11-30: `DCC1` is only a label and gives "Invalid credentials"). The account's e-mail address also works.
   - Password: the app password from step 2.
     Connect. The channel appears with the account's name.
4. **Link it in DCC.** Social accounts, Register account: Company, Network = Bluesky, Display name, Handle (the same handle), Brand (optional), **Owner = a person other than the platform owner** (the platform owner is in no people list by design), Backup administrator (optional now). Open the new account, "Link to the engine", choose the channel.
5. **First post.** Create content: company, category "Routine post" (one approver is enough), the account, a short text under 300 characters. Send for review. A **second person** approves it (nobody approves their own writing). The writer or a publisher publishes ("Publish now").
6. **Check.** DCC says "The engine has the post and is sending it", then within about a minute the publication page says Published with a link; open `bsky.app/profile/<handle>` and the post is there. If it fails, the publication page shows the engine's own reason.

## When it does not work

| What you see                                                   | Cause                                                                                                               | Fix                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| "Invalid credentials" when adding the channel                  | Wrong identifier (the app password's name instead of the handle), or the normal password instead of an app password | Use the handle and a new app password                              |
| The channel is in the engine but DCC does not list it          | It was added under another engine organisation                                                                      | Switch the engine's top-bar organisation to DCC's and add it again |
| "Bluesky's video service refused the video: unconfirmed_email" | The account's e-mail is not verified                                                                                | Step 1                                                             |
| "Blocked IP" in an older engine                                | Engine older than the 2026-12-01 fix                                                                                | Run the image named in `ENGINE-PIN`                                |
| Published in DCC but not on Bluesky                            | Only possible with a DCC older than 2026-12-01                                                                      | Update DCC: it now waits for the engine's own answer               |
| Several failed attempts then "fetch failed"                    | The laptop lost its internet for a moment                                                                           | Wait; publish again                                                |

## Limits (Bluesky's own)

- **Text:** 300 graphemes.
- **Pictures:** up to 4 in the classic picture post that DCC sends (Bluesky's app now also has a gallery of up to 10, which DCC does not use). The Bluesky app limits one picture to 2,000,000 bytes (about 2 MB). A larger picture may be refused; shrink it first.
- **Video:** up to 10 minutes and 300 MB (both raised in 2026; the size was 100 MB before June), and **the account's e-mail must be verified** (step 1). In 2024 Bluesky also set a daily cap of 25 videos or 10 GB per account; it said it might change that.
- **Documents and audio files:** Bluesky has no such attachment. DCC refuses them for Bluesky before sending.

Checked 2026-12-12 against Bluesky's own sources: [Bluesky app code, limits](https://github.com/bluesky-social/social-app/blob/main/src/lib/constants.ts) (300 graphemes, 2,000,000 bytes per picture, 10 minutes, 300 MB) and [composer](https://github.com/bluesky-social/social-app/blob/main/src/view/com/composer/state/composer.ts) (4 pictures, 10 in a gallery, pictures and video exclusive); the announcements by [@bsky.app on 2026-08-25 (10-minute video)](https://bsky.app/profile/bsky.app/post/3mtwf7gxkwc2r) and [on 2026-06-04 (300 MB)](https://bsky.app/profile/bsky.app/post/3mni6hmaff22u); [Bluesky's video announcement of 2024-09-11](https://bsky.social/about/blog/09-11-2024-video) (verified e-mail, daily cap); [@bsky.app on 2024-05-27](https://bsky.app/profile/bsky.app/post/3ktikspd7wi24) (app passwords can be given "Access to DMs"); [Posting via the Bluesky API](https://atproto.com/blog/create-post) (log in with the handle and an app password at `bsky.social`).

## After the demo

Delete the app password in Bluesky (Settings, App passwords) if the account is not going to be used, or keep it for the Group's real account. A password pasted into a chat or an e-mail must be deleted and replaced.
