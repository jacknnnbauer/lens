"""裁剪自带的四款中文字体，输出到 src/assets/fonts/。

用法：python scripts/build_fonts_zh.py <NotoSerifSC[wght].ttf> <LXGWWenKai-Regular.ttf> <ZhuqueFangsong-Regular.ttf> <SmileySans-Oblique.ttf> <cedict_ts.u8.gz>
需要 fonttools 和 brotli。收 GB2312 的 6763 个汉字和全角标点；思源宋体另收这些字的繁体，粗细留 300 到 700。
霞鹜文楷、得意黑的授权保留了原名，裁剪过的改叫 Lens Kai、Lens Slant；朱雀仿宋一并改叫 Lens Fang。
"""
import gzip
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

OUT = Path(__file__).parent.parent / "src" / "assets" / "fonts"
MARKS = [*range(0x3000, 0x3020), 0x30FB, *range(0xFF01, 0xFF5F), 0xFFE5]


def gb2312() -> set[str]:
    out = set()
    for hi in range(0xB0, 0xF8):
        for lo in range(0xA1, 0xFF):
            try:
                out.add(bytes([hi, lo]).decode("gb2312"))
            except UnicodeDecodeError:
                pass
    return out


def traditional(cedict: str, han: set[str]) -> set[str]:
    """这些字在词条里对应的繁体（异体字条目不算）"""
    out = set()
    with gzip.open(cedict, "rt", encoding="utf-8") as f:
        for line in f:
            if line[0] == "#" or "variant of" in line:
                continue
            trad, simp = line.split(" ", 2)[:2]
            if len(trad) == len(simp):
                out |= {t for t, s in zip(trad, simp) if t != s and s in han}
    return out - han


def build(src: str, name: str, chars: set[str], weights: tuple[int, int] | None, rename: str = "") -> str:
    font = TTFont(src)
    opt = Options(flavor="woff2", layout_features=["ccmp", "locl", "mark", "mkmk"], hinting=False, notdef_outline=True, name_IDs=[0, 1, 2, 3, 4, 5, 6, 13, 14])
    sub = Subsetter(opt)
    sub.populate(unicodes=[*map(ord, chars), *MARKS])
    sub.subset(font)
    # 先裁字再收窄粗细：反过来要多算几万个字形
    if weights:
        font = instantiateVariableFont(font, {"wght": weights})
    if rename:
        table = font["name"]
        # 各语言的名字都换掉，不只英文的
        table.names = [n for n in table.names if n.nameID not in (1, 3, 4, 6)]
        for i in (1, 3, 4, 6):
            table.setName(rename.replace(" ", "") if i == 6 else rename, i, 3, 1, 0x409)
    font.flavor = "woff2"
    to = OUT / f"{name}-zh.woff2"
    font.save(to)
    missing = len(chars - set(map(chr, font.getBestCmap())))
    return f"{to.name} {to.stat().st_size / 1048576:.2f} MB，{len(chars)} 字，缺 {missing}"


def main() -> None:
    song, kai, fang, slant, cedict = sys.argv[1:6]
    han = gb2312()
    trad = traditional(cedict, han)
    with ProcessPoolExecutor(2) as pool:
        jobs = [
            pool.submit(build, song, "noto-serif-sc", han | trad, (300, 700)),
            pool.submit(build, kai, "lens-kai", han, None, "Lens Kai"),
            pool.submit(build, fang, "lens-fang", han, None, "Lens Fang"),
            pool.submit(build, slant, "lens-slant", han, None, "Lens Slant"),
        ]
        for j in jobs:
            print(j.result())


if __name__ == "__main__":
    main()
