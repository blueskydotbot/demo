import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@atproto/lex-client";
import { PasswordSession } from "@atproto/lex-password-session";

const postsFile = new URL("./posts.json", import.meta.url);
const posts = JSON.parse(readFileSync(postsFile, "utf8"));
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const SUNDAY = Date.UTC(1970, 0, 4);
const POST_WINDOW = 15 * MINUTE;
const COLLECTION = "app.bsky.feed.post";
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });
const POSTS_PER_DAY = [3, 5, 4, 5, 4, 5, 3];
const POSTS_PER_WEEK = POSTS_PER_DAY.reduce((total, count) => total + count, 0);
const TIMES = {
  3: ["08:10", "14:40", "19:50"],
  4: ["06:20", "10:30", "15:10", "20:00"],
  5: ["06:00", "09:00", "12:30", "15:30", "19:30"],
};

class SetupError extends Error {}

function httpsUrl(value) {
  if (typeof value !== "string" || !URL.canParse(value)) return null;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password ? url : null;
}

export function planDay(now, entries = posts) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new SetupError("Add at least one post to posts.json.");
  }
  const date = now.toISOString().slice(0, 10);
  const midnight = Date.parse(`${date}T00:00:00Z`);
  const weekday = now.getUTCDay();
  // Count slots continuously so the post rotation carries on across midnight.
  const weeks = Math.floor((midnight - SUNDAY) / (7 * DAY));
  const slotsSoFarThisWeek = POSTS_PER_DAY.slice(0, weekday)
    .reduce((total, count) => total + count, 0);
  const firstSlot = weeks * POSTS_PER_WEEK + slotsSoFarThisWeek;

  return TIMES[POSTS_PER_DAY[weekday]].map((time, index) => {
    const at = new Date(`${date}T${time}:00Z`);
    const position = (firstSlot + index) % entries.length;
    return { at, entry: entries.at(position) };
  });
}

export function makePost(entry, now) {
  if (typeof entry?.text !== "string" || !entry.text.trim()) {
    throw new SetupError("Each entry in posts.json needs text.");
  }
  const record = {
    $type: COLLECTION,
    text: entry.text,
    langs: ["en"],
    createdAt: now.toISOString(),
  };

  if (entry.link) {
    const { url, title, description } = entry.link;
    const target = httpsUrl(url);
    if (!target || typeof title !== "string" || typeof description !== "string") {
      throw new SetupError("A link card needs an HTTPS URL, a title and a description.");
    }
    const prefix = `${entry.text}\n\n`;
    record.text = prefix + target.host + target.pathname.replace(/\/$/, "");
    // AT Protocol facets use UTF-8 bytes, including for non-ASCII text.
    record.facets = [{
      index: {
        byteStart: Buffer.byteLength(prefix),
        byteEnd: Buffer.byteLength(record.text),
      },
      features: [{ $type: "app.bsky.richtext.facet#link", uri: target.href }],
    }];
    record.embed = {
      $type: "app.bsky.embed.external",
      external: { uri: target.href, title, description },
    };
  }

  if (Buffer.byteLength(record.text) > 3000 || [...graphemes.segment(record.text)].length > 300) {
    throw new SetupError("A post exceeds Bluesky's text limit. Shorten it in posts.json.");
  }
  return record;
}

function recordKey(at) {
  // A TID combines a microsecond timestamp and a 10-bit clock ID.
  // The slot and a fixed clock ID make the key safe to reuse after a retry.
  const timestamp = BigInt(at.getTime()) * 1000n;
  const value = (timestamp << 10n) | 37n;
  const alphabet = "234567abcdefghijklmnopqrstuvwxyz";
  const digits = value.toString(32).padStart(13, "0");
  return [...digits].map((digit) => alphabet[Number.parseInt(digit, 32)]).join("");
}

export async function publishDuePost({
  now = new Date(),
  env = process.env,
  fetchRequest = fetch,
} = {}) {
  const slot = planDay(now).find(({ at }) => at <= now && now - at < POST_WINDOW);
  if (!slot) return "No post is due. Run npm start to see today's UTC schedule.";

  const identifier = env.BLUESKY_HANDLE?.trim();
  const password = env.BLUESKY_APP_PASSWORD;
  if (!identifier || !password) {
    throw new SetupError("Set BLUESKY_HANDLE and BLUESKY_APP_PASSWORD.");
  }
  const service = httpsUrl(env.BLUESKY_SERVICE || "https://bsky.social");
  if (!service) {
    throw new SetupError("BLUESKY_SERVICE must be the HTTPS URL of your bot's PDS.");
  }

  const record = makePost(slot.entry, now);
  const session = await PasswordSession.login({
    service,
    identifier,
    password,
    fetch: (url, init) => {
      if (!httpsUrl(String(url))) throw new Error("The PDS must use HTTPS.");
      const timeout = AbortSignal.timeout(15_000);
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      return fetchRequest(url, { ...init, signal, redirect: "error" });
    },
  });
  const client = new Client(session);
  const key = recordKey(slot.at);
  try {
    const { body } = await client.getRecord(COLLECTION, key);
    return `Already posted for this slot. ${body.uri}`;
  } catch (error) {
    if (error?.error !== "RecordNotFound") throw error;
  }
  const { body } = await client.createRecord(record, key);
  return `Published ${body.uri}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    if (args.length === 0) {
      for (const { at, entry } of planDay(new Date())) {
        console.log(`${at.toISOString()}\n${makePost(entry, at).text}\n`);
      }
    } else if (args.length === 1 && args[0] === "--publish") {
      console.log(await publishDuePost());
    } else {
      throw new SetupError("Run npm start to preview or pass --publish to post in a scheduled slot.");
    }
  } catch (error) {
    // Provider errors can contain private request details.
    if (error instanceof SetupError) console.error(error.message);
    else if (error?.response?.status === 429) console.error("Bluesky is limiting requests. Wait before trying again.");
    else console.error("The bot stopped. Check the bot account and its service before trying again.");
    process.exitCode = 1;
  }
}
