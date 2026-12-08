import { characterFromSlug } from "./characters.mjs";

const NAMED_ROUNDS = {
  "quarter-final": "QF",
  "semi-final": "SF",
  final: "F",
};

function fold(value) {
  return String(value || "").toLowerCase();
}

export function shortRound(text) {
  const raw = String(text || "").trim();
  if (!raw) return "Set";
  let rest = raw.toLowerCase().replace(/\s+/g, " ");
  let side = "";
  if (rest.startsWith("winners ")) {
    side = "W";
    rest = rest.slice("winners ".length);
  } else if (rest.startsWith("losers ")) {
    side = "L";
    rest = rest.slice("losers ".length);
  }
  if (rest.endsWith("finals")) rest = rest.slice(0, -1);
  if (rest === "grand final reset") return "GF Reset";
  if (rest === "grand final") return "GF";
  const top = /^top\s+(\d+)$/.exec(rest);
  if (top) return side ? `${side}. T${top[1]}` : `T${top[1]}`;
  const round = /^round\s+(\d+)$/.exec(rest);
  if (round) return side ? `${side}. R${round[1]}` : `R${round[1]}`;
  const named = NAMED_ROUNDS[rest];
  if (named) return side ? `${side}. ${named}` : named;
  return raw;
}

function tagName(prefix, gamerTag, fallback) {
  const tag = String(gamerTag || "").trim();
  const pre = String(prefix || "").trim();
  if (pre && tag) return `${pre} | ${tag}`;
  return tag || pre || fallback || "";
}

function characterOf(slug, name) {
  const raw = String(slug || "").trim();
  if (!raw || raw === "unknown") return null;
  const mapped = characterFromSlug(raw);
  return {
    slug: mapped?.slug || raw,
    name: mapped?.name || String(name || "").trim() || raw,
  };
}

function gameScores(displayScore, meTag, oppTag, meWon) {
  const text = String(displayScore || "").trim();
  const match = text.match(/^(.*)\s+(\d+)\s+-\s+(.*)\s+(\d+)\s*$/);
  if (!match) return null;
  const leftName = match[1];
  const left = Number(match[2]);
  const rightName = match[3];
  const right = Number(match[4]);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  const me = fold(meTag);
  const opp = fold(oppTag);
  const meLeft = me && fold(leftName).includes(me);
  const meRight = me && fold(rightName).includes(me);
  const oppLeft = opp && fold(leftName).includes(opp);
  const oppRight = opp && fold(rightName).includes(opp);
  if ((meLeft && !meRight) || (oppRight && !oppLeft)) return { me: left, opp: right };
  if ((meRight && !meLeft) || (oppLeft && !oppRight)) return { me: right, opp: left };
  const high = Math.max(left, right);
  const low = Math.min(left, right);
  return meWon ? { me: high, opp: low } : { me: low, opp: high };
}

function positive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Group stored sets into tournaments (newest event first) and opponents
 * (most recently played first). `resolveId` merges alt accounts.
 */
export function buildActivity(rows, { meTag = "", resolveId = (id) => String(id || ""), labelOf = () => "" } = {}) {
  const tournaments = new Map();
  const opponents = new Map();

  for (const row of rows || []) {
    const tournamentId = String(row.tournament_id || "").trim();
    const oppId = String(row.opp_player_id || "").trim();
    if (!tournamentId || !oppId) continue;
    const meWon = Number(row.me_won) === 1;
    const playedName = tagName(row.prefix, row.gamer_tag, oppId);
    const games = gameScores(row.display_score, meTag, row.gamer_tag, meWon);
    const at = Number(row.completed_at) || Number(row.start_at) || 0;
    const set = {
      id: String(row.id),
      at,
      round: shortRound(row.round_text),
      meWon,
      games,
      opponent: { id: oppId, name: playedName },
      meCharacter: characterOf(row.me_character_slug, row.me_character_name),
      oppCharacter: characterOf(row.opp_character_slug, row.opp_character_name),
      eventId: String(row.event_id || ""),
      placement: positive(row.placement),
      numEntrants: positive(row.num_entrants),
    };

    const tournament = tournaments.get(tournamentId) || {
      id: tournamentId,
      name: String(row.tournament_name || "").trim() || "Untitled tournament",
      slug: String(row.tournament_slug || ""),
      startAt: Number(row.start_at) || 0,
      imageUrl: String(row.image_url || "").trim() || null,
      wins: 0,
      losses: 0,
      sets: [],
      events: new Map(),
    };
    if (!tournament.imageUrl && row.image_url) tournament.imageUrl = String(row.image_url);
    if (!tournament.startAt && row.start_at) tournament.startAt = Number(row.start_at) || 0;
    if (meWon) tournament.wins += 1;
    else tournament.losses += 1;
    tournament.sets.push(set);
    const event = tournament.events.get(set.eventId) || {
      placement: set.placement,
      numEntrants: set.numEntrants,
      sets: 0,
    };
    event.sets += 1;
    if (!event.placement && set.placement) event.placement = set.placement;
    if (!event.numEntrants && set.numEntrants) event.numEntrants = set.numEntrants;
    tournament.events.set(set.eventId, event);
    tournaments.set(tournamentId, tournament);

    const primary = String(resolveId(oppId) || oppId);
    const opponent = opponents.get(primary) || {
      id: primary,
      name: "",
      wins: 0,
      losses: 0,
      lastAt: 0,
      recentSets: [],
      meCharacter: null,
      oppCharacter: null,
      games: null,
      characters: [],
    };
    if (meWon) opponent.wins += 1;
    else opponent.losses += 1;
    opponent.recentSets.push({ at, won: meWon });
    if (set.oppCharacter) opponent.characters.push(set.oppCharacter);
    if (at >= opponent.lastAt) {
      opponent.lastAt = at;
      opponent.meCharacter = set.meCharacter;
      opponent.oppCharacter = set.oppCharacter;
      opponent.games = games;
      if (!opponent.name) opponent.name = playedName;
    }
    opponents.set(primary, opponent);
  }

  const tournamentRows = [...tournaments.values()]
    .map((row) => {
      const standing = [...row.events.values()].sort((a, b) => {
        if (Boolean(a.placement) !== Boolean(b.placement)) return a.placement ? -1 : 1;
        return b.sets - a.sets;
      })[0];
      row.sets.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
      const startAt = row.startAt || row.sets[row.sets.length - 1]?.at || 0;
      return {
        id: row.id,
        name: row.name,
        startAt,
        imageUrl: row.imageUrl,
        url: row.slug ? `https://www.start.gg/${row.slug}` : "",
        placement: standing?.placement || null,
        numEntrants: standing?.numEntrants || null,
        wins: row.wins,
        losses: row.losses,
        sets: row.sets.map(({ at, eventId, placement, numEntrants, ...set }) => set),
      };
    })
    .sort((a, b) => b.startAt - a.startAt || a.name.localeCompare(b.name));

  const opponentRows = [...opponents.values()]
    .map((row) => {
      const sets = row.wins + row.losses;
      const counts = new Map();
      for (const character of row.characters) {
        const prev = counts.get(character.slug) || { ...character, n: 0 };
        prev.n += 1;
        counts.set(character.slug, prev);
      }
      const usual = [...counts.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))[0] || null;
      const label = String(labelOf(row.id) || "").trim();
      return {
        id: row.id,
        name: label || row.name || row.id,
        wins: row.wins,
        losses: row.losses,
        sets,
        winrate: sets ? row.wins / sets : 0,
        lastAt: row.lastAt,
        character: row.oppCharacter || (usual ? { slug: usual.slug, name: usual.name } : null),
        meCharacter: row.meCharacter,
        oppCharacter: row.oppCharacter,
        games: row.games,
        recent: row.recentSets
          .sort((a, b) => b.at - a.at)
          .slice(0, 5)
          .map((item) => (item.won ? "W" : "L")),
      };
    })
    .sort((a, b) => b.lastAt - a.lastAt || b.sets - a.sets || a.name.localeCompare(b.name));

  return { tournaments: tournamentRows, opponents: opponentRows };
}
