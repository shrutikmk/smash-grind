export type SmashGameId = "64" | "melee" | "brawl" | "smash4" | "ultimate";

export type SmashGame = {
  id: SmashGameId;
  label: string;
  shortLabel: string;
};

/** Debut game in the Smash series (echoes sit with the title they first appeared in). */
export const SMASH_GAMES: SmashGame[] = [
  { id: "64", label: "Super Smash Bros.", shortLabel: "Smash 64" },
  { id: "melee", label: "Super Smash Bros. Melee", shortLabel: "Melee" },
  { id: "brawl", label: "Super Smash Bros. Brawl", shortLabel: "Brawl" },
  { id: "smash4", label: "Super Smash Bros. for Wii U / 3DS", shortLabel: "Smash 4" },
  { id: "ultimate", label: "Super Smash Bros. Ultimate", shortLabel: "Ultimate" },
];

const DEBUT_SLUGS: Record<SmashGameId, readonly string[]> = {
  "64": [
    "mario",
    "donkey-kong",
    "link",
    "samus",
    "yoshi",
    "kirby",
    "fox",
    "pikachu",
    "luigi",
    "ness",
    "captain-falcon",
    "jigglypuff",
  ],
  melee: [
    "peach",
    "bowser",
    "ice-climbers",
    "sheik",
    "zelda",
    "dr-mario",
    "pichu",
    "falco",
    "marth",
    "young-link",
    "ganondorf",
    "mewtwo",
    "roy",
    "mr-game-and-watch",
  ],
  brawl: [
    "meta-knight",
    "pit",
    "zero-suit-samus",
    "wario",
    "snake",
    "ike",
    "pokemon-trainer",
    "diddy-kong",
    "lucas",
    "sonic",
    "king-dedede",
    "olimar",
    "lucario",
    "rob",
    "toon-link",
    "wolf",
  ],
  smash4: [
    "villager",
    "mega-man",
    "wii-fit-trainer",
    "rosalina-and-luma",
    "little-mac",
    "greninja",
    "mii-brawler",
    "mii-swordfighter",
    "mii-gunner",
    "palutena",
    "pac-man",
    "robin",
    "shulk",
    "bowser-jr",
    "duck-hunt",
    "lucina",
    "ryu",
    "cloud",
    "corrin",
    "bayonetta",
  ],
  ultimate: [
    "inkling",
    "ridley",
    "belmonts",
    "chrom",
    "ken",
    "king-k-rool",
    "isabelle",
    "incineroar",
    "piranha-plant",
    "joker",
    "hero",
    "banjo-and-kazooie",
    "terry",
    "byleth",
    "min-min",
    "steve",
    "sephiroth",
    "pyra-mythra",
    "kazuya",
    "sora",
  ],
};

const DEBUT_BY_SLUG = new Map<string, SmashGameId>(
  SMASH_GAMES.flatMap((game) => DEBUT_SLUGS[game.id].map((slug) => [slug, game.id] as const)),
);

export type FighterVisual = {
  slug: string;
  color: string;
  colorDeep: string;
};

export type Fighter = {
  slug: string;
  name: string;
  /** Name plate on the roster tile. Use `\n` to wrap long labels. */
  label: string;
  series: string;
  color: string;
  colorDeep: string;
  monogram: string;
  debut: SmashGameId;
  aliases?: readonly string[];
  visuals?: readonly FighterVisual[];
};

const FIGHTER_BASE: Omit<Fighter, "debut">[] = [
  { slug: "mario", name: "Mario", label: "MARIO", series: "Super Mario", color: "#d62828", colorDeep: "#7a1212", monogram: "M" },
  { slug: "donkey-kong", name: "Donkey Kong", label: "DONKEY\nKONG", series: "Donkey Kong", color: "#8b5a2b", colorDeep: "#3d2410", monogram: "DK" },
  { slug: "link", name: "Link", label: "LINK", series: "The Legend of Zelda", color: "#2d8a4e", colorDeep: "#0f3d22", monogram: "L" },
  {
    slug: "samus",
    name: "Samus",
    label: "SAMUS",
    series: "Metroid",
    color: "#c45c12",
    colorDeep: "#5a2408",
    monogram: "S",
    aliases: ["Dark Samus"],
  },
  { slug: "yoshi", name: "Yoshi", label: "YOSHI", series: "Yoshi", color: "#5cb85c", colorDeep: "#1e5a1e", monogram: "Y" },
  { slug: "kirby", name: "Kirby", label: "KIRBY", series: "Kirby", color: "#f5a0c0", colorDeep: "#a04a6e", monogram: "K" },
  { slug: "fox", name: "Fox", label: "FOX", series: "Star Fox", color: "#c4c4c4", colorDeep: "#4a4a4a", monogram: "F" },
  { slug: "pikachu", name: "Pikachu", label: "PIKACHU", series: "Pokémon", color: "#f4d03f", colorDeep: "#8a6a08", monogram: "P" },
  { slug: "luigi", name: "Luigi", label: "LUIGI", series: "Super Mario", color: "#2ecc71", colorDeep: "#0d5a2e", monogram: "L" },
  { slug: "ness", name: "Ness", label: "NESS", series: "EarthBound", color: "#e74c3c", colorDeep: "#6b1a12", monogram: "N" },
  { slug: "captain-falcon", name: "Captain Falcon", label: "CAPTAIN\nFALCON", series: "F-Zero", color: "#1a3a8a", colorDeep: "#0a1538", monogram: "CF" },
  { slug: "jigglypuff", name: "Jigglypuff", label: "JIGGLYPUFF", series: "Pokémon", color: "#f3c4d8", colorDeep: "#8a4a68", monogram: "J" },

  {
    slug: "peach",
    name: "Peach",
    label: "PEACH",
    series: "Super Mario",
    color: "#f4a6c8",
    colorDeep: "#8a3a5e",
    monogram: "P",
    aliases: ["Daisy"],
  },
  { slug: "bowser", name: "Bowser", label: "BOWSER", series: "Super Mario", color: "#6b8f2a", colorDeep: "#2a3a0c", monogram: "B" },
  { slug: "ice-climbers", name: "Ice Climbers", label: "ICE\nCLIMBERS", series: "Ice Climber", color: "#4aa3d8", colorDeep: "#164868", monogram: "IC" },
  { slug: "sheik", name: "Sheik", label: "SHEIK", series: "The Legend of Zelda", color: "#6b6b8a", colorDeep: "#222234", monogram: "SH" },
  { slug: "zelda", name: "Zelda", label: "ZELDA", series: "The Legend of Zelda", color: "#c9a84c", colorDeep: "#5a4410", monogram: "Z" },
  { slug: "dr-mario", name: "Dr. Mario", label: "DR. MARIO", series: "Super Mario", color: "#e8e8e8", colorDeep: "#6a1a1a", monogram: "DR" },
  { slug: "pichu", name: "Pichu", label: "PICHU", series: "Pokémon", color: "#f7e27a", colorDeep: "#8a7010", monogram: "PI" },
  { slug: "falco", name: "Falco", label: "FALCO", series: "Star Fox", color: "#3d6aad", colorDeep: "#142848", monogram: "FA" },
  { slug: "marth", name: "Marth", label: "MARTH", series: "Fire Emblem", color: "#3a5fbf", colorDeep: "#142448", monogram: "MA" },
  { slug: "lucina", name: "Lucina", label: "LUCINA", series: "Fire Emblem", color: "#2a4a8a", colorDeep: "#0e1c38", monogram: "LU" },
  { slug: "young-link", name: "Young Link", label: "YOUNG\nLINK", series: "The Legend of Zelda", color: "#3aaa4a", colorDeep: "#145018", monogram: "YL" },
  { slug: "ganondorf", name: "Ganondorf", label: "GANONDORF", series: "The Legend of Zelda", color: "#4a3020", colorDeep: "#1a1008", monogram: "G" },

  { slug: "mewtwo", name: "Mewtwo", label: "MEWTWO", series: "Pokémon", color: "#9b7bb8", colorDeep: "#3a2848", monogram: "M2" },
  { slug: "roy", name: "Roy", label: "ROY", series: "Fire Emblem", color: "#c43c2c", colorDeep: "#4a1008", monogram: "R" },
  { slug: "chrom", name: "Chrom", label: "CHROM", series: "Fire Emblem", color: "#2c4a8a", colorDeep: "#101c38", monogram: "CH" },
  { slug: "mr-game-and-watch", name: "Mr. Game & Watch", label: "MR. GAME\n& WATCH", series: "Game & Watch", color: "#1a1a1a", colorDeep: "#000000", monogram: "GW" },
  { slug: "meta-knight", name: "Meta Knight", label: "META\nKNIGHT", series: "Kirby", color: "#2a2a6a", colorDeep: "#0c0c28", monogram: "MK" },
  {
    slug: "pit",
    name: "Pit",
    label: "PIT",
    series: "Kid Icarus",
    color: "#e8e0c8",
    colorDeep: "#5a4a20",
    monogram: "P",
    aliases: ["Dark Pit"],
  },
  { slug: "zero-suit-samus", name: "Zero Suit Samus", label: "ZERO SUIT\nSAMUS", series: "Metroid", color: "#2a6aaa", colorDeep: "#0c2848", monogram: "ZSS" },
  { slug: "wario", name: "Wario", label: "WARIO", series: "Wario", color: "#f0d020", colorDeep: "#6a5a08", monogram: "W" },
  { slug: "snake", name: "Snake", label: "SNAKE", series: "Metal Gear", color: "#4a5a3a", colorDeep: "#181e10", monogram: "SN" },
  { slug: "ike", name: "Ike", label: "IKE", series: "Fire Emblem", color: "#8a2a2a", colorDeep: "#2e0c0c", monogram: "I" },
  { slug: "pokemon-trainer", name: "Pokémon Trainer", label: "POKÉMON\nTRAINER", series: "Pokémon", color: "#e07030", colorDeep: "#5a2810", monogram: "PT" },
  { slug: "diddy-kong", name: "Diddy Kong", label: "DIDDY\nKONG", series: "Donkey Kong", color: "#c45a2a", colorDeep: "#4a2008", monogram: "DD" },

  { slug: "lucas", name: "Lucas", label: "LUCAS", series: "EarthBound", color: "#f0c040", colorDeep: "#6a5010", monogram: "LC" },
  { slug: "sonic", name: "Sonic", label: "SONIC", series: "Sonic", color: "#2a6ad8", colorDeep: "#0c2460", monogram: "SO" },
  { slug: "king-dedede", name: "King Dedede", label: "KING\nDEDEDE", series: "Kirby", color: "#3a5aaa", colorDeep: "#142448", monogram: "DDD" },
  { slug: "olimar", name: "Olimar", label: "OLIMAR", series: "Pikmin", color: "#e8a020", colorDeep: "#5a3a08", monogram: "O" },
  { slug: "lucario", name: "Lucario", label: "LUCARIO", series: "Pokémon", color: "#3a6aaa", colorDeep: "#122848", monogram: "LU" },
  { slug: "rob", name: "R.O.B.", label: "R.O.B.", series: "R.O.B.", color: "#c8c8d0", colorDeep: "#3a3a48", monogram: "ROB" },
  { slug: "toon-link", name: "Toon Link", label: "TOON LINK", series: "The Legend of Zelda", color: "#3cb85c", colorDeep: "#145020", monogram: "TL" },
  { slug: "wolf", name: "Wolf", label: "WOLF", series: "Star Fox", color: "#6a6a78", colorDeep: "#222228", monogram: "WO" },
  { slug: "villager", name: "Villager", label: "VILLAGER", series: "Animal Crossing", color: "#c45a4a", colorDeep: "#4a1814", monogram: "V" },
  { slug: "mega-man", name: "Mega Man", label: "MEGA MAN", series: "Mega Man", color: "#2a7ad8", colorDeep: "#0c3060", monogram: "MM" },
  { slug: "wii-fit-trainer", name: "Wii Fit Trainer", label: "WII FIT\nTRAINER", series: "Wii Fit", color: "#38c0c8", colorDeep: "#105058", monogram: "WF" },
  { slug: "rosalina-and-luma", name: "Rosalina & Luma", label: "ROSALINA\n& LUMA", series: "Super Mario", color: "#7ec8e8", colorDeep: "#204858", monogram: "RL" },
  { slug: "little-mac", name: "Little Mac", label: "LITTLE MAC", series: "Punch-Out!!", color: "#2a4a8a", colorDeep: "#0c1838", monogram: "LM" },

  { slug: "greninja", name: "Greninja", label: "GRENINJA", series: "Pokémon", color: "#2a3a8a", colorDeep: "#0c1038", monogram: "GR" },
  { slug: "palutena", name: "Palutena", label: "PALUTENA", series: "Kid Icarus", color: "#3cb87a", colorDeep: "#104830", monogram: "PA" },
  { slug: "pac-man", name: "Pac-Man", label: "PAC-MAN", series: "PAC-MAN", color: "#f0d020", colorDeep: "#6a5808", monogram: "PM" },
  { slug: "robin", name: "Robin", label: "ROBIN", series: "Fire Emblem", color: "#5a4a6a", colorDeep: "#1e1828", monogram: "RO" },
  { slug: "shulk", name: "Shulk", label: "SHULK", series: "Xenoblade Chronicles", color: "#c8c8d8", colorDeep: "#2a3858", monogram: "SH" },
  { slug: "bowser-jr", name: "Bowser Jr.", label: "BOWSER JR.", series: "Super Mario", color: "#3a8a3a", colorDeep: "#143814", monogram: "BJ" },
  { slug: "duck-hunt", name: "Duck Hunt", label: "DUCK HUNT", series: "Duck Hunt", color: "#c8a060", colorDeep: "#4a3818", monogram: "DH" },
  { slug: "ryu", name: "Ryu", label: "RYU", series: "Street Fighter", color: "#e8e0d8", colorDeep: "#4a2018", monogram: "RY" },
  { slug: "ken", name: "Ken", label: "KEN", series: "Street Fighter", color: "#d84030", colorDeep: "#4a100c", monogram: "KE" },
  { slug: "cloud", name: "Cloud", label: "CLOUD", series: "Final Fantasy", color: "#3a6aaa", colorDeep: "#142848", monogram: "CL" },
  { slug: "corrin", name: "Corrin", label: "CORRIN", series: "Fire Emblem", color: "#c8d0e0", colorDeep: "#283048", monogram: "CO" },
  { slug: "bayonetta", name: "Bayonetta", label: "BAYONETTA", series: "Bayonetta", color: "#1a1a28", colorDeep: "#080810", monogram: "BA" },
  { slug: "inkling", name: "Inkling", label: "INKLING", series: "Splatoon", color: "#f06020", colorDeep: "#5a2008", monogram: "IN" },

  { slug: "ridley", name: "Ridley", label: "RIDLEY", series: "Metroid", color: "#6a3a8a", colorDeep: "#241038", monogram: "RI" },
  {
    slug: "belmonts",
    name: "Belmonts",
    label: "BELMONTS",
    series: "Castlevania",
    color: "#8a2a2a",
    colorDeep: "#2e0c0c",
    monogram: "BE",
    aliases: ["Simon", "Richter", "Belmont", "Simon Belmont", "Richter Belmont"],
    visuals: [
      { slug: "simon", color: "#8a2a2a", colorDeep: "#2e0c0c" },
      { slug: "richter", color: "#3a3a8a", colorDeep: "#101038" },
    ],
  },
  { slug: "king-k-rool", name: "King K. Rool", label: "KING\nK. ROOL", series: "Donkey Kong", color: "#3a8a3a", colorDeep: "#143814", monogram: "KR" },
  { slug: "isabelle", name: "Isabelle", label: "ISABELLE", series: "Animal Crossing", color: "#f0c040", colorDeep: "#6a5010", monogram: "IS" },
  { slug: "incineroar", name: "Incineroar", label: "INCINEROAR", series: "Pokémon", color: "#c43020", colorDeep: "#4a1008", monogram: "IR" },
  { slug: "piranha-plant", name: "Piranha Plant", label: "PIRANHA\nPLANT", series: "Super Mario", color: "#2a8a3a", colorDeep: "#0c3814", monogram: "PP" },
  { slug: "joker", name: "Joker", label: "JOKER", series: "Persona", color: "#1a1a1a", colorDeep: "#080808", monogram: "JK" },
  { slug: "hero", name: "Hero", label: "HERO", series: "Dragon Quest", color: "#3a5aaa", colorDeep: "#142448", monogram: "HE" },
  { slug: "banjo-and-kazooie", name: "Banjo & Kazooie", label: "BANJO &\nKAZOOIE", series: "Banjo-Kazooie", color: "#c48a2a", colorDeep: "#4a3010", monogram: "BK" },
  { slug: "terry", name: "Terry", label: "TERRY", series: "Fatal Fury", color: "#b01c2e", colorDeep: "#3a0810", monogram: "TE" },
  { slug: "byleth", name: "Byleth", label: "BYLETH", series: "Fire Emblem", color: "#3a8a6a", colorDeep: "#103828", monogram: "BY" },
  { slug: "min-min", name: "Min Min", label: "MIN MIN", series: "ARMS", color: "#f0a020", colorDeep: "#6a4010", monogram: "MN" },

  { slug: "steve", name: "Steve", label: "STEVE", series: "Minecraft", color: "#3a8a8a", colorDeep: "#103838", monogram: "ST" },
  { slug: "sephiroth", name: "Sephiroth", label: "SEPHIROTH", series: "Final Fantasy", color: "#6a6a72", colorDeep: "#1a1a20", monogram: "SE" },
  { slug: "pyra-mythra", name: "Pyra/Mythra", label: "PYRA/\nMYTHRA", series: "Xenoblade Chronicles", color: "#e05020", colorDeep: "#5a1808", monogram: "PM" },
  { slug: "kazuya", name: "Kazuya", label: "KAZUYA", series: "Tekken", color: "#4a1010", colorDeep: "#140404", monogram: "KZ" },
  { slug: "sora", name: "Sora", label: "SORA", series: "Kingdom Hearts", color: "#c8d8f0", colorDeep: "#284068", monogram: "SO" },
  { slug: "mii-brawler", name: "Mii Brawler", label: "MII\nBRAWLER", series: "Mii", color: "#e07030", colorDeep: "#5a2810", monogram: "MB" },
  { slug: "mii-swordfighter", name: "Mii Swordfighter", label: "MII SWORD\nFIGHTER", series: "Mii", color: "#3a8a4a", colorDeep: "#143818", monogram: "MS" },
  { slug: "mii-gunner", name: "Mii Gunner", label: "MII\nGUNNER", series: "Mii", color: "#3a6aaa", colorDeep: "#142848", monogram: "MG" },
];

export const FIGHTERS: Fighter[] = FIGHTER_BASE.map((fighter) => {
  const debut = DEBUT_BY_SLUG.get(fighter.slug);
  if (!debut) {
    throw new Error(`Missing Smash debut for ${fighter.slug}`);
  }
  return { ...fighter, debut };
});

export const FIGHTER_BY_SLUG = new Map(FIGHTERS.map((f) => [f.slug, f]));

const SLUG_ALIASES = new Map<string, string>();
for (const fighter of FIGHTERS) {
  for (const visual of fighter.visuals ?? []) {
    if (visual.slug !== fighter.slug) SLUG_ALIASES.set(visual.slug, fighter.slug);
  }
  for (const alias of fighter.aliases ?? []) {
    const hyphen = alias.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (hyphen && hyphen !== fighter.slug) SLUG_ALIASES.set(hyphen, fighter.slug);
  }
}

export function canonicalFighterSlug(slug: string): string {
  return SLUG_ALIASES.get(slug) ?? slug;
}

export function fightersForGame(id: SmashGameId, pool: readonly Fighter[] = FIGHTERS): Fighter[] {
  const order = new Map(DEBUT_SLUGS[id].map((slug, index) => [slug, index]));
  return pool
    .filter((fighter) => fighter.debut === id)
    .sort((a, b) => (order.get(a.slug) ?? 0) - (order.get(b.slug) ?? 0));
}

export function getFighter(slug: string): Fighter | undefined {
  return FIGHTER_BY_SLUG.get(canonicalFighterSlug(slug));
}

/** Fold names so "R.O.B.", "Pyra/Mythra", and "Pokémon Trainer" match our slugs. */
export function foldFighterName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "");
}

const FIGHTER_BY_FOLDED = new Map<string, Fighter>();
for (const fighter of FIGHTERS) {
  FIGHTER_BY_FOLDED.set(foldFighterName(fighter.name), fighter);
  FIGHTER_BY_FOLDED.set(foldFighterName(fighter.slug.replace(/-/g, " ")), fighter);
  for (const alias of fighter.aliases ?? []) {
    FIGHTER_BY_FOLDED.set(foldFighterName(alias), fighter);
  }
}

export function fighterFromName(name: string): Fighter | undefined {
  return FIGHTER_BY_FOLDED.get(foldFighterName(name));
}

const SESSION_VISUAL = new Map<string, FighterVisual>();

export function pickFighterVisual(fighter: Fighter): FighterVisual {
  const hit = SESSION_VISUAL.get(fighter.slug);
  if (hit) return hit;
  const options = fighter.visuals;
  const visual = options?.length
    ? options[Math.floor(Math.random() * options.length)]!
    : { slug: fighter.slug, color: fighter.color, colorDeep: fighter.colorDeep };
  SESSION_VISUAL.set(fighter.slug, visual);
  return visual;
}

export function visualAssetSlug(slug: string): string {
  const fighter = getFighter(slug);
  return fighter ? pickFighterVisual(fighter).slug : slug;
}

export function fighterIconSrc(slug: string): string {
  return `/icons/${visualAssetSlug(slug)}.png`;
}

export function fighterHeadSrc(slug: string): string {
  return `/heads/${visualAssetSlug(slug)}.png`;
}

export function fighterMatchesQuery(fighter: Fighter, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const slugQ = q.replace(/\s+/g, "-");
  return (
    fighter.name.toLowerCase().includes(q) ||
    fighter.slug.includes(slugQ) ||
    fighter.monogram.toLowerCase().includes(q) ||
    fighter.series.toLowerCase().includes(q) ||
    (fighter.aliases ?? []).some((alias) => alias.toLowerCase().includes(q))
  );
}

export function pickRandomFighter(excludeSlug?: string): Fighter {
  const pool = excludeSlug ? FIGHTERS.filter((f) => f.slug !== excludeSlug) : FIGHTERS;
  return pool[Math.floor(Math.random() * pool.length)]!;
}

/** Roster order: Smash 64 → Ultimate, same grouping as the home grid. */
const ROSTER: Fighter[] = SMASH_GAMES.flatMap((game) => fightersForGame(game.id));

export function adjacentFighter(slug: string, step: -1 | 1): Fighter {
  const index = ROSTER.findIndex((fighter) => fighter.slug === slug);
  const from = index < 0 ? 0 : index;
  return ROSTER[(from + step + ROSTER.length) % ROSTER.length]!;
}
