import assert from "node:assert/strict";
import { test } from "node:test";
import { buildSchedule, tournamentStillUpcoming } from "../../server/startgg.mjs";

function sec(iso) {
  return Math.floor(Date.parse(iso) / 1000);
}

const NOW = sec("2026-11-05T02:30:00Z");

function tournament(id, name, startAt, endAt) {
  return {
    id,
    name,
    slug: `tournament/${id}`,
    startAt,
    endAt,
    url: `https://www.start.gg/tournament/${id}`,
    images: [],
  };
}

test("upcoming date check keeps an event until it ends", () => {
  assert.equal(
    tournamentStillUpcoming(
      { startAt: sec("2026-10-21T23:00:00Z"), endAt: sec("2026-10-22T04:00:00Z") },
      NOW,
    ),
    false,
  );
  assert.equal(
    tournamentStillUpcoming(
      { startAt: sec("2026-11-04T03:00:00Z"), endAt: sec("2026-11-06T07:00:00Z") },
      NOW,
    ),
    true,
  );
  assert.equal(
    tournamentStillUpcoming({ startAt: sec("2026-10-21T23:00:00Z"), endAt: 0 }, NOW),
    false,
  );
  assert.equal(
    tournamentStillUpcoming({ startAt: sec("2026-11-13T05:00:00Z"), endAt: 0 }, NOW),
    true,
  );
});

test("stale upcoming flag does not keep a finished tournament", () => {
  const schedule = buildSchedule(
    {
      slug: "user/e81679bd",
      player: { gamerTag: "nazura" },
      tournaments: {
        nodes: [
          tournament("967159", "Smashvania #258", sec("2026-10-21T23:00:00Z"), sec("2026-10-22T04:00:00Z")),
          tournament("970127", "Guildhouse Weekly 246", sec("2026-11-04T03:00:00Z"), sec("2026-11-06T07:00:00Z")),
          tournament("868516", "Citadel", sec("2026-11-13T05:00:00Z"), sec("2026-11-16T03:00:00Z")),
        ],
      },
      events: {
        nodes: [
          {
            id: "1739383",
            name: "Singles",
            type: 1,
            numEntrants: 43,
            startAt: sec("2026-10-22T00:00:00Z"),
            videogame: { id: "1386", name: "Ultimate" },
            userEntrant: { standing: { placement: 9 } },
            tournament: tournament(
              "967159",
              "Smashvania #258",
              sec("2026-10-21T23:00:00Z"),
              sec("2026-10-22T04:00:00Z"),
            ),
          },
        ],
      },
    },
    NOW,
  );

  assert.deepEqual(
    schedule.upcoming.map((row) => row.name),
    ["Guildhouse Weekly 246", "Citadel"],
  );
  assert.equal(schedule.recent.length, 1);
  assert.equal(schedule.recent[0].name, "Smashvania #258");
  assert.equal(schedule.recent[0].placements[0].placement, 9);
});
