import { s } from "./s";

/** Last four DLC fighters — the sheet only has colored silhouettes for these. */
export const dlc = {
  sephiroth: s(
    "sephiroth",
    {
      W: "#eef0f6",
      w: "#b0b4c4",
      h: "#787e90",
      S: "#f0d0b8",
      s: "#c89078",
      G: "#20c8c8",
      P: "#c8ccd6",
      p: "#888e9e",
      C: "#1c1c26",
      c: "#383846",
      n: "#0c0c12",
      B: "#c4a060",
      b: "#8a7040",
      L: "#e8ecf4",
      l: "#969ca8",
    },
    `
.....KKKh...........
...KWWwWWwK.........
...KWWWWWwKh........
...KWwSSSwKw........
....KGSSSKKwK.......
...pPPcccPPPhK......
..KppSPPPSsPww......
..KKccccccKc.w......
.KKKccccccK..w......
.nKKcCccccK.Kw......
KnKKcKccccKKbBL.....
K..KcK...cK.K.Ll....
...Kcc..KcK...Ll....
..Kccc..Kccc....L...
..KP.K....Pcw....l..
..KP.K....Pcwh...Ll.
...ccK...ccK.w.....L
..KnnK...nnKw.......
..KnnK...nnn........
..KKK....KKK........
`,
  ),
  "pyra-mythra": s(
    "pyra-mythra",
    {
      H: "#e42848",
      h: "#a01430",
      R: "#d02040",
      r: "#f46078",
      Y: "#f0d040",
      y: "#c09828",
      T: "#20e0d0",
      t: "#18a090",
      S: "#f4c8a8",
      s: "#d09070",
      N: "#14141a",
      n: "#363640",
      W: "#f8f4ec",
      E: "#2a1414",
    },
    `
......KYyYK......
......YHHHYK.....
.....KHHS.Hh.....
.....KHEWSHh.....
......KSSsKK.....
...KyRHHHHHrK....
...KRH.TT.NHK....
...KRHNNNNNHK....
....K.NHHNK......
KNn...RHHRK..KNK.
NTTNK.RHHRK.NTTNK
KNnNK.KSS..KntN..
.KNK..SS.SK.KNn..
..KK..HH.HHK.KN..
.....KHH.HHR.....
.....KYY.YYy.....
.....KHH.HHR.....
.....KHH.HHR.....
......KK.KKK.....
`,
  ),
  kazuya: s(
    "kazuya",
    {
      H: "#141018",
      h: "#3a384c",
      S: "#e8b090",
      s: "#c08060",
      d: "#8a5444",
      x: "#8a3028",
      R: "#d01818",
      r: "#901018",
      u: "#f4f0ec",
      W: "#f0ece4",
      w: "#c0b8ac",
      g: "#9098a8",
      P: "#5a2468",
      p: "#321440",
      F: "#e85820",
      f: "#a82818",
      n: "#7a2020",
      E: "#2a1414",
    },
    `
....K.KK.h...
...HHHHHHHK..
...HHKSSShK..
.KRK.ESS.hK..
KrR.KsxuS....
.KKKsSSSs....
...sSSSSs.KRK
...pPPPPPKKR.
...P.PpP.K...
..KWKp.pWK...
.KWgK...KWWK.
KWWK.....WFf.
KwW......KfF.
KSS......KdS.
.KK.......KK.
`,
  ),
  sora: s(
    "sora",
    {
      H: "#a66848",
      h: "#5a3020",
      L: "#d8b088",
      S: "#f0c8a0",
      s: "#c89070",
      E: "#3a6ad0",
      W: "#ecf0f8",
      R: "#c42828",
      r: "#881818",
      N: "#18161e",
      n: "#323044",
      p: "#585670",
      Y: "#f0b030",
      y: "#c08020",
      l: "#b0b4c0",
      C: "#6a4830",
      m: "#c8ccd6",
    },
    `
.WW.........K.LK.h.
WW.K......KHHHHHHK.
.WlK......KHKSSHHK.
..lY......KKEWSsHK.
...Yy.....KrYYYRr..
...KYYYK.KNRRRRRN..
...KY.SY.KNNYYN.N..
.....lK.....KnK.K..
.....l....KpnKKnpK.
.....l...KnnpKKpnnK
.....m...KNK....KNK
.........KNK....KYK
.........KNK..C.KNK
..........K......K.
`,
  ),
};
