import { fromIndexed, type Sprite } from "./compile";
import { s } from "./s";

/**
 * Sheet cells that extract wrong — redrawn at banner size.
 * Marth's sheet cell is a Mega Man helmet on a tunic; use a Lucina-style
 * swordsman (same sheet language) with Marth's gold circlet and royal blue.
 * Meta Knight's extract flattens to a 13px smear; redraw from the clean reference.
 */
export const overrides: Record<string, Sprite> = {
  marth: fromIndexed(
    "marth",
    [
      "#9aa4b4",
      "#1a1220",
      "#4a4868",
      "#2a4080",
      "#d8dce8",
      "#101848",
      "#2a48a8",
      "#4a3080",
      "#2a1848",
      "#f0e6dc",
      "#8a4858",
      "#b01828",
      "#e0c060",
    ],
    ".......01112....\n.......3C0CC0...\n02....566666016.\n023..28C3C6641..\n095..785758681..\n.993.78009413...\n.990.78099486...\n.299.37014868...\n.841656211161...\n.881163906636...\n.765133A06331...\n.117755803301...\n..1407158334499.\n..282111AAB00492\n..067BB602AA129.\n.332BB1186754...\n.63ABB8111122...\n.337B140B1592...\n.6316631B1636.2.\n.5111112.111115.",
    { keepHalo: true },
  ),
  "meta-knight": s(
    "meta-knight",
    {
      P: "#5a1078",
      p: "#c430c8",
      D: "#2a0838",
      W: "#f4f4fc",
      w: "#b8b0c8",
      Y: "#f0c830",
      G: "#ececf4",
    },
    `
WW........Kp.pK......
WWwK.....KPPPPPK.....
.WwWK...KPPPPPPPK....
..WwK..KPPWWWWPPK....
...WGKKPWYYKYYWwK....
....GKKPWwwwwwwPK....
......KKDpPPPPpDK....
......KD.KPPPK.KDK...
.......KpK...KpK.....
.......KKK...KKK.....
`,
  ),
};
