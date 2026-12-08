import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chaptersFromInfo,
  chooseSharedUrl,
  clockWindow,
  clusterTagHits,
  foldTag,
  locateOnVideos,
  looksLikeUltimate,
  matchChapters,
  matchStudioSets,
  overlapsWindow,
  parseClockToken,
  parseDescriptionChapters,
  pickArchive,
  planLoaded,
  lookupFailure,
  presentLookupError,
  streamWatchUrl,
  stripTimeParams,
  tagInText,
  urlStartSeconds,
  videoKey,
} from "../../server/bracketVods.mjs";

const VOD_START = 1793849468;
const SMASH = {
  url: "https://www.twitch.tv/videos/2919947852",
  title: "Norcal Smash Ultimate weekly",
  duration: 14371,
  vodStart: VOD_START,
  chapters: [{ start: 0, end: 14371, title: "Super Smash Bros. Ultimate" }],
};
const GUILTY = {
  url: "https://www.twitch.tv/videos/2919955772",
  title: "Norcal GGST Weekly",
  duration: 5387,
  vodStart: 1793850228,
  chapters: [{ start: 0, end: 5387, title: "GUILTY GEAR -STRIVE-" }],
};

test("lookup notes stay one sentence and drop the yt-dlp log", () => {
  const stderr = [
    "2026-12-05 [vods.youtube] WARNING yt-dlp: Skipping client android_vr since it does not support cookies",
    "ERROR: [youtube:tab] @Sir Wester/streams: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)",
    "error\t[youtube:tab] @Sir Wester/streams: HTTP Error 404: Not Found (caused by <HTTPError 404: Not Found>)",
  ].join("\n");
  assert.equal(lookupFailure(stderr), "YouTube has no page at that address.");
  assert.equal(lookupFailure("status\tLooking"), "");
  assert.equal(
    presentLookupError("Sir Wester: [youtube:tab] @SirWester: This channel does not have a streams tab"),
    "Sir Wester: That channel has no public recordings.",
  );
  assert.equal(
    presentLookupError("Sir Wester: YouTube still blocked this after refreshing the login."),
    "Sir Wester: YouTube still blocked this after refreshing the login.",
  );
});

test("foldTag and tagInText match kana, short tags, and substrings", () => {
  assert.equal(foldTag("シラユキ"), "shirayuki");
  assert.equal(tagInText("シラユキ", "Shirayuki vs Sparg0"), true);
  assert.equal(tagInText("ye", "Winners Round 2 - nazura vs ye"), true);
  assert.equal(tagInText("ye", "they're still in it"), false);
  assert.equal(tagInText("umanz", "Pools umanz (Steve)"), true);
  assert.equal(tagInText("ab", "absolutely not"), false);
});

test("url times parse and strip without dropping the video", () => {
  assert.equal(parseClockToken("1h2m3s"), 3723);
  assert.equal(parseClockToken("1:02:03"), 3723);
  assert.equal(urlStartSeconds("https://youtu.be/abcdefghijk?t=90"), 90);
  assert.equal(urlStartSeconds("https://www.youtube.com/watch?v=abcdefghijk&start=1h2m3s"), 3723);
  assert.equal(
    stripTimeParams("https://www.youtube.com/watch?v=abcdefghijk&t=90"),
    "https://www.youtube.com/watch?v=abcdefghijk",
  );
  assert.equal(videoKey("https://www.twitch.tv/videos/2919947852?t=1h2m3s"), "tw:2919947852");
});

test("description chapters survive a full-video category chapter", () => {
  const description = ["0:00 Intro", "12:34 nazura vs umanz", "1:02:03 nazura vs Cochino"].join("\n");
  const chapters = chaptersFromInfo({
    duration: 14371,
    description,
    chapters: [{ start_time: 0, end_time: 14371, title: "Super Smash Bros. Ultimate" }],
  });
  assert.deepEqual(
    chapters.map((chapter) => [chapter.start, chapter.title]),
    [
      [0, "Intro"],
      [754, "nazura vs umanz"],
      [3723, "nazura vs Cochino"],
    ],
  );
  assert.equal(chapters[1].end, 3723);
});

test("chapters match both tags, or a unique opponent when the video is yours", () => {
  const sets = [
    { id: "a", oppTags: ["umanz", "MWA | umanz"], meTags: ["nazura"] },
    { id: "b", oppTags: ["Cochino"], meTags: ["nazura"] },
    { id: "c", oppTags: ["Sparg0"], meTags: ["nazura"] },
    { id: "d", oppTags: ["Sparg0"], meTags: ["nazura"] },
  ];
  const chapters = parseDescriptionChapters("0:10 nazura vs umanz\n20:00 Cochino\n40:00 Sparg0\n55:00 Sparg0 again");
  const matched = matchChapters(sets, chapters, ["nazura"], "nazura at Guildhouse");
  assert.equal(matched.get("a").start, 10);
  assert.equal(matched.get("b").start, 20 * 60);
  assert.equal(matched.has("c"), false);
  assert.equal(matched.has("d"), false);
});

test("clock windows sit on the recording and reject a late report", () => {
  const set = { startedAt: VOD_START + 1136, completedAt: VOD_START + 1783 };
  assert.deepEqual(clockWindow(set, VOD_START, 14371), { start: 1136, end: 1783 });
  assert.equal(clockWindow(set, VOD_START, 1000), null);
  assert.equal(clockWindow({ startedAt: VOD_START + 10, completedAt: VOD_START + 10 + 3 * 3600 }, VOD_START, 14371), null);
});

test("archive pick prefers the recording that overlaps the event", () => {
  const tournament = { name: "Guildhouse Weekly", startAt: VOD_START - 3600, endAt: VOD_START + 8 * 3600 };
  const picked = pickArchive(
    [
      { url: "https://www.twitch.tv/videos/1", title: "old weekly", timestamp: VOD_START - 10 * 86400, duration: 4 * 3600 },
      { url: SMASH.url, title: SMASH.title, timestamp: VOD_START, duration: SMASH.duration },
    ],
    tournament,
  );
  assert.equal(picked.url, SMASH.url);
  assert.equal(overlapsWindow(SMASH, tournament), true);
  assert.equal(looksLikeUltimate(SMASH), true);
  assert.equal(looksLikeUltimate(GUILTY), false);
});

test("stream links point at the VOD tab or a watch URL", () => {
  assert.equal(streamWatchUrl({ streamName: "guildhouse", streamSource: "TWITCH" }), "https://www.twitch.tv/guildhouse/videos");
  assert.equal(
    streamWatchUrl({ streamName: "dQw4w9WgXcQ", streamSource: "YOUTUBE" }),
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  );
  assert.equal(streamWatchUrl({ streamName: "mixername", streamSource: "MIXER" }), "");
});

test("tag hits queue a unique opponent and split a rematch in report order", () => {
  const unique = clusterTagHits(
    [
      { t: 0, text: "umanz" },
      { t: 20, text: "umanz steve" },
    ],
    [{ id: "a", oppTags: ["umanz"], completedAt: 1 }],
    ["nazura"],
    20,
  );
  assert.equal(unique.get("a").start, 0);
  assert.equal(unique.get("a").end, 40);

  const rematch = clusterTagHits(
    [
      { t: 100, text: "nazura vs sparg0" },
      { t: 120, text: "nazura sparg0" },
      { t: 3000, text: "nazura vs sparg0" },
      { t: 3020, text: "sparg0 nazura" },
    ],
    [
      { id: "late", oppTags: ["Sparg0"], completedAt: 200 },
      { id: "early", oppTags: ["Sparg0"], completedAt: 100 },
    ],
    ["nazura"],
    20,
  );
  assert.ok(rematch.get("early").start < rematch.get("late").start);
});

test("one Smash recording is clock-matched and the other game's stream is skipped", async () => {
  const sets = [
    { id: "wr2", round: "Winners Round 2", startedAt: VOD_START + 1136, completedAt: VOD_START + 1783, vodUrl: "", stream: null, meTags: ["nazura"], oppTags: ["ye"] },
    { id: "wqf", round: "Winners Quarter-Final", startedAt: VOD_START + 3384, completedAt: VOD_START + 4338, vodUrl: "", stream: { streamName: "guildhouse", streamSource: "TWITCH" }, meTags: ["nazura"], oppTags: ["I WILL KILL YOU."] },
  ];
  let scans = 0;
  const plan = await planLoaded(
    {
      meTags: ["nazura"],
      tournament: {
        name: "Guildhouse Weekly 246",
        startAt: VOD_START - 4 * 3600,
        endAt: VOD_START + 20 * 3600,
        streams: [
          { streamName: "guildhouse", streamSource: "TWITCH" },
          { streamName: "guildhouse2", streamSource: "TWITCH" },
        ],
      },
      sets,
    },
    {
      io: {
        async list(url) {
          if (url.includes("guildhouse2")) return { entries: [{ url: GUILTY.url, title: GUILTY.title }] };
          return { entries: [{ url: SMASH.url, title: SMASH.title }] };
        },
        async meta(url) {
          return url.includes("2919955772")
            ? { ...GUILTY, timestamp: GUILTY.vodStart, chapters: [{ start_time: 0, end_time: 5387, title: "GUILTY GEAR -STRIVE-" }] }
            : { ...SMASH, timestamp: SMASH.vodStart, chapters: [{ start_time: 0, end_time: 14371, title: "Super Smash Bros. Ultimate" }] };
        },
        async scan() {
          scans += 1;
          return { frames: [] };
        },
      },
    },
  );
  assert.equal(scans, 1);
  assert.equal(plan.sharedUrl, SMASH.url);
  assert.equal(plan.streamLabel, "guildhouse");
  assert.equal(plan.sets.every((row) => row.queue && row.source === "clock"), true);
  assert.deepEqual(
    plan.sets.map((row) => [row.setId, row.startSeconds, row.endSeconds]),
    [
      ["wr2", 1136, 1783],
      ["wqf", 3384, 4338],
    ],
  );
  assert.match(plan.warnings.join(" "), /guildhouse2/);
});

test("overlapping clocks on two Smash streams are not guessed", () => {
  const sets = [
    { id: "a", startedAt: VOD_START + 1000, completedAt: VOD_START + 1600, oppTags: ["umanz"], meTags: ["nazura"] },
  ];
  const other = { ...SMASH, url: "https://www.twitch.tv/videos/42", title: "Pools Smash Ultimate" };
  const located = locateOnVideos(sets, ["nazura"], [SMASH, other]);
  assert.equal(located.get("a").queue, false);
  assert.equal(located.get("a").url, "");
});

test("a per-set link with a start time is queued on its own and is not the shared URL", async () => {
  const clip = "https://www.youtube.com/watch?v=abcdefghijk&t=90";
  const plan = await planLoaded(
    {
      meTags: ["nazura"],
      tournament: { name: "Locals", startAt: 0, endAt: 0, streams: [] },
      sets: [
        { id: "clip", vodUrl: clip, startedAt: 0, completedAt: 0, meTags: ["nazura"], oppTags: ["umanz"] },
        { id: "bare", vodUrl: "", startedAt: 0, completedAt: 0, meTags: ["nazura"], oppTags: ["Cochino"] },
      ],
    },
    { scan: false, io: { async list() { return { entries: [] }; }, async meta() { return { url: "https://www.youtube.com/watch?v=abcdefghijk", title: "set", duration: 600, timestamp: 0, chapters: [] }; }, async scan() { return { frames: [] }; } } },
  );
  const queued = plan.sets.find((row) => row.setId === "clip");
  assert.equal(queued.source, "vod");
  assert.equal(queued.queue, true);
  assert.equal(queued.startSeconds, 90);
  assert.equal(plan.sharedUrl, "");
  assert.equal(chooseSharedUrl(plan.sets), "");
});

test("scan hits fill a set the clock could not see", () => {
  const meta = {
    ...SMASH,
    vodStart: 0,
    interval: 20,
    frames: [
      { t: 200, text: "umanz" },
      { t: 220, text: "umanz" },
    ],
  };
  const located = locateOnVideos(
    [{ id: "a", startedAt: 0, completedAt: 0, oppTags: ["umanz"], meTags: ["nazura"] }],
    ["nazura"],
    [meta],
  );
  assert.equal(located.get("a").source, "scan");
  assert.equal(located.get("a").queue, true);
  assert.equal(located.get("a").startSeconds, 180);
});

test("a short prefix the overlay dropped still matches the start.gg tag", () => {
  const matched = matchStudioSets(
    [{ id: "wr2", oppTags: ["m_destroyer"], meTags: ["nazura"], completedAt: 1 }],
    ["nazura", "ebs | nazura"],
    [
      {
        start: 1186.2,
        end: 1621.8,
        tags: ["nazura", "destroyer"],
        characters: ["Hero", "Kirby"],
        round: "WINNERS ROUND 2",
      },
    ],
  );
  assert.equal(matched.get("wr2").start, 1186.2);
  assert.equal(matched.get("wr2").end, 1621.8);
});

test("studio windows pin each opponent and order a rematch", () => {
  const sets = [
    { id: "wester", oppTags: ["Wester"], completedAt: 1, meTags: ["nazura"] },
    { id: "early", oppTags: ["Sparg0"], completedAt: 2, meTags: ["nazura"] },
    { id: "late", oppTags: ["Sparg0"], completedAt: 3, meTags: ["nazura"] },
  ];
  const matched = matchStudioSets(sets, ["nazura"], [
    { start: 10, end: 40, tags: ["Nazura", "Wester"], characters: ["Inkling / Pikachu"] },
    { start: 100, end: 200, tags: ["nazura", "Sparg0"] },
    { start: 400, end: 500, tags: ["Sparg0", "NAZURA"] },
  ]);
  assert.equal(matched.get("wester").start, 10);
  assert.equal(matched.get("early").start, 100);
  assert.equal(matched.get("late").start, 400);
});

test("an unpinned studio set offers the windows to pin, best name first", () => {
  const located = locateOnVideos(
    [{ id: "wf", round: "Winners Final", oppTags: ["Twan"], meTags: ["nazura"], startedAt: 0, completedAt: 0 }],
    ["nazura"],
    [
      {
        url: "https://www.twitch.tv/videos/1",
        duration: 13000,
        studioSets: [
          { start: 100, end: 200, tags: ["Sandfall", "Twan"], characters: ["Shulk"], round: "TOP 16" },
          { start: 7980, end: 9205, tags: ["Twan", "nazura"], characters: ["Min Min", "Inkling"], round: "WINNERS FINALS" },
          { start: 6226, end: 6502, tags: ["Twan", "Team VarS"], round: "WINNERS SEMIS" },
        ],
      },
    ],
  );
  const row = located.get("wf");
  assert.equal(row.queue, false);
  assert.equal(row.startSeconds, null);
  assert.equal(row.suggestions[0].start, 7980);
  assert.equal(row.suggestions[0].end, 9205);
  assert.ok(row.suggestions.length >= 3);
  assert.deepEqual(row.suggestions[0].tags.slice(0, 2), ["Twan", "nazura"]);
});

test("a pinned studio set does not ask for a window", () => {
  const meta = {
    ...SMASH,
    studioSets: [{ start: 50, end: 180, tags: ["nazura", "umanz"] }],
  };
  const located = locateOnVideos(
    [{ id: "a", startedAt: VOD_START + 1000, completedAt: VOD_START + 1600, oppTags: ["umanz"], meTags: ["nazura"] }],
    ["nazura"],
    [meta],
  );
  assert.equal(located.get("a").source, "studio");
  assert.equal(located.get("a").queue, true);
  assert.equal(located.get("a").url, SMASH.url);
  assert.equal(located.get("a").startSeconds, 50);
  assert.equal(located.get("a").endSeconds, 180);
  assert.deepEqual(located.get("a").suggestions, []);
});

test("a pasted recording is split into the sets played there", async () => {
  const url = "https://www.youtube.com/watch?v=abcdefghijk";
  let listed = false;
  let scanned = "";
  const plan = await planLoaded(
    {
      meTags: ["nazura"],
      tournament: {
        name: "Slackers",
        streams: [{ streamName: "Sir Wester", streamSource: "YOUTUBE" }],
      },
      sets: [
        { id: "wester", vodUrl: "", oppTags: ["Wester"], meTags: ["nazura"], completedAt: 1 },
        { id: "other", vodUrl: "", oppTags: ["Cochino"], meTags: ["nazura"], completedAt: 2 },
      ],
    },
    {
      videoUrl: url,
      io: {
        async list() {
          listed = true;
          return { entries: [] };
        },
        async meta() {
          return { url, title: "Slackers Brewery Brawl", duration: 8000, timestamp: 0, chapters: [] };
        },
        async scan(target) {
          scanned = target;
          return {
            url,
            title: "Slackers Brewery Brawl",
            duration: 8000,
            studioSets: [
              { start: 120.2, end: 400, tags: ["Nazura", "Wester"] },
              { start: 900, end: 1400, tags: ["Cochino", "nazura"] },
            ],
          };
        },
      },
    },
  );
  assert.equal(listed, false);
  assert.equal(scanned, url);
  assert.equal(plan.sharedUrl, url);
  assert.equal(plan.streamLabel, "Slackers Brewery Brawl");
  const wester = plan.sets.find((row) => row.setId === "wester");
  const other = plan.sets.find((row) => row.setId === "other");
  assert.equal(wester.queue, true);
  assert.equal(wester.startSeconds, 120);
  assert.equal(wester.endSeconds, 400);
  assert.equal(other.startSeconds, 900);
  assert.equal(plan.warnings.join(" "), "");
});
