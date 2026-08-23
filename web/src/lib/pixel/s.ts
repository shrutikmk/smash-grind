import { compile, type Pal, type Sprite } from "./compile";

export const K = "#1a1220";

export function s(
  id: string,
  pal: Pal,
  body: string,
  extra?: { act?: string; mark?: string; float?: boolean },
): Sprite {
  return compile({ K, ...pal }, body, { ...extra, id });
}
