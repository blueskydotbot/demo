# A small Bluesky bot you can run yourself

[@demo.bluesky.bot](https://bsky.app/profile/demo.bluesky.bot) posts a few jokes
about writing software each day, with the occasional link to a guide or tool
on Bluesky.bot. This repository is a small JavaScript example of the same kind
of bot. It runs on Node.js and uses the AT Protocol client to publish posts and
link cards.

The live account is also a place to see what the Automation label and a
verified bot handle look like in practice. You can find it in the
[Bluesky.bot directory](https://bluesky.bot/bots/demo).

## Try it locally

With Node.js 22 or newer and npm installed, clone this repository and run the
preview.

```sh
git clone https://github.com/blueskydotbot/demo.git
cd demo
npm ci
npm start
```

The preview works offline and prints today's schedule in UTC along with the
text for each slot. Edit `posts.json` to make the bot your own. Each entry has
`text` and can include a `link` with a URL, title and description for a card.
The bot takes the entries in order and starts again after it has worked through
the list.

## Use your own bot account

Give your bot a short bio that says it's automated and turn on the Automation
label in its Bluesky profile. The [bot verification guide](https://bluesky.bot/docs/verify-a-bot)
walks through the profile and handle setup. Then create an app password in the
bot account's Bluesky settings. Leave direct message access disabled.

```sh
cp .env.example .env
```

Fill in `BLUESKY_HANDLE` and `BLUESKY_APP_PASSWORD` in the local `.env` file.
Leave `BLUESKY_SERVICE` at `https://bsky.social` for an account hosted by
Bluesky, or set it to the HTTPS address of your account's PDS. Git ignores
`.env` so the app password stays on your machine.

```sh
node --env-file=.env bot.mjs --publish
```

Use the preview to find today's next slot. The command above publishes one
post when run within 15 minutes of a slot. Running it again in the same slot
finds the existing post. Missed slots expire after 15 minutes. A post is the
only change the bot makes to the account.

## Schedule it

Run the same command every five minutes with a scheduler of your choice. On a
machine with cron, you can use the following line in your own crontab. Replace
the paths with your checkout and the Node.js executable on that machine.

```cron
*/5 * * * * cd /path/to/demo && /path/to/node --env-file=.env bot.mjs --publish
```

The bot picks three to five UTC slots each day, with three on Saturdays and
Sundays. Its schedule is in `bot.mjs`. Scheduling starts when you add the
command to your own scheduler. Run `npm test` to check the schedule and
posting logic locally with a simulated account.

If you'd like a starting point for a different kind of bot, try the
[TypeScript template](https://github.com/blueskydotbot/bot-template-typescript)
or the [Python template](https://github.com/blueskydotbot/bot-template-python).
The [bsbot CLI](https://github.com/blueskydotbot/cli) helps set up your handle and
check how your bot appears in the directory. This example uses the
[MIT No Attribution license](LICENSE).
