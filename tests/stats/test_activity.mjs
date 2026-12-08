import assert from "node:assert/strict";
import { test } from "node:test";
import { buildActivity, shortRound } from "../../server/stats/activity.mjs";

test("round labels match the bracket shorthand", () => {
  assert.equal(shortRound("Winners Round 1"), "W. R1");
  assert.equal(shortRound("Losers Quarter-Final"), "L. QF");
  assert.equal(shortRound("Winners Semi-Final"), "W. SF");
  assert.equal(shortRound("Grand Final"), "GF");
  assert.equal(shortRound("Grand Final Reset"), "GF Reset");
  assert.equal(shortRound("Losers Top 64"), "L. T64");
  assert.equal(shortRound(""), "Set");
});

test("tournaments group sets in play order and opponents sort by the latest set", () => {
  const activity = buildActivity(
    [
      {
        id: "s1",
        tournament_id: "t1",
        tournament_name: "Genesis",
        tournament_slug: "tournament/genesis",
        start_at: 200,
        image_url: "https://images.example/genesis.png",
        event_id: "e1",
        event_name: "Ultimate Singles",
        placement: 4,
        num_entrants: 80,
        completed_at: 210,
        round_text: "Winners Round 1",
        display_score: "nazura 2 - Twan 0",
        me_won: 1,
        opp_player_id: "p-twan",
        gamer_tag: "Twan",
        prefix: "NORCAL",
        me_character_slug: "inkling",
        opp_character_slug: "steve",
      },
      {
        id: "s2",
        tournament_id: "t1",
        tournament_name: "Genesis",
        tournament_slug: "tournament/genesis",
        start_at: 200,
        event_id: "e1",
        placement: 4,
        num_entrants: 80,
        completed_at: 220,
        round_text: "Losers Quarter-Final",
        display_score: "Twan 2 - nazura 1",
        me_won: 0,
        opp_player_id: "p-twan",
        gamer_tag: "Twan",
        prefix: "NORCAL",
        opp_character_slug: "steve",
      },
      {
        id: "s3",
        tournament_id: "t2",
        tournament_name: "Weekly",
        start_at: 100,
        event_id: "e2",
        completed_at: 100,
        round_text: "Grand Final",
        display_score: "nazura 3 - Koda 1",
        me_won: 1,
        opp_player_id: "alt-koda",
        gamer_tag: "Koda",
        prefix: "SJ",
        opp_character_slug: "wolf",
      },
    ],
    {
      meTag: "nazura",
      resolveId: (id) => (id === "alt-koda" ? "p-koda" : id),
      labelOf: (id) => (id === "p-koda" ? "SJ | Koda" : ""),
    },
  );

  assert.equal(activity.tournaments.length, 2);
  assert.equal(activity.tournaments[0].name, "Genesis");
  assert.equal(activity.tournaments[0].placement, 4);
  assert.equal(activity.tournaments[0].numEntrants, 80);
  assert.equal(activity.tournaments[0].imageUrl, "https://images.example/genesis.png");
  assert.deepEqual(
    activity.tournaments[0].sets.map((set) => set.round),
    ["W. R1", "L. QF"],
  );
  assert.deepEqual(activity.tournaments[0].sets[0].games, { me: 2, opp: 0 });
  assert.equal(activity.tournaments[0].sets[1].meWon, false);
  assert.equal(activity.tournaments[0].wins, 1);
  assert.equal(activity.tournaments[0].losses, 1);

  assert.equal(activity.opponents[0].name, "NORCAL | Twan");
  assert.equal(activity.opponents[0].sets, 2);
  assert.equal(activity.opponents[0].winrate, 0.5);
  assert.deepEqual(activity.opponents[0].recent, ["L", "W"]);
  assert.equal(activity.opponents[0].character.slug, "steve");
  assert.equal(activity.opponents[0].games.me, 1);
  assert.equal(activity.opponents[1].id, "p-koda");
  assert.equal(activity.opponents[1].name, "SJ | Koda");
});
