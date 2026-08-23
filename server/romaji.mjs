// Kana ↔ romaji so "shirayuki" matches シラユキ / しらゆき.
const HIRA_START = 0x3041;
const KATA_START = 0x30a1;
const KANA_COUNT = 0x5e;

const DIGRAPHS = [
  ["きゃ", "kya"],
  ["きゅ", "kyu"],
  ["きょ", "kyo"],
  ["しゃ", "sha"],
  ["しゅ", "shu"],
  ["しょ", "sho"],
  ["ちゃ", "cha"],
  ["ちゅ", "chu"],
  ["ちょ", "cho"],
  ["にゃ", "nya"],
  ["にゅ", "nyu"],
  ["にょ", "nyo"],
  ["ひゃ", "hya"],
  ["ひゅ", "hyu"],
  ["ひょ", "hyo"],
  ["みゃ", "mya"],
  ["みゅ", "myu"],
  ["みょ", "myo"],
  ["りゃ", "rya"],
  ["りゅ", "ryu"],
  ["りょ", "ryo"],
  ["ぎゃ", "gya"],
  ["ぎゅ", "gyu"],
  ["ぎょ", "gyo"],
  ["じゃ", "ja"],
  ["じゅ", "ju"],
  ["じょ", "jo"],
  ["びゃ", "bya"],
  ["びゅ", "byu"],
  ["びょ", "byo"],
  ["ぴゃ", "pya"],
  ["ぴゅ", "pyu"],
  ["ぴょ", "pyo"],
  ["ふぁ", "fa"],
  ["ふぃ", "fi"],
  ["ふぇ", "fe"],
  ["ふぉ", "fo"],
  ["てぃ", "ti"],
  ["でぃ", "di"],
  ["うぃ", "wi"],
  ["うぇ", "we"],
  ["うぉ", "wo"],
  ["ゔぁ", "va"],
  ["ゔぃ", "vi"],
  ["ゔ", "vu"],
  ["ゔぇ", "ve"],
  ["ゔぉ", "vo"],
];

const MONO = {
  あ: "a",
  い: "i",
  う: "u",
  え: "e",
  お: "o",
  か: "ka",
  き: "ki",
  く: "ku",
  け: "ke",
  こ: "ko",
  さ: "sa",
  し: "shi",
  す: "su",
  せ: "se",
  そ: "so",
  た: "ta",
  ち: "chi",
  つ: "tsu",
  て: "te",
  と: "to",
  な: "na",
  に: "ni",
  ぬ: "nu",
  ね: "ne",
  の: "no",
  は: "ha",
  ひ: "hi",
  ふ: "fu",
  へ: "he",
  ほ: "ho",
  ま: "ma",
  み: "mi",
  む: "mu",
  め: "me",
  も: "mo",
  や: "ya",
  ゆ: "yu",
  よ: "yo",
  ら: "ra",
  り: "ri",
  る: "ru",
  れ: "re",
  ろ: "ro",
  わ: "wa",
  ゐ: "wi",
  ゑ: "we",
  を: "o",
  ん: "n",
  が: "ga",
  ぎ: "gi",
  ぐ: "gu",
  げ: "ge",
  ご: "go",
  ざ: "za",
  じ: "ji",
  ず: "zu",
  ぜ: "ze",
  ぞ: "zo",
  だ: "da",
  ぢ: "ji",
  づ: "zu",
  で: "de",
  ど: "do",
  ば: "ba",
  び: "bi",
  ぶ: "bu",
  べ: "be",
  ぼ: "bo",
  ぱ: "pa",
  ぴ: "pi",
  ぷ: "pu",
  ぺ: "pe",
  ぽ: "po",
  ぁ: "a",
  ぃ: "i",
  ぅ: "u",
  ぇ: "e",
  ぉ: "o",
  ゃ: "ya",
  ゅ: "yu",
  ょ: "yo",
  ゎ: "wa",
};

const ROMAJI_TO_HIRA = [
  ...DIGRAPHS.map(([hira, roma]) => [roma, hira]),
  ["kka", "っか"],
  ["kki", "っき"],
  ["kku", "っく"],
  ["kke", "っけ"],
  ["kko", "っこ"],
  ["ssa", "っさ"],
  ["sshi", "っし"],
  ["ssu", "っす"],
  ["sse", "っせ"],
  ["sso", "っそ"],
  ["tta", "った"],
  ["cchi", "っち"],
  ["ttsu", "っつ"],
  ["tte", "って"],
  ["tto", "っと"],
  ["ppa", "っぱ"],
  ["ppi", "っぴ"],
  ["ppu", "っぷ"],
  ["ppe", "っぺ"],
  ["ppo", "っぽ"],
  ["shi", "し"],
  ["chi", "ち"],
  ["tsu", "つ"],
  ["fu", "ふ"],
  ["ji", "じ"],
  ["si", "し"],
  ["ti", "ち"],
  ["tu", "つ"],
  ["hu", "ふ"],
  ["zi", "じ"],
  ["sha", "しゃ"],
  ["shu", "しゅ"],
  ["sho", "しょ"],
  ["sya", "しゃ"],
  ["syu", "しゅ"],
  ["syo", "しょ"],
  ["cha", "ちゃ"],
  ["chu", "ちゅ"],
  ["cho", "ちょ"],
  ["tya", "ちゃ"],
  ["tyu", "ちゅ"],
  ["tyo", "ちょ"],
  ["ja", "じゃ"],
  ["ju", "じゅ"],
  ["jo", "じょ"],
  ["zya", "じゃ"],
  ["zyu", "じゅ"],
  ["zyo", "じょ"],
  ...Object.entries(MONO).map(([hira, roma]) => [roma, hira]),
  ["nn", "ん"],
  ["n", "ん"],
].sort((a, b) => b[0].length - a[0].length);

export function kataToHira(value) {
  let out = "";
  for (const char of String(value || "")) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0x30fc) {
      out += char;
      continue;
    }
    if (code >= KATA_START && code < KATA_START + KANA_COUNT) {
      out += String.fromCodePoint(code - (KATA_START - HIRA_START));
    } else {
      out += char;
    }
  }
  return out;
}

export function hiraToKata(value) {
  let out = "";
  for (const char of String(value || "")) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= HIRA_START && code < HIRA_START + KANA_COUNT) {
      out += String.fromCodePoint(code + (KATA_START - HIRA_START));
    } else {
      out += char;
    }
  }
  return out;
}

export function kanaToRomaji(value) {
  const hira = kataToHira(String(value || "").normalize("NFKC"));
  let out = "";
  let i = 0;
  while (i < hira.length) {
    const char = hira[i] ?? "";
    if (char === "っ") {
      const next = hira.slice(i + 1, i + 3);
      const digraph = DIGRAPHS.find(([kana]) => next.startsWith(kana));
      const roma = digraph?.[1] ?? MONO[hira[i + 1] ?? ""];
      if (roma) {
        out += roma[0] === "c" ? "t" : roma[0];
        i += 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (char === "ー") {
      const prev = out.match(/[aeiou]$/i)?.[0];
      if (prev) out += prev;
      i += 1;
      continue;
    }
    const two = hira.slice(i, i + 2);
    const digraph = DIGRAPHS.find(([kana]) => kana === two);
    if (digraph) {
      out += digraph[1];
      i += 2;
      continue;
    }
    const mono = MONO[char];
    if (mono) {
      out += mono;
      i += 1;
      continue;
    }
    out += char;
    i += 1;
  }
  return out.replace(/n(?=[aiueoy])/g, "n'");
}

export function romajiToHiragana(value) {
  const raw = String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’]/g, "");
  let out = "";
  let i = 0;
  while (i < raw.length) {
    if (raw[i] === " " || raw[i] === "-") {
      i += 1;
      continue;
    }
    if (raw[i] && /[^a-z]/.test(raw[i])) {
      out += raw[i];
      i += 1;
      continue;
    }
    let matched = false;
    for (const [roma, hira] of ROMAJI_TO_HIRA) {
      if (raw.startsWith(roma, i)) {
        out += hira;
        i += roma.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out += raw[i];
      i += 1;
    }
  }
  return out;
}

export function foldSearch(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9\u3040-\u30ff]+/g, "");
}

export function searchKeys(value) {
  const text = String(value || "").normalize("NFKC");
  const folded = foldSearch(text);
  const roma = foldSearch(kanaToRomaji(text));
  const collapsed = roma.replace(/([aeiou])\1+/g, "$1");
  const hira = foldSearch(romajiToHiragana(text));
  const kata = foldSearch(hiraToKata(romajiToHiragana(text)));
  return [...new Set([folded, roma, collapsed, hira, kata].filter(Boolean))];
}

export function textMatchesQuery(text, query) {
  const needle = String(query || "").trim();
  if (!needle) return true;
  const needles = searchKeys(needle);
  const haystacks = searchKeys(text);
  return needles.some((n) => haystacks.some((h) => h.includes(n)));
}
