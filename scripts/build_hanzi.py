"""生成中文词头用的数据：src-tauri/data/hanzi.bin.gz（笔画、部件、形近字）和 zh_words.tsv.gz（拼音、繁体）。

用法：python scripts/build_hanzi.py <graphics.txt> <dictionary.txt> <cedict_ts.u8.gz>
前两份来自 Make Me a Hanzi，第三份是 CC-CEDICT。收 GB2312 的 6763 个汉字。
"""
import gzip
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

from build_fonts_zh import gb2312

DATA = Path(__file__).parent.parent / "src-tauri" / "data"

# 表意的部件是什么意思；没写在这里的不拆，免得硬解释
MEANING = {
    "氵": "水", "艹": "草木", "口": "嘴、说话", "木": "树木", "扌": "手", "钅": "金属", "虫": "虫、小动物", "纟": "丝线", "土": "泥土", "亻": "人",
    "⺼": "身体", "讠": "说话", "忄": "心情", "疒": "疾病", "女": "女子", "⺮": "竹子", "辶": "行走", "石": "石头", "足": "脚",
    "鱼": "鱼", "火": "火", "王": "玉石", "山": "山", "鸟": "鸟", "心": "心", "目": "眼睛", "日": "太阳", "马": "马", "酉": "酒", "贝": "钱财",
    "刂": "刀", "车": "车", "衤": "衣服", "禾": "庄稼", "米": "米粮", "宀": "房屋", "页": "头", "饣": "吃", "舟": "船", "门": "门", "力": "力气",
    "广": "房屋", "穴": "洞穴", "礻": "祭祀", "雨": "雨、天气", "攵": "动作", "彳": "走路", "巾": "布", "气": "气体", "耳": "耳朵", "羽": "羽毛",
    "歹": "死亡", "牛": "牛", "衣": "衣服", "冫": "冰", "革": "皮革", "耒": "农具", "田": "田地", "灬": "火", "囗": "围起来", "走": "跑", "手": "手",
    "欠": "张口呼气", "见": "看", "骨": "骨头", "毛": "毛", "黑": "黑色", "皿": "器皿", "隹": "鸟", "瓦": "陶器", "糸": "丝线", "鬼": "鬼", "齿": "牙齿",
    "罒": "网", "髟": "毛发", "厂": "山崖", "弓": "弓", "角": "角", "戈": "兵器", "子": "孩子", "金": "金属", "尸": "人体", "大": "大", "言": "说话",
    "豸": "野兽", "月": "月亮", "方": "旗子", "鹿": "鹿", "白": "白", "矢": "箭", "食": "吃", "户": "门户", "水": "水", "瓜": "瓜", "立": "站立",
    "匚": "盒子", "缶": "瓦罐", "羊": "羊", "犬": "狗", "犭": "兽类", "鼠": "鼠", "刀": "刀", "风": "风", "斗": "量器", "父": "父辈", "身": "身体", "斤": "斧头",
    "肉": "肉", "龙": "龙", "豕": "猪", "行": "道路", "林": "树林", "韦": "皮革", "人": "人", "豆": "豆", "皮": "皮", "玉": "玉石", "老": "老人",
    "鼻": "鼻子", "死": "死亡", "又": "手", "廴": "延长", "示": "祭祀", "殳": "击打", "止": "脚", "舌": "舌头", "香": "香气", "赤": "红色", "爪": "爪子", "爫": "手",
    "竹": "竹子", "草": "草", "寸": "手", "夕": "夜晚", "工": "工具", "士": "男子", "小": "小", "少": "少", "一": "一", "云": "云", "光": "光", "男": "男子", "老": "老人",
    "首": "头", "面": "脸", "音": "声音", "生": "生长", "谷": "山谷", "麦": "麦子", "黍": "谷物", "卜": "占卜", "占": "占卜", "儿": "人", "臼": "石臼", "虍": "老虎",
}
MEANING["阝"] = ""  # 在左是山坡，在右是城邑，见 parts()

# 容易看错的字，一组里互相对照
NEAR = """末未 己已巳 土士 日曰 人入八 大太犬 天夭 干千于 午牛 刀力 九丸 白百 王玉主 木本术 目自 贝见 几九 厂广 乌鸟 今令 戊戌戍戎 侯候 拔拨 折拆析 治冶 冷泠
洒酒 栗粟 崇祟 茶荼 辩辨辫瓣 梁粱 籍藉 暮幕墓慕 蓝篮 密蜜 壁璧 竞竟 博搏 嬴赢羸 徒徙陡 睛晴 清请情 钱线浅 沾粘 孤狐弧 瓜爪 风凤 圆园 代伐 式武 史吏
更便 免兔 岛鸟 帅师 名各 古右石 左右 问间 闪闭 买卖 处外 冬终 住往 注住 柱拄 抱饱 跑炮 泡袍 捡检 俭险 脸验 壮状 庄压 厉历 苦若 仑仓 抡抢 沧沦 伦论 幻幼
钓钩钧 勾匀 勿匆 卯卵 仰抑 柳卿 卸御 哀衰衷 裁栽载 戴载 撤撒撇 挠绕饶 浇烧晓 泄泻 屉届 宣宜 官宫宦 冒昌 盲肓 萤莹荧 箫萧 尝赏 亨享亭 亳毫豪 柝拓 斤斥 丐丏
夫失矢 无元 月用 用甩 田由 甲申 由甲 电申 西酉 兵乒乓 叉又 寸才 丈大 心必 车东 要耍 竖坚 贷货 贫贪 暑署 遣遗 遂逐 延廷 侍待 持恃 俏悄 捎梢稍 消销 鸣呜 冠寇
莱菜 蓬篷 墨黑 燥躁澡噪 渴喝 倔掘崛 决诀 快块 侠峡狭 眯咪 刁叼 叨叼 刃刀 办为 从丛 双又 订盯 历厂 丑丒 井并 开井 牙芽 尤龙 尤犹 旧归 叹汉 四匹 囚因 因困 困囚 团因 冈岗 刚纲
北此 比此 皮波 平乎 半丰 羊半 头买 礼扎 札扎 礼札 丝纺 丝线 母毋 毋每 每毒 毒素 海悔 侮悔 诲悔 梅海 永水 冰水 求水 永咏 氷冰 良郎 狼狠 狠很 恨狠 根跟 银很 娘狼 浪娘 粮狼 即既 却却 却脚
扰优 犹忧 优忧 忧扰 龙尤 拢扰 庞宠 宠庞 宛苑 宛碗 腕碗 婉惋 怨恕 恕怒 努怒 奴努 怒恕 忘忍 妄忘 忍忽 忽匆 念含 贪含 吟含 舍含 舍舌 舌古 活话 括活 刮乱 敌乱 辞乱 适敌 滴摘 嫡滴 摘嫡
谜迷 迷述 述术 诉拆 折诉 拆坼 哲暂 渐浙 浙逝 誓逝 暂渐 惭渐 斩崭 渐惭 陪倍 培陪 赔培 部倍 剖部 陪部 陌陪 隔融 偏编 篇遍 遍编 骗编 扁遍 偏骗 偷愉 愉输 输愉 偷输 喻愉 谕喻 榆愉
幅福 副福 幅副 富福 逼福 辐幅 复夏 腹复 覆履 履覆 厦夏 夏复 傅博 薄簿 搏膊 膊博 缚薄 簿薄 溥薄 传转 转传 专传 砖转 抟转 券卷 圈卷 倦卷 券拳 拳卷 誊誉 誉举 誉誊 眷卷 眷誊 藤腾 滕藤 腾滕
刺剌 剌喇 辣刺 棘刺 赖懒 懒赖 刺棘 束东 束来 柬束 束朿 拣炼 练炼 拣练 炼链 栋拣 冻练 陈阵 阵陈 庆床 床庄 庆厌 厌庆 仿访 防访 坊仿 纺仿 妨仿 芳仿 彷仿 旁傍 磅镑 谤傍 榜傍 膀旁 滂傍
椎推 堆推 锥维 谁推 难准 准淮 淮准 唯惟 维惟 惟堆 雎睢 睢雎 瞿翟 翟瞿 戳戮 戮戳 耀跃 曜耀 躍耀 擢濯 濯擢 鹊鹤 鹤鸽 鹉鹦 鸽鹤 鸭鸦 鹅鸭 鸥鸦 鸳鸯 鸯鸳 鹃鹊 骄娇 娇桥 轿骄 桥侨 侨桥 侨骄 矫娇
漫慢 蔓漫 馒慢 幔慢 曼漫 谩漫 模摸 摸模 膜摸 漠模 寞漠 馍模 募慕 蓦募 慕暮 蒙朦 檬朦 曚朦 朦胧 肤扶 扶抚 抚扶 芙扶 挟夹 夹挟 颊夹 荚夹 狭挟 陕峡 扬杨 杨扬 场扬 肠扬 汤扬 畅肠 荡汤 烫汤
仪义 议义 蚁仪 叉义 义议 纪记 记计 己纪 忌己 巳已 妃妇 妇扫 归扫 扫归 帚扫 奋备 奋夺 夺奋 夺夸 奇寄 寄奇 椅倚 倚椅 骑崎 崎骑 绮骑 荷苛 苛荷 荷何 何河 河何 柯河 呵阿 坷柯 柯苛 哥歌
毕华 毕毙 毙毕 华毕 哗桦 骅哗 陛毕 毗昆 昆皆 昆毗 混棍 棍混 辊棍 皆昆 偕谐 谐偕 揩楷 楷揩 楷谐 阶介 介价 价介 界介 芥介 疥芥 尬介 陌佰 佰陌 伯佰 泊伯 帕怕 怕帕 拍怕 珀拍 迫拍 柏拍
徽微 微徽 微薇 徵微 徽徵 膝漆 漆膝 滕膝 黍漆 黎黍 黎犁 棃黎 嗓噪 搔骚 骚搔 瘙搔 搔瘙 蚤骚 掻搔 概慨 慨概 溉概 溉慨 既概 栖牺 牺栖 晒牺 洒晒 晒晾 谅凉 凉谅 晾凉 掠凉 惊凉 鲸惊 琼惊"""


def quant(n: float) -> int:
    return round(n / 2)


def zigzag(n: int) -> bytes:
    n = n * 2 if n >= 0 else -n * 2 - 1
    out = bytearray()
    while n > 127:
        out.append(n & 127 | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


CMD = {"M": 1, "L": 1, "Q": 2, "C": 3}


def pack_path(path: str) -> bytes:
    """M/L/Q/C 后面跟相对上一个点的偏移；0 收尾（Z 不写，都是闭合的）"""
    out, x, y = bytearray(), 0, 0
    tokens = re.findall(r"[MLQCZ]|-?\d+(?:\.\d+)?", path)
    i = 0
    while i < len(tokens):
        c = tokens[i]
        i += 1
        if c == "Z":
            continue
        out.append(ord(c))
        for _ in range(CMD[c]):
            nx, ny = quant(float(tokens[i])), quant(float(tokens[i + 1]))
            out += zigzag(nx - x) + zigzag(ny - y)
            x, y = nx, ny
            i += 2
    out.append(0)
    return bytes(out)


def pack_line(points: list) -> bytes:
    out, x, y = bytearray(zigzag(len(points))), 0, 0
    for px, py in points:
        nx, ny = quant(px), quant(py)
        out += zigzag(nx - x) + zigzag(ny - y)
        x, y = nx, ny
    return bytes(out)


def pieces(ids: str) -> list[str]:
    """最外层拆成的几块；每块只剩一个部件的写部件，更复杂的写空"""
    arity = lambda c: 3 if c in "⿲⿳" else 2 if "⿰" <= c <= "⿻" else 0

    def read(at: int) -> tuple[str, int]:
        c = ids[at]
        n, at = arity(c), at + 1
        for _ in range(n):
            _, at = read(at)
        return ("" if n else c), at

    n, at, out = arity(ids[0]), 1, []
    for _ in range(n):
        p, at = read(at)
        out.append(p)
    return out


def parts(d: dict) -> tuple[str, list[tuple[str, str, list[int]]]]:
    """怎么拆开（h 左右、v 上下、o 内外），每块的字、意思、是第几笔。拆不准的返回空"""
    ids, e, matches = d["decomposition"], d.get("etymology") or {}, d.get("matches") or []
    if ids[0] not in "⿰⿱⿲⿳⿴⿵⿶⿷⿸⿹⿺" or any(m is None for m in matches):
        return "", []
    ps = pieces(ids)
    out = []
    for i, p in enumerate(ps):
        strokes = [k for k, m in enumerate(matches) if m[0] == i]
        if not p or not strokes:
            return "", []
        gloss = MEANING.get(p, "")
        if p == "阝":
            gloss = "山坡" if i == 0 else "城邑"
        if e.get("type") == "pictophonetic":
            if p == e.get("phonetic"):
                gloss = "~" + (CHARS.get(p, {}).get("pinyin") or [""])[0]
            elif p != e.get("semantic"):
                return "", []
        elif e.get("type") != "ideographic":
            return "", []
        if not gloss or gloss == "~":
            return "", []
        out.append((p, gloss, strokes))
    layout = "h" if ids[0] in "⿰⿲" else "v" if ids[0] in "⿱⿳" else "o"
    return layout, out


def resample(points: list, n: int = 12) -> list[tuple[float, float]]:
    seg = [0.0]
    for a, b in zip(points, points[1:]):
        seg.append(seg[-1] + ((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5)
    total, out, k = seg[-1] or 1, [], 0
    for i in range(n):
        want = total * i / (n - 1)
        while k < len(seg) - 2 and seg[k + 1] < want:
            k += 1
        t = (want - seg[k]) / ((seg[k + 1] - seg[k]) or 1)
        out.append((points[k][0] + t * (points[k + 1][0] - points[k][0]), points[k][1] + t * (points[k + 1][1] - points[k][1])))
    return out


def differing(a: list, b: list) -> tuple[list[int], list[int]]:
    """两个字里对不上的笔画：按书写顺序对齐，多出来的、位置或形状差得多的算"""
    ra, rb = [resample(m) for m in a], [resample(m) for m in b]
    cost = [[sum(((p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2) ** 0.5 for p, q in zip(x, y)) / 12 / 1024 for y in rb] for x in ra]
    gap = 0.16
    best = [[0.0] * (len(b) + 1) for _ in range(len(a) + 1)]
    for i in range(len(a), -1, -1):
        for j in range(len(b), -1, -1):
            if i == len(a) or j == len(b):
                best[i][j] = gap * (len(a) - i + len(b) - j)
            else:
                best[i][j] = min(cost[i][j] + best[i + 1][j + 1], gap + best[i + 1][j], gap + best[i][j + 1])
    pairs, da, db, i, j = [], [], [], 0, 0
    while i < len(a) or j < len(b):
        if i < len(a) and j < len(b) and abs(best[i][j] - cost[i][j] - best[i + 1][j + 1]) < 1e-9:
            pairs.append((cost[i][j], i, j))
            i, j = i + 1, j + 1
        elif j >= len(b) or (i < len(a) and abs(best[i][j] - gap - best[i + 1][j]) < 1e-9):
            da.append(i)
            i += 1
        else:
            db.append(j)
            j += 1
    worst = max((c for c, _, _ in pairs), default=0)
    limit = 0.13 if da or db else max(0.03, worst * 0.6)
    for c, i, j in pairs:
        if c >= limit:
            da.append(i)
            db.append(j)
    return sorted(da), sorted(db)


def near_table(strokes: dict, han: set[str]) -> dict[str, dict[str, tuple[list[int], list[int]]]]:
    out: dict[str, dict] = {}
    for group in NEAR.split():
        for a in group:
            for b in group:
                if a != b and a in han and b in han and b not in out.setdefault(a, {}):
                    mine, theirs = differing(strokes[a]["medians"], strokes[b]["medians"])
                    n, m = len(strokes[a]["strokes"]), len(strokes[b]["strokes"])
                    # 大半个字都不一样的不算形近
                    if (mine or theirs) and len(mine) <= max(3, n * 0.5) and len(theirs) <= max(3, m * 0.5):
                        out[a][b] = (mine, theirs)
    return {a: dict(list(v.items())[:4]) for a, v in out.items() if v}


def text(s: str) -> bytes:
    b = s.encode()
    return bytes([len(b)]) + b


def index(ks: list[int]) -> bytes:
    return bytes([len(ks), *ks])


def build_glyphs(graphics: str, han: set[str]) -> None:
    strokes = {}
    with open(graphics, encoding="utf-8") as f:
        for line in f:
            g = json.loads(line)
            if g["character"] in han:
                strokes[g["character"]] = g
    near = near_table(strokes, han)
    out, split = bytearray(), 0
    for c in sorted(strokes):
        g = strokes[c]
        body = bytearray([len(g["strokes"])])
        for p, m in zip(g["strokes"], g["medians"]):
            body += pack_path(p) + pack_line(m)
        layout, ps = parts(CHARS[c])
        split += bool(ps)
        body += text(layout) + bytes([len(ps)])
        for p, gloss, ks in ps:
            body += text(p) + text(gloss) + index(ks)
        body += bytes([len(near.get(c, {}))])
        for o, (mine, theirs) in near.get(c, {}).items():
            body += text(o) + index(mine) + index(theirs)
        out += ord(c).to_bytes(4, "little") + len(body).to_bytes(4, "little") + body
    to = DATA / "hanzi.bin.gz"
    to.write_bytes(gzip.compress(bytes(out), 9, mtime=0))
    print(f"{to.name} {to.stat().st_size / 1048576:.2f} MB（展开 {len(out) / 1048576:.1f}），{len(strokes)} 字，能拆 {split}，有形近字 {len(near)}")


def build_words(cedict: str, han: set[str]) -> None:
    words: dict[str, list[tuple[bool, str, str]]] = {}
    ok = re.compile(r"[\u3400-\u9fff]{1,8}$")
    with gzip.open(cedict, "rt", encoding="utf-8") as f:
        for line in f:
            m = re.match(r"(\S+) (\S+) \[([^\]]+)\] /(.*)/", line)
            if not m:
                continue
            trad, simp, py, sense = m.groups()
            # 只是「某字的异体」的条目不要
            if not ok.match(simp) or len(trad) != len(simp) or all("variant of" in s for s in sense.split("/")):
                continue
            syl = py.replace("u:", "v").split(" ")
            if len(syl) != len(simp) or not all(re.fullmatch(r"[A-Za-z]+[1-5]", s) for s in syl):
                continue
            words.setdefault(simp, []).append((py[0].isupper(), " ".join(syl).lower(), trad))
    # 单字的繁体按它在词里最常见的写法；多数时候不变的（了、只）不给，一字对几个的（发、干）标上问号
    seen: dict[str, Counter] = {}
    for w, es in words.items():
        for t, c in zip(es[0][2], w):
            seen.setdefault(c, Counter())[t] += 1
    rows = []
    for w, es in words.items():
        common = CHARS.get(w, {}).get("pinyin", []) if len(w) == 1 else []
        rank = lambda e: next((i for i, p in enumerate(common) if p == mark(e[1])), 9)
        es.sort(key=lambda e: (e[0] and any(not x[0] for x in es), rank(e)))
        readings = list(dict.fromkeys(e[1] for e in es))[:3]
        trads = list(dict.fromkeys(e[2] for e in es if e[2] != w))
        trad = trads[0] if trads else ""
        if len(w) == 1:
            n = seen[w]
            trad = next((t for t, _ in n.most_common() if t != w), "")
            if trad and n[w] > 3 * n[trad]:
                trad = ""
            elif trad and sum(k >= 0.05 * n.total() for k in n.values()) > 1:
                trad = "?" + trad
        rows.append(f"{w}\t{'/'.join(readings)}\t{trad}")
    to = DATA / "zh_words.tsv.gz"
    to.write_bytes(gzip.compress("\n".join(sorted(rows)).encode(), 9, mtime=0))
    print(f"{to.name} {to.stat().st_size / 1048576:.2f} MB，{len(rows)} 词")


def mark(s: str) -> str:
    """xiu4 → xiù"""
    s, tone = s[:-1].replace("v", "ü"), int(s[-1])
    if tone == 5:
        return s
    at = next((s.index(v) for v in ("a", "e", "ou") if v in s), max((i for i, c in enumerate(s) if c in "iouü"), default=0))
    return unicodedata.normalize("NFC", s[: at + 1] + "\u0304\u0301\u030c\u0300"[tone - 1] + s[at + 1 :])


CHARS: dict[str, dict] = {}


def main() -> None:
    graphics, dictionary, cedict = sys.argv[1:4]
    with open(dictionary, encoding="utf-8") as f:
        for line in f:
            d = json.loads(line)
            CHARS[d["character"]] = d
    han = gb2312()
    build_glyphs(graphics, han)
    build_words(cedict, han)


if __name__ == "__main__":
    main()
