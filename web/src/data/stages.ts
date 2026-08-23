export type LegalStage = {
  id: string;
  name: string;
  shortName: string;
};

/** Current Ultimate legal starter / counterpick set. */
export const LEGAL_STAGES: readonly LegalStage[] = [
  { id: "battlefield", name: "Battlefield", shortName: "BF" },
  { id: "final-destination", name: "Final Destination", shortName: "FD" },
  { id: "small-battlefield", name: "Small Battlefield", shortName: "SBF" },
  { id: "town-and-city", name: "Town and City", shortName: "T&C" },
  { id: "smashville", name: "Smashville", shortName: "SV" },
  { id: "kalos-pokemon-league", name: "Kalos Pokémon League", shortName: "Kalos" },
  { id: "pokemon-stadium-2", name: "Pokémon Stadium 2", shortName: "PS2" },
  { id: "hollow-bastion", name: "Hollow Bastion", shortName: "HB" },
];

export const LEGAL_STAGE_IDS = LEGAL_STAGES.map((stage) => stage.id);

export function stageImageSrc(id: string): string {
  return `/stages/${id}.jpg`;
}

export function getLegalStage(id: string): LegalStage | undefined {
  return LEGAL_STAGES.find((stage) => stage.id === id);
}
