import assert from "node:assert/strict";
import { test } from "node:test";
import { filenameFromDiscordUrl, isDiscordMediaUrl, normalizePastedUrl } from "../../server/discordurl.mjs";

const SIGNED =
  "https://cdn.discordapp.com/attachments/123/456/clip.mp4?ex=66abcdef&is=66abcdef&hm=0123456789abcdef";

test("normalizePastedUrl strips Discord wrappers", () => {
  assert.equal(normalizePastedUrl(`<${SIGNED}>`), SIGNED);
  assert.equal(normalizePastedUrl(`"${SIGNED}"`), SIGNED);
  assert.equal(normalizePastedUrl(`${SIGNED}.`), SIGNED);
});

test("isDiscordMediaUrl accepts CDN and media-proxy attachments", () => {
  assert.equal(isDiscordMediaUrl(SIGNED), true);
  assert.equal(
    isDiscordMediaUrl("https://media.discordapp.net/attachments/123/456/SPOILER_clip.mov"),
    true,
  );
  assert.equal(
    isDiscordMediaUrl("https://cdn.discordapp.com/ephemeral-attachments/1/2/take.webm"),
    true,
  );
  assert.equal(isDiscordMediaUrl(`<${SIGNED}>`), true);
});

test("isDiscordMediaUrl rejects non-media Discord and other hosts", () => {
  assert.equal(isDiscordMediaUrl("https://discord.com/channels/1/2/3"), false);
  assert.equal(isDiscordMediaUrl("https://cdn.discordapp.com/emojis/123.png"), false);
  assert.equal(isDiscordMediaUrl("https://youtube.com/watch?v=dQw4w9WgXcQ"), false);
  assert.equal(isDiscordMediaUrl("not a url"), false);
});

test("filenameFromDiscordUrl uses the attachment name", () => {
  assert.equal(filenameFromDiscordUrl(SIGNED), "clip.mp4");
  assert.equal(
    filenameFromDiscordUrl("https://media.discordapp.net/attachments/1/2/my%20clip.mp4"),
    "my clip.mp4",
  );
});
