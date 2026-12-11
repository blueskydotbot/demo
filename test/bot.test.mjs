import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { makePost, planDay, publishDuePost } from "../bot.mjs";

const friday = new Date("2026-12-11T09:05:00Z");

test("the preview runs without credentials", () => {
  const script = fileURLToPath(new URL("../bot.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [script], { env: {}, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /T\d{2}:\d{2}:00\.000Z\n\S/);
});

test("the weekly schedule spaces out three to five posts per day", () => {
  const counts = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(Date.UTC(2026, 11, 6 + index));
    const slots = planDay(day);
    for (let slot = 1; slot < slots.length; slot++) {
      assert.ok(slots[slot].at - slots[slot - 1].at >= 2 * 60 * 60 * 1000);
    }
    return slots.length;
  });
  assert.deepEqual(counts, [3, 5, 4, 5, 4, 5, 3]);
});

test("the link facet and external card share a destination and use byte offsets", () => {
  const record = makePost({
    text: "Beep au café.",
    link: { url: "https://bluesky.bot/learn", title: "Learn", description: "The AT Protocol." },
  }, friday);
  const { byteStart, byteEnd } = record.facets[0].index;
  assert.equal(Buffer.from(record.text).subarray(byteStart, byteEnd).toString(), "bluesky.bot/learn");
  assert.equal(record.embed.external.uri, record.facets[0].features[0].uri);
  assert.equal(record.$type, "app.bsky.feed.post");
  assert.equal(record.embed.$type, "app.bsky.embed.external");
});

test("expired slots do not sign in or catch up on missed posts", async () => {
  const result = await publishDuePost({
    now: new Date("2026-12-11T09:15:00Z"),
    env: {},
    fetchRequest: () => assert.fail("No network request should be made outside a slot"),
  });
  assert.match(result, /^No post is due/);
});

test("another run finds the post if the first write succeeded but the response was lost", async () => {
  const did = "did:plc:abcdefghijklmnopqrstuvwx";
  const collection = "app.bsky.feed.post";
  const records = new Map();
  let writes = 0;
  const env = { BLUESKY_HANDLE: "example.bsky.social", BLUESKY_APP_PASSWORD: "test-password" };
  const fetchRequest = async (input, init) => {
    const url = new URL(input);
    const request = new Request(url, init);
    if (url.pathname === "/xrpc/com.atproto.server.createSession") {
      assert.equal(url.origin, "https://bsky.social");
      const { identifier, password } = await request.json();
      assert.equal(identifier, env.BLUESKY_HANDLE);
      assert.equal(password, env.BLUESKY_APP_PASSWORD);
      return Response.json({
        did,
        handle: identifier,
        accessJwt: "test-access-token",
        refreshJwt: "test-refresh-token",
        didDoc: { service: [{ id: "#atproto_pds", serviceEndpoint: "https://pds.example" }] },
      });
    }

    assert.equal(url.origin, "https://pds.example");
    assert.equal(request.headers.get("authorization"), "Bearer test-access-token");
    if (url.pathname === "/xrpc/com.atproto.repo.getRecord") {
      assert.equal(url.searchParams.get("repo"), did);
      assert.equal(url.searchParams.get("collection"), collection);
      const existing = records.get(url.searchParams.get("rkey"));
      return existing
        ? Response.json(existing)
        : Response.json({ error: "RecordNotFound" }, { status: 400 });
    }

    assert.equal(url.pathname, "/xrpc/com.atproto.repo.createRecord");
    const { repo, collection: type, rkey, record } = await request.json();
    assert.equal(repo, did);
    assert.equal(type, collection);
    assert.equal(rkey, "3n4ezpfo32237");
    assert.equal(record.$type, collection);
    assert.equal(record.createdAt, friday.toISOString());
    writes++;
    records.set(rkey, { uri: `at://${did}/${collection}/${rkey}`, value: record });
    throw new Error("Request timed out");
  };
  const options = { env, fetchRequest, now: friday };
  await assert.rejects(publishDuePost(options), /Request timed out/);
  assert.match(await publishDuePost({ ...options, now: new Date("2026-12-11T09:10:00Z") }), /^Already posted/);
  assert.equal(writes, 1);
});
