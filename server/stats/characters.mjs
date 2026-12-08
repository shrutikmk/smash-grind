// Map start.gg Ultimate character names onto Smash Grind head-icon slugs.
export function foldName(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "");
}

const ROSTER = [
  ["mario", "Mario"],
  ["donkey-kong", "Donkey Kong"],
  ["link", "Link"],
  ["samus", "Samus"],
  ["yoshi", "Yoshi"],
  ["kirby", "Kirby"],
  ["fox", "Fox"],
  ["pikachu", "Pikachu"],
  ["luigi", "Luigi"],
  ["ness", "Ness"],
  ["captain-falcon", "Captain Falcon"],
  ["jigglypuff", "Jigglypuff"],
  ["peach", "Peach"],
  ["bowser", "Bowser"],
  ["ice-climbers", "Ice Climbers"],
  ["sheik", "Sheik"],
  ["zelda", "Zelda"],
  ["dr-mario", "Dr. Mario"],
  ["pichu", "Pichu"],
  ["falco", "Falco"],
  ["marth", "Marth"],
  ["lucina", "Lucina"],
  ["young-link", "Young Link"],
  ["ganondorf", "Ganondorf"],
  ["mewtwo", "Mewtwo"],
  ["roy", "Roy"],
  ["chrom", "Chrom"],
  ["mr-game-and-watch", "Mr. Game & Watch"],
  ["meta-knight", "Meta Knight"],
  ["pit", "Pit"],
  ["zero-suit-samus", "Zero Suit Samus"],
  ["wario", "Wario"],
  ["snake", "Snake"],
  ["ike", "Ike"],
  ["pokemon-trainer", "Pokémon Trainer"],
  ["diddy-kong", "Diddy Kong"],
  ["lucas", "Lucas"],
  ["sonic", "Sonic"],
  ["king-dedede", "King Dedede"],
  ["olimar", "Olimar"],
  ["lucario", "Lucario"],
  ["rob", "R.O.B."],
  ["toon-link", "Toon Link"],
  ["wolf", "Wolf"],
  ["villager", "Villager"],
  ["mega-man", "Mega Man"],
  ["wii-fit-trainer", "Wii Fit Trainer"],
  ["rosalina-and-luma", "Rosalina & Luma"],
  ["little-mac", "Little Mac"],
  ["greninja", "Greninja"],
  ["palutena", "Palutena"],
  ["pac-man", "Pac-Man"],
  ["robin", "Robin"],
  ["shulk", "Shulk"],
  ["bowser-jr", "Bowser Jr."],
  ["duck-hunt", "Duck Hunt"],
  ["ryu", "Ryu"],
  ["ken", "Ken"],
  ["cloud", "Cloud"],
  ["corrin", "Corrin"],
  ["bayonetta", "Bayonetta"],
  ["inkling", "Inkling"],
  ["ridley", "Ridley"],
  ["belmonts", "Belmonts"],
  ["king-k-rool", "King K. Rool"],
  ["isabelle", "Isabelle"],
  ["incineroar", "Incineroar"],
  ["piranha-plant", "Piranha Plant"],
  ["joker", "Joker"],
  ["hero", "Hero"],
  ["banjo-and-kazooie", "Banjo & Kazooie"],
  ["terry", "Terry"],
  ["byleth", "Byleth"],
  ["min-min", "Min Min"],
  ["steve", "Steve"],
  ["sephiroth", "Sephiroth"],
  ["pyra-mythra", "Pyra/Mythra"],
  ["kazuya", "Kazuya"],
  ["sora", "Sora"],
  ["mii-brawler", "Mii Brawler"],
  ["mii-swordfighter", "Mii Swordfighter"],
  ["mii-gunner", "Mii Gunner"],
];

const EXTRA_ALIASES = [
  ["peach", "Daisy"],
  ["samus", "Dark Samus"],
  ["pit", "Dark Pit"],
  ["belmonts", "Simon", "Richter", "Belmont", "Simon Belmont", "Richter Belmont"],
  ["rob", "ROB", "Rob"],
  ["mr-game-and-watch", "Game & Watch", "Game and Watch", "GnW", "G&W"],
  ["pokemon-trainer", "Pokemon Trainer", "PT"],
  ["rosalina-and-luma", "Rosalina", "Rosalina and Luma"],
  ["banjo-and-kazooie", "Banjo and Kazooie", "Banjo-Kazooie"],
  ["pyra-mythra", "Pyra", "Mythra", "Aegis", "Pyra and Mythra"],
  ["zero-suit-samus", "ZSS"],
  ["bowser-jr", "Bowser Jr", "Bowser Junior"],
  ["king-k-rool", "King K Rool", "K Rool"],
  ["dr-mario", "Dr Mario", "Doc"],
  ["pac-man", "Pacman", "PAC-MAN"],
  ["piranha-plant", "Plant"],
  ["ice-climbers", "Icies", "ICs"],
];

const SLUG_ALIASES = new Map([
  ["daisy", "peach"],
  ["dark-samus", "samus"],
  ["dark-pit", "pit"],
  ["simon", "belmonts"],
  ["richter", "belmonts"],
]);

const BY_FOLD = new Map();
const BY_SLUG = new Map();

for (const [slug, name] of ROSTER) {
  const row = { slug, name };
  BY_SLUG.set(slug, row);
  BY_FOLD.set(foldName(name), row);
  BY_FOLD.set(foldName(slug.replace(/-/g, " ")), row);
}
for (const [slug, ...aliases] of EXTRA_ALIASES) {
  const row = BY_SLUG.get(slug);
  if (!row) continue;
  for (const alias of aliases) BY_FOLD.set(foldName(alias), row);
}

export function canonicalCharacterSlug(slug) {
  const raw = String(slug || "");
  return SLUG_ALIASES.get(raw) || raw;
}

export function characterFromName(name) {
  const folded = foldName(name);
  if (!folded) return null;
  return BY_FOLD.get(folded) || null;
}

export function characterFromSlug(slug) {
  const raw = String(slug || "");
  const canonical = canonicalCharacterSlug(raw);
  return BY_SLUG.get(canonical) || BY_FOLD.get(foldName(canonical)) || BY_FOLD.get(foldName(raw)) || null;
}
