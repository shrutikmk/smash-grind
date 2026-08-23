#!/usr/bin/env python3
"""Extract Smash Ultimate 8-bit sprites from the roster sheet into TypeScript."""

from __future__ import annotations

from pathlib import Path

from PIL import Image

SHEET = Path(
    "/Users/shrutikmk/.cursor/projects/Users-shrutikmk-projects-smash-grind/assets/image-ccb1dace-c1c8-41eb-ad07-2ac3f66505d8.png"
)
OUT_TS = Path("/Users/shrutikmk/projects/smash-grind/web/src/lib/pixel/extracted.ts")
PREVIEW = Path("/tmp/extracted-preview")
COLS = 11
MAX_H = 20
MAX_W = 18
# Extra crop (left, top, right, bottom) so weapons aren't sliced at the cell edge.
CROP_PAD = {
    # Keep the white sash and face. Stay off Banjo — the blade is in-cell.
    "hero": (2, 6, 0, 6),
    "bowser": (14, 2, 22, 8),
    # Bowser's shell on the left; Nana overflows into Sheik — take the pair only.
    "ice-climbers": (-12, 6, 24, 8),
    # Nana sits in the left of this cell — start after her, keep the crouch.
    "sheik": (-38, 4, 24, 8),
    # Sheik sits in the left of this cell — start after the gap, keep the full dress.
    "zelda": (-30, 2, 8, 4),
    # Zelda ends just before this cell's gap — keep Doc's nose, coat, and hair.
    "dr-mario": (-16, 8, 2, 8),
    # Dedede sits in the left of this cell — keep Olimar + Pikmin.
    "olimar": (-10, 10, 10, 8),
    # Tall dress + Luma; pad past the row band so the hem isn't sliced.
    "rosalina-and-luma": (4, 6, 8, 12),
    # Wide crouch; tongue trails into Little Mac, Mii Brawler on the right.
    "greninja": (12, 6, -2, 10),
    # Snout into Inkling, tail into Simon, crest above the band. Stay off leftover.
    "ridley": (16, 10, 6, 8),
    # Marth's cape sits in the left of this cell — start after the gap, keep hat + sword.
    "young-link": (-8, 6, 0, 8),
    # Meta Knight sits in the left of this cell — keep the white tunic and wings.
    "pit": (-16, 4, 4, 6),
    # Snake leftover left, Pokémon Trainer right — keep Ragnell and the cape.
    "ike": (5, 4, -4, 6),
    # Jump pose — skip the 2× crush so the V-arms and tucked knee stay readable.
    "mega-man": (-4, 4, 2, 6),
    # Tall staff + white gown; pad the orb and hem, stay off Mii Gunner / Pac-Man.
    "palutena": (4, 10, 4, 8),
    # White hair + navy coat; stay off Shulk's Monado on the right.
    "robin": (2, 8, 0, 8),
    # Shulk leftover left; keep the white clown car, bib, and propeller.
    "bowser-jr": (-12, 6, 0, 6),
    # Yato reaches into Cloud; stay off Bayonetta. Keep white hair.
    "corrin": (8, 8, -4, 6),
    # Corrin leftover left; keep glasses and white gloves. Stay off Inkling.
    "bayonetta": (-10, 6, 0, 6),
    # Ridley snout sits in the right of this cell; keep tentacles, mask, and green.
    "inkling": (4, 6, -18, 6),
    # Keep the white cap panel and shirt. Stay off Byleth on the right.
    "terry": (2, 6, 0, 6),
    # Ridley leftover left; keep blonde hair, pauldrons, and pale skin.
    "simon": (-8, 6, 0, 6),
    # Daisy leftover left; stay off Chrom. Keep white headband and sash.
    "richter": (2, 6, -4, 6),
    # Falchion reaches into Richter; stay off Dark Samus. Keep cape and boots.
    "chrom": (12, 8, 0, 6),
    # Chrom leftover left; keep visor, cannon highlight, and hover pose. Stay off Ken.
    "dark-samus": (-14, 8, -2, 6),
    # Dark Samus leftover left; keep blonde hair, red gi, and skin. Last cell.
    "ken": (-14, 8, 2, 6),
    # Keep crown, gold belly, white eyes/claws, and red cape. Stay off Isabelle.
    "king-k-rool": (0, 8, 4, 6),
    # Incineroar leftover left; keep spots, white lips/teeth, and pot. Stay off Joker.
    "piranha-plant": (-14, 8, 0, 6),
    # Piranha leftover left; keep white mask, red gloves, and coat. Stay off Hero.
    "joker": (-16, 8, 0, 6),
    # Hero leftover left; keep muzzle, yellow shorts, backpack, and Kazooie. Stay off Terry.
    "banjo-and-kazooie": (-16, 8, 0, 6),
    # Dragon ARM into Byleth, Ramram into Steve. Keep beanie, blonde, skin, and logo.
    "min-min": (8, 8, 4, 6),
}
SKIP_FOREIGN = {
    "hero", "bowser", "ice-climbers", "sheik", "zelda", "dr-mario", "olimar",
    "rosalina-and-luma", "greninja", "ridley", "young-link", "pit", "ike",
    "mega-man", "palutena", "robin", "bowser-jr", "bayonetta", "inkling",
    "terry", "simon", "richter", "chrom", "dark-samus", "ken", "king-k-rool",
    "piranha-plant", "joker", "banjo-and-kazooie", "min-min",
}
# Banner roster scale: default MAX is 18×20. SKIP_HALF keeps detail but must
# still land in this height language or they tower over Mario-class sprites.
#   12–16  lights / kids
#   16–20  normal + echoes matching their base
#   21–22  tall gowns / heavies / hover
# Relatives: Dr. Mario ≈ Mario, Young Link < Link, Pit ≈ Dark Pit,
# Ken = Ryu, Bowser Jr < Bowser, Dark Samus ≈ Samus.
SIZE_CAP = {
    "hero": (20, 21),
    "bowser": (24, 21),
    "ice-climbers": (24, 20),
    "sheik": (16, 20),
    "zelda": (15, 21),
    "dr-mario": (12, 18),
    "olimar": (16, 18),
    "rosalina-and-luma": (20, 21),
    "greninja": (21, 20),
    "ridley": (24, 22),
    "young-link": (16, 18),
    "pit": (16, 20),
    "ike": (21, 21),
    "mega-man": (16, 20),
    "palutena": (20, 22),
    "robin": (16, 20),
    "bowser-jr": (15, 20),
    "corrin": (18, 20),
    "bayonetta": (14, 21),
    "inkling": (16, 20),
    "terry": (16, 20),
    "simon": (15, 20),
    "richter": (15, 20),
    "chrom": (18, 20),
    "dark-samus": (15, 21),
    "ken": (15, 20),
    "king-k-rool": (21, 22),
    "piranha-plant": (16, 20),
    "joker": (15, 20),
    "banjo-and-kazooie": (16, 21),
    "min-min": (24, 20),
}
KEEP_HALO = {"sheik", "zelda", "dr-mario", "ice-climbers", "olimar", "rosalina-and-luma", "greninja", "ridley", "young-link", "pit", "ike", "mega-man", "palutena", "robin", "bowser-jr", "corrin", "bayonetta", "inkling", "terry", "hero", "simon", "richter", "chrom"}
KEEP_WHITE = {"zelda", "dr-mario", "ice-climbers", "young-link", "pit", "ike", "mega-man", "greninja", "palutena", "robin", "bowser-jr", "corrin", "bayonetta", "inkling", "terry", "hero", "ridley", "simon", "richter", "chrom", "dark-samus", "ken", "king-k-rool", "piranha-plant", "joker", "banjo-and-kazooie", "min-min"}
SKIP_HALF = {"zelda", "dr-mario", "ice-climbers", "young-link", "pit", "ike", "mega-man", "greninja", "palutena", "robin", "bowser-jr", "corrin", "bayonetta", "inkling", "terry", "hero", "ridley", "simon", "richter", "chrom", "dark-samus", "ken", "king-k-rool", "piranha-plant", "joker", "banjo-and-kazooie", "min-min"}
QUANT_COLORS = {"ice-climbers": 18, "young-link": 16, "pit": 16, "ike": 16, "mega-man": 16, "greninja": 16, "palutena": 16, "robin": 16, "bowser-jr": 16, "corrin": 16, "bayonetta": 16, "inkling": 16, "terry": 16, "hero": 16, "ridley": 16, "simon": 16, "richter": 16, "chrom": 16, "dark-samus": 16, "ken": 16, "king-k-rool": 16, "piranha-plant": 16, "joker": 16, "banjo-and-kazooie": 16, "min-min": 16}
QUANT_METHOD = {
    "ice-climbers": Image.Quantize.MAXCOVERAGE,
    "young-link": Image.Quantize.MAXCOVERAGE,
    "pit": Image.Quantize.MAXCOVERAGE,
    "ike": Image.Quantize.MAXCOVERAGE,
    "mega-man": Image.Quantize.MAXCOVERAGE,
    "greninja": Image.Quantize.MAXCOVERAGE,
    "palutena": Image.Quantize.MAXCOVERAGE,
    "robin": Image.Quantize.MAXCOVERAGE,
    "bowser-jr": Image.Quantize.MAXCOVERAGE,
    "corrin": Image.Quantize.MAXCOVERAGE,
    "bayonetta": Image.Quantize.MAXCOVERAGE,
    "inkling": Image.Quantize.MAXCOVERAGE,
    "terry": Image.Quantize.MAXCOVERAGE,
    "hero": Image.Quantize.MAXCOVERAGE,
    "ridley": Image.Quantize.MAXCOVERAGE,
    "simon": Image.Quantize.MAXCOVERAGE,
    "richter": Image.Quantize.MAXCOVERAGE,
    "chrom": Image.Quantize.MAXCOVERAGE,
    "dark-samus": Image.Quantize.MAXCOVERAGE,
    "ken": Image.Quantize.MAXCOVERAGE,
    "king-k-rool": Image.Quantize.MAXCOVERAGE,
    "piranha-plant": Image.Quantize.MAXCOVERAGE,
    "joker": Image.Quantize.MAXCOVERAGE,
    "banjo-and-kazooie": Image.Quantize.MAXCOVERAGE,
    "min-min": Image.Quantize.MAXCOVERAGE,
}
ROTOR = {"bowser-jr"}
DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
FLOATS = {"mega-man", "dark-samus"}

# 11×8 sheet order: CSS roster without most echoes (Ken skipped with the other
# echoes). Ivysaur/Charizard sit after Pokémon Trainer and are dropped.
ORDER: list[str | None] = [
    # row 0
    "mario", "donkey-kong", "link", "samus", "yoshi", "kirby", "fox", "pikachu",
    "luigi", "ness", "captain-falcon",
    # row 1
    "jigglypuff", "peach", "bowser", "ice-climbers", "sheik", "zelda", "dr-mario",
    "pichu", "falco", "marth", "young-link",
    # row 2
    "ganondorf", "mewtwo", "roy", "mr-game-and-watch", "meta-knight", "pit",
    "zero-suit-samus", "wario", "snake", "ike", "pokemon-trainer",
    # row 3 (first two are Ivysaur / Charizard extras)
    None, None, "diddy-kong", "lucas", "sonic", "king-dedede", "olimar",
    "lucario", "rob", "toon-link", "wolf",
    # row 4
    "villager", "mega-man", "wii-fit-trainer", "rosalina-and-luma", "little-mac",
    "greninja", "mii-brawler", "mii-swordfighter", "mii-gunner", "palutena",
    "pac-man",
    # row 5
    "robin", "shulk", "bowser-jr", "duck-hunt", "ryu", "cloud", "corrin",
    "bayonetta", "inkling", "ridley", "simon",
    # row 6
    "king-k-rool", "isabelle", "incineroar", "piranha-plant", "joker", "hero",
    "banjo-and-kazooie", "terry", "byleth", "min-min", "steve",
    # row 7
    # silhouettes — drawn by hand in dlc.ts
    None, None, None, None, "lucina", "dark-pit", "daisy", "richter",
    "chrom", "dark-samus", "ken",
]


def luma(c: tuple[int, ...]) -> float:
    r, g, b = c[:3]
    return 0.299 * r + 0.587 * g + 0.114 * b


def sat(c: tuple[int, ...]) -> float:
    r, g, b = (int(v) for v in c[:3])
    mx, mn = max(r, g, b), min(r, g, b)
    return 0.0 if mx == 0 else (mx - mn) / mx


def is_canvas(c: tuple[int, ...]) -> bool:
    return c[0] == 255 and c[1] == 255 and c[2] == 255


def is_paper(c: tuple[int, ...]) -> bool:
    """The sheet's white page, not a white glove or lab coat."""
    if is_canvas(c):
        return True
    return luma(c) >= 242 and sat(c) < 0.08


def is_halo(c: tuple[int, ...]) -> bool:
    """Anti-aliased mix of page + outline; safe to nibble from the outside."""
    L = luma(c)
    S = sat(c)
    return L >= 198 and S < 0.26 or L >= 186 and S < 0.16


def is_outline_pixel(c: tuple[int, ...]) -> bool:
    return luma(c) < 58 or (c[0] + c[1] + c[2]) < 85


def hex_color(c: tuple[int, ...]) -> str:
    r, g, b = c[:3]
    if r + g + b < 72:
        return "#1a1220"
    return f"#{r:02x}{g:02x}{b:02x}"


def bands(dens: list[int], thresh: int) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    inside = False
    start = 0
    for i, d in enumerate(dens):
        if d > thresh and not inside:
            start = i
            inside = True
        elif d <= thresh and inside:
            out.append((start, i - 1))
            inside = False
    if inside:
        out.append((start, len(dens) - 1))
    return out


def preserve_interior_white(im: Image.Image, fill: tuple[int, int, int] = (244, 236, 232)) -> Image.Image:
    """Keep enclosed white (Zelda's skirt). Flood page from the edges; no halo nibble."""
    rgb = im.convert("RGB")
    w, h = rgb.size
    px = rgb.load()
    gone = [[False] * w for _ in range(h)]
    stack: list[tuple[int, int]] = []

    def push(x: int, y: int) -> None:
        if gone[y][x] or not is_paper(px[x, y]):
            return
        gone[y][x] = True
        stack.append((x, y))

    for x in range(w):
        push(x, 0)
        push(x, h - 1)
    for y in range(h):
        push(0, y)
        push(w - 1, y)
    while stack:
        x, y = stack.pop()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h:
                push(nx, ny)

    out = Image.new("RGB", (w, h), (255, 255, 255))
    op = out.load()
    for y in range(h):
        for x in range(w):
            if gone[y][x]:
                continue
            c = px[x, y][:3]
            op[x, y] = fill if is_paper(c) else c
    return out


def defringe(im: Image.Image) -> Image.Image:
    """Flood pale background in from the edges so gloves/shirts stay."""
    rgb = im.convert("RGB")
    w, h = rgb.size
    px = rgb.load()
    gone = [[False] * w for _ in range(h)]
    stack: list[tuple[int, int]] = []

    def push(x: int, y: int) -> None:
        if gone[y][x] or not is_paper(px[x, y]):
            return
        gone[y][x] = True
        stack.append((x, y))

    for x in range(w):
        push(x, 0)
        push(x, h - 1)
    for y in range(h):
        push(0, y)
        push(w - 1, y)
    while stack:
        x, y = stack.pop()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h:
                push(nx, ny)

    for _ in range(2):
        extra: list[tuple[int, int]] = []
        for y in range(h):
            for x in range(w):
                if gone[y][x] or is_outline_pixel(px[x, y]):
                    continue
                if not any(
                    (not (0 <= x + dx < w and 0 <= y + dy < h)) or gone[y + dy][x + dx]
                    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                ):
                    continue
                if is_halo(px[x, y]):
                    extra.append((x, y))
        for x, y in extra:
            gone[y][x] = True

    out = Image.new("RGB", (w, h), (255, 255, 255))
    op = out.load()
    for y in range(h):
        for x in range(w):
            if not gone[y][x]:
                op[x, y] = px[x, y]
    return out


def rgb_hue(c: tuple[int, ...]) -> float | None:
    r, g, b = (v / 255.0 for v in c[:3])
    mx, mn = max(r, g, b), min(r, g, b)
    if mx - mn < 0.08:
        return None
    if mx == r:
        h = (g - b) / (mx - mn)
    elif mx == g:
        h = 2 + (b - r) / (mx - mn)
    else:
        h = 4 + (r - g) / (mx - mn)
    return (h * 60) % 360


def hue_diff(a: float, b: float) -> float:
    d = abs(a - b)
    return min(d, 360 - d)


def drop_foreign_edge(im: Image.Image) -> Image.Image:
    """Remove a neighbor's leftover sliver (e.g. Ridley in Inkling's cell)."""
    px = im.load()
    w, h = im.size
    x0, x1 = int(w * 0.28), max(int(w * 0.28) + 1, int(w * 0.72))
    bins = [0] * 12
    for y in range(h):
        for x in range(x0, x1):
            c = px[x, y]
            if is_canvas(c) or is_outline_pixel(c) or sat(c) < 0.25:
                continue
            hh = rgb_hue(c)
            if hh is None:
                continue
            bins[int(hh / 30) % 12] += 1
    if max(bins) == 0:
        return im
    main_h = bins.index(max(bins)) * 30 + 15
    band = max(4, w // 7)
    out = Image.new("RGB", (w, h), (255, 255, 255))
    op = out.load()
    for y in range(h):
        for x in range(w):
            c = px[x, y]
            if is_canvas(c):
                continue
            if x < band or x >= w - band:
                hh = rgb_hue(c)
                if hh is not None and sat(c) > 0.28 and hue_diff(hh, main_h) > 68:
                    continue
            op[x, y] = c[:3]
    return out


def keep_blobs(im: Image.Image) -> Image.Image:
    """Drop leftover pixels from a neighboring cell; keep the main figure(s)."""
    px = im.load()
    w, h = im.size
    seen = [[False] * w for _ in range(h)]
    comps: list[list[tuple[int, int]]] = []
    for y in range(h):
        for x in range(w):
            if seen[y][x] or is_canvas(px[x, y]):
                continue
            stack = [(x, y)]
            seen[y][x] = True
            comp: list[tuple[int, int]] = []
            while stack:
                cx, cy = stack.pop()
                comp.append((cx, cy))
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx] and not is_canvas(px[nx, ny]):
                        seen[ny][nx] = True
                        stack.append((nx, ny))
            comps.append(comp)
    if not comps:
        return im
    comps.sort(key=len, reverse=True)
    main = comps[0]
    keep = set(main)
    edge = max(6, int(w * 0.18))
    for comp in comps[1:]:
        if len(comp) < 12:
            continue
        xs = [p[0] for p in comp]
        on_edge = max(xs) <= edge or min(xs) >= w - edge
        if on_edge and len(comp) < max(18, int(len(main) * 0.32)):
            continue
        keep.update(comp)
    out = Image.new("RGB", (w, h), (255, 255, 255))
    op = out.load()
    for x, y in keep:
        op[x, y] = px[x, y][:3]
    return out


def trim_box(im: Image.Image) -> Image.Image | None:
    px = im.load()
    w, h = im.size
    xs = [x for x in range(w) if any(not is_canvas(px[x, y]) for y in range(h))]
    ys = [y for y in range(h) if any(not is_canvas(px[x, y]) for x in range(w))]
    if not xs or not ys:
        return None
    return im.crop((xs[0], ys[0], xs[-1] + 1, ys[-1] + 1))


def quantize_opaque(
    im: Image.Image,
    colors: int = 12,
    method: Image.Quantize = Image.Quantize.MEDIANCUT,
) -> Image.Image:
    px = im.load()
    w, h = im.size
    pts = [(x, y) for y in range(h) for x in range(w) if not is_canvas(px[x, y])]
    if not pts:
        return im
    strip = Image.new("RGB", (len(pts), 1))
    sp = strip.load()
    for i, (x, y) in enumerate(pts):
        sp[i, 0] = px[x, y][:3]
    q = strip.quantize(
        colors=min(colors, len(pts)),
        method=method,
        dither=Image.Dither.NONE,
    ).convert("RGB")
    qp = q.load()
    out = Image.new("RGB", (w, h), (255, 255, 255))
    op = out.load()
    for i, (x, y) in enumerate(pts):
        op[x, y] = qp[i, 0]
    return out


def fit(im: Image.Image, max_w: int = MAX_W, max_h: int = MAX_H, half: bool = True) -> Image.Image:
    w, h = im.size
    if half and (h >= 30 or w >= 28):
        im = im.resize((max(1, round(w / 2)), max(1, round(h / 2))), Image.Resampling.NEAREST)
        w, h = im.size
    if h <= max_h and w <= max_w:
        return im
    scale = min(max_h / h, max_w / w)
    return im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.Resampling.NEAREST)


def finish_olimar(im: Image.Image) -> Image.Image:
    """Nearest-neighbor downsample breaks the antenna stem — draw it back."""
    stem = (0x3B, 0x27, 0x1A)
    tip = (0x93, 0x1A, 0x0B)
    px = im.load()
    w, h = im.size

    def canvas(x: int, y: int) -> bool:
        return is_canvas(px[x, y])

    # Highest antenna pixels vs the main helmet.
    antenna: list[tuple[int, int]] = []
    helmet_top: tuple[int, int] | None = None
    for y in range(h):
        row = [(x, y) for x in range(w) if not canvas(x, y)]
        if not row:
            continue
        if y <= 5:
            antenna.extend(row)
        elif helmet_top is None and len(row) >= 3:
            helmet_top = row[len(row) // 2]
            break
    if not antenna or helmet_top is None:
        return im

    ax = sum(p[0] for p in antenna) // len(antenna)
    ay = min(p[1] for p in antenna)
    hx, hy = helmet_top
    # Leave a row of pad above the bulb.
    out = Image.new("RGB", (w, h + 2), (255, 255, 255))
    out.paste(im, (0, 2))
    op = out.load()
    ay += 2
    hy += 2
    steps = max(abs(hx - ax), abs(hy - ay), 1)
    for i in range(steps + 1):
        x = ax + round((hx - ax) * i / steps)
        y = ay + round((hy - ay) * i / steps)
        if 0 <= x < w and 0 <= y < h + 2 and is_canvas(op[x, y]):
            op[x, y] = stem
    # Restore a red bulb at the top of the stalk.
    for dx, dy in ((0, 0), (1, 0), (0, 1), (-1, 0)):
        x, y = ax + dx, ay + dy
        if 0 <= x < w and 0 <= y < h + 2:
            op[x, y] = tip if (dx, dy) != (0, 1) else stem
    return out


def finish_hero_sword(im: Image.Image) -> Image.Image:
    """The sheet clips the blade against Banjo — continue it sideways, not below the boots."""
    blade = (0x8F, 0x44, 0x27)
    light = (0xE8, 0xD2, 0xBB)
    mid = (0x93, 0x7C, 0x70)
    edge = (0x4F, 0x3B, 0x35)
    deep = (0x52, 0x18, 0x1D)
    w, h = im.size
    px = im.load()
    # Widest row near the bottom is the boots; the blade tip is the rightmost pixel on/above it.
    counts = [sum(1 for x in range(w) if not is_canvas(px[x, y])) for y in range(h)]
    peak = max(counts) if counts else 1
    min_wide = max(5, int(peak * 0.28))
    feet = h - 1
    for y in range(h - 1, -1, -1):
        if counts[y] >= min_wide:
            feet = y
            break
    tip = None
    for y in range(max(0, feet - 6), feet + 1):
        for x in range(w):
            if not is_canvas(px[x, y]) and (tip is None or x > tip[0] or (x == tip[0] and y > tip[1])):
                tip = (x, y)
    if tip is None:
        return im
    x, y = tip
    out = Image.new("RGB", (max(w, x + 7), h), (255, 255, 255))
    out.paste(im, (0, 0))
    op = out.load()
    # Flatten the last diagonal into a short point at boot height.
    extra = [
        (x + 1, y, mid),
        (x + 2, y, blade),
        (x + 3, y, light),
        (x + 4, y, edge),
        (x + 1, y - 1, edge) if y > 0 else (x + 1, y, edge),
        (x + 2, y - 1, light) if y > 0 else (x + 2, y, light),
        (x + 3, y - 1, mid) if y > 0 else (x + 3, y, mid),
        (x + 5, y, deep),
        (x + 6, y, edge),
    ]
    for px_, py_, color in extra:
        if 0 <= px_ < out.size[0] and 0 <= py_ < out.size[1] and is_canvas(op[px_, py_]):
            op[px_, py_] = color
    return out


def to_rows(im: Image.Image) -> tuple[list[str], list[str]]:
    im = trim_box(im) or im
    px = im.load()
    w, h = im.size
    pal: list[str] = []
    index: dict[str, str] = {}
    rows: list[str] = []
    for y in range(h):
        chars: list[str] = []
        for x in range(w):
            c = px[x, y]
            if is_canvas(c):
                chars.append(".")
                continue
            hx = hex_color(c)
            ch = index.get(hx)
            if ch is None:
                if len(pal) >= len(DIGITS):
                    hx = pal[-1]
                    ch = index[hx]
                else:
                    ch = DIGITS[len(pal)]
                    pal.append(hx)
                    index[hx] = ch
            chars.append(ch)
        rows.append("".join(chars))
    return pal, rows


def main() -> None:
    src = Image.open(SHEET).convert("RGBA")
    w, h = src.size
    px = src.load()
    row_d = [sum(1 for x in range(w) if not is_paper(px[x, y])) for y in range(h)]
    row_bands = bands(row_d, 10)
    cell_w = w / COLS
    PREVIEW.mkdir(exist_ok=True)

    sprites: list[tuple[str, list[str], list[str], bool]] = []
    for ri, (y0, y1) in enumerate(row_bands):
        for ci in range(COLS):
            slug = ORDER[ri * COLS + ci]
            x0 = int(round(ci * cell_w))
            x1 = int(round((ci + 1) * cell_w))
            pl, pt, pr, pb = CROP_PAD.get(slug or "", (0, 0, 0, 0))
            crop = src.crop((max(0, x0 - pl), max(0, y0 - pt), min(w, x1 + pr), min(h, y1 + 1 + pb)))
            cleaned = preserve_interior_white(crop) if slug in KEEP_WHITE else defringe(crop)
            trimmed = trim_box(cleaned)
            if slug is None or trimmed is None:
                continue
            body = keep_blobs(trimmed)
            if slug not in SKIP_FOREIGN:
                body = drop_foreign_edge(body)
            body = keep_blobs(body)
            body = trim_box(body) or body
            cap_w, cap_h = SIZE_CAP.get(slug, (MAX_W, MAX_H))
            prepared = body if slug in SKIP_HALF else defringe(body)
            q = fit(
                quantize_opaque(
                    prepared,
                    QUANT_COLORS.get(slug, 12),
                    QUANT_METHOD.get(slug, Image.Quantize.MEDIANCUT),
                ),
                cap_w,
                cap_h,
                half=slug not in SKIP_HALF,
            )
            if slug == "olimar":
                q = trim_box(finish_olimar(q)) or q
            elif slug in {"rosalina-and-luma", "greninja", "ridley", "zelda", "dr-mario", "ice-climbers", "young-link", "pit", "ike", "mega-man", "palutena", "robin", "bowser-jr", "corrin", "bayonetta", "inkling", "terry", "hero", "simon", "richter", "chrom", "dark-samus", "ken", "king-k-rool", "piranha-plant", "joker", "banjo-and-kazooie", "min-min"}:
                q = trim_box(q) or q
            else:
                q = trim_box(keep_blobs(q)) or q
            pal, rows = to_rows(q)
            sprites.append((slug, pal, rows, slug in FLOATS))
            q.save(PREVIEW / f"{slug}.png")
            print(f"{slug:22} {q.size[0]:2}x{q.size[1]:2} pal={len(pal)}")

    chunks = [
        "import { fromIndexed, type Sprite } from \"./compile\";",
        "",
        "export const EXTRACTED: Record<string, Sprite> = {",
    ]
    for slug, pal, rows, floating in sprites:
        pal_js = ", ".join(f'"{c}"' for c in pal)
        art = "\\n".join(rows)
        extras: list[str] = []
        if floating:
            extras.append("float: true")
        if slug in KEEP_HALO:
            extras.append("keepHalo: true")
        if slug in ROTOR:
            extras.append("rotor: true")
        extra = f', {{ {", ".join(extras)} }}' if extras else ""
        chunks.append(f'  "{slug}": fromIndexed("{slug}", [{pal_js}], "{art}"{extra}),')
    chunks.append("};")
    chunks.append("")
    OUT_TS.write_text("\n".join(chunks))
    print("wrote", OUT_TS, "sprites", len(sprites))


if __name__ == "__main__":
    main()
