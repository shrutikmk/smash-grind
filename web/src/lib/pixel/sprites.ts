import { FIGHTERS } from "../../data/fighters";
import { compile, type Sprite } from "./compile";
import { dlc } from "./dlc";
import { EXTRACTED } from "./extracted";
import { overrides } from "./overrides";
import { K } from "./s";

const ALL: Record<string, Sprite> = {
  ...EXTRACTED,
  ...dlc,
  ...overrides,
};

const FALLBACK = compile(
  { K, A: "#8a8490", w: "#fff6ee", E: "#1a1220" },
  `
....KKKKKK....
...KAAAAAAK...
..KAwEAAEwAK..
.KAAAAAAAAAK..
..KKAAAAKK....
.KAAAAAAAAK...
K.KAAAAAAK.K..
KAK.KKKK.KAK..
AAK......KAA..
KK........KK..
.KAAK....KAAK.
..KK......KK..
`,
  { id: "fallback" },
);

export function getSprite(slug: string): Sprite {
  return ALL[slug] ?? FALLBACK;
}

export function missingSprites(): string[] {
  return FIGHTERS.flatMap((fighter) => (fighter.visuals?.map((item) => item.slug) ?? [fighter.slug])).filter(
    (slug) => !ALL[slug],
  );
}

if (import.meta.env.DEV) {
  const missing = missingSprites();
  if (missing.length > 0) {
    console.warn("Missing pixel sprites", missing);
  }
}
