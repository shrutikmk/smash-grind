import type { Fighter } from "../data/fighters";
import type { MainSlug } from "../data/mains";
import type { FighterVods } from "../lib/useFighterVods";

export type CharacterOutlet = {
  fighter: Fighter;
  main: MainSlug;
  storeId: string;
};

export type VodsOutlet = CharacterOutlet & FighterVods;
