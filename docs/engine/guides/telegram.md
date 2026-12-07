# Telegram (no developer app: a bot)

**Status: written from the engine's code and Telegram's bot documentation. Not yet run with DCC.**
What DCC does: text up to 4096 characters; pictures, videos, **audio files and documents** (PDF, Word, Excel, PowerPoint) sent as files; to a channel or group the bot is in. DCC cannot read or moderate replies on Telegram.

## You need

- A Telegram account, and a **channel or group** the Group controls.
- The engine, running, with its administrator signed in.

## Steps

1. **Make the bot.** In Telegram talk to **@BotFather**: `/newbot`, a name, a username ending in `bot`. BotFather answers with a **token**. Treat it like a password: do not paste it in a chat.
2. **Give the token to the engine:** copy it, then `Get-Clipboard | node scripts/engine/engine-apps.mjs set TELEGRAM_TOKEN`; clear the clipboard; restart the engine (`docker compose -f compose.postiz.yml --env-file postiz.env up -d`).
3. **Put the bot in the channel as an administrator** (channel settings, Administrators, add the bot, allow it to post).
4. **Connect.** At the engine's computer: `http://localhost:4007`, DCC's organisation in the top bar, Add Channel, Telegram, and follow what the engine shows (it names the bot and asks you to confirm the channel). Telegram's rules for finding a channel change: if the screen differs from this page, note it here.
5. **Link in DCC** (network Telegram), then publish a short text, then a picture, then a PDF: Telegram is the easiest network to prove files on.

## Limits

Telegram's bot upload limit is 50 MB per file. A message with several files is sent as a group of up to 10; documents are sent separately because Telegram does not allow them in groups.

## Cost and time

No fee. About 20 minutes.
