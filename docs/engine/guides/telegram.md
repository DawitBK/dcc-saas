# Telegram (no developer app: a bot)

**Status: written from the engine's code and Telegram's bot documentation. Not yet run with DCC.**
What DCC does: text up to 4096 characters; pictures, videos, **audio files and documents** (PDF, Word, Excel, PowerPoint) sent as files; to a channel or group the bot is in. DCC cannot read or moderate replies on Telegram.

## You need

- A Telegram account, and a **channel or group** the Group controls.
- The engine, running, with its administrator signed in.

## Steps

1. **Make the bot.** In Telegram talk to **@BotFather**: `/newbot`, a name, a username ending in `bot` (5 to 32 characters; it cannot be changed later, so choose it carefully). BotFather answers with a **token**. Treat it like a password: anyone who has it controls the bot, so do not paste it in a chat. If it leaks or is lost, send `/token` to BotFather for a new one.
2. **Give the token to the engine:** copy it, then `Get-Clipboard | node scripts/engine/engine-apps.mjs set TELEGRAM_TOKEN`; clear the clipboard; restart the engine (`docker compose -f compose.postiz.yml --env-file postiz.env up -d`).
3. **Put the bot in the channel as an administrator** (channel settings, Administrators, add the bot, allow it to post). The right that matters is the one Telegram names `can_post_messages` ("post messages"); a bot without it cannot post in a channel.
4. **Connect.** At the engine's computer: `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, Telegram, and follow what the engine shows (it names the bot and asks you to confirm the channel). Telegram's rules for finding a channel change: if the screen differs from this page, note it here.
5. **Link in DCC** (network Telegram), then publish a short text, then a picture, then a PDF: Telegram is the easiest network to prove files on.

## Limits

- **Files:** a bot may send files of any type up to **50 MB**, and a **picture up to 10 MB** (its width plus height must not exceed 10000). Audio sent as audio must be MP3 or M4A; video as video should be MP4 (other formats go as plain documents). Telegram says these limits may change.
- **Text:** 1 to 4096 characters per message (counted after formatting is read).
- **Several files:** Telegram's album takes 2 to 10 items. Documents can be grouped only with other documents, and audio only with other audio. DCC's engine sends documents one by one (this is the engine's behaviour, not checked here).
- **Speed:** no more than about 1 message per second in one chat, and no more than 20 messages per minute in a group. A channel is not named in Telegram's rule, so keep to one per second.
- **Where to post:** a public channel can be addressed by its `@username`; a private channel only by its numeric id, which starts with `-100`.

## Cost and time

No fee. About 20 minutes.

Checked 2026-12-12 against Telegram's official pages: [Bot API](https://core.telegram.org/bots/api) (sendMessage, sendPhoto, sendAudio, sendDocument, sendVideo, sendMediaGroup, "Sending files", ChatMemberAdministrator), [Bots FAQ](https://core.telegram.org/bots/faq) (50 MB, 20 MB, rate limits), [Bot features](https://core.telegram.org/bots/features) (BotFather, `/newbot`) and [Bot API dialog IDs](https://core.telegram.org/api/bots/ids) (the `-100` ids). Not run on the real network.
