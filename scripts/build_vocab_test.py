#!/usr/bin/env python3
"""生成词汇量测试题库 src-tauri/data/vocab_test.json.gz。

    py -3 -I scripts/build_vocab_test.py <对照词表.xlsx> src-tauri/data/vocab_test.json.gz

词按「词族」计数：内置词频表（wordfreq 3.1，已按 WordNet 合并变形）里，派生词（kindness ← kind）、
复合词（streetlight ← street + light）并入更常用的那个词，不单独计数、也不出题。
释义、变形取自内置词典（ECDICT 的裁剪版），假词由音节模板组合，并逐个确认不在 WordNet、词频表、内置词典里。

对照词表只在本机生成题库时用来剔除排名分歧大的词：两份词表对一个词的难度判断差得太远，就不拿它出题。
它的排名不写进题库，题库里只有词、释义和本词频表自己的排名。
"""

import gzip
import io
import json
import random
import re
import struct
import sys
import zipfile
from pathlib import Path

VERSION = 2
SEED = 20261220
PER_BAND = 60
FAKE_COUNT = 150
DATA = Path(__file__).resolve().parent.parent / "src-tauri" / "data"
# 每段的结束位置（按词族数），最后再加一段到词表末尾：阅读常用的 2000–10000 分得更细
BAND_ENDS = [500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000]
# 两份词表的排名之比超过它就不出题；排名很靠前的词看差值
AGREE_RATIO = 1.6
AGREE_SLACK = 400
# 换算表的步长：每多少个词族记一个点
SCALE_STEP = 100
MAX_GLOSS = 12
EXCLUDE = {
    "fuck", "fucking", "shit", "bitch", "cunt", "dick", "cock", "pussy", "whore", "slut", "nigger", "negro", "faggot", "fag", "retard",
    "rape", "rapist", "porn", "porno", "penis", "vagina", "anus", "semen", "orgasm", "masturbate", "nazi", "bastard", "asshole", "tits",
    "boob", "boobs", "piss", "crap", "damn", "hell", "sex", "sexy", "horny", "blowjob", "dildo", "incest", "pedophile", "genocide",
}
NAME_LIKE = re.compile(r"人名|地名|姓氏|缩写|商标|男子名|女子名|首都|城市|州名|国名|河名|山名")
HAS_LATIN = re.compile(r"[A-Za-z]")
# 人工审阅后去掉的词（人名、地名、品牌、缩写、敏感词、释义不准）
REVIEW_DROP = set("""liv chang johnny russell zealand serbia sofia ahmad bosnia burgess avon mercer amish atkins
eminem msnbc nikon emanuel fisk boswell chiu folsom herbie lauder mysore snell adama brea
greeley ino loup oviedo sippy tirana zippo begum vesta han que cum facebook rep
prix piper wheeler ping ugh gosh hey condom bisexual homosexual genitalia prat tech apps
info neuro addon headquarter unarm soma nova vietnamese coronavirus mullah shinto bonito agar grange
saudi argentine edwardian ipod fiat sweetie fab cert creme imago omnibus stile elate tampon ump commissary going nim manta excelsior acceptor golly goddam zing reductase jell narco lidar prelim retry omelet tippy dorsum preform
birdie uncut flack mew xerox erotica dink hombre kiddy ravel mujahideen fellatio cretan teat cheep goner belay clime attache canna sugary mol pornography sperm rectum""".split())
# 人工审阅后改写的释义：ECDICT 的第一个义项不是最常用的意思
OVERRIDES = {
    "fine": "好的", "while": "当…的时候", "feature": "特征", "formula": "公式", "modern": "现代的", "review": "评论",
    "process": "过程", "live": "生活", "general": "一般的", "close": "关闭", "gut": "肠子", "medic": "医生",
    "hopeful": "有希望的", "interpreter": "口译员", "makeup": "化妆品", "scary": "可怕的", "meditate": "冥想", "mechanically": "机械地",
    "progressively": "逐步地", "bouncer": "门口保镖", "igneous": "火成的", "concussion": "脑震荡", "coaster": "杯垫", "relay": "接力",
    "tear": "眼泪", "zip": "拉链", "hood": "兜帽", "icon": "图标", "implementation": "实施", "implement": "实施",
    "express": "表达", "exhibit": "展览", "extract": "提取", "dependent": "依赖的", "festival": "节日", "binary": "二进制的",
    "thriller": "惊悚片", "addict": "成瘾者", "shatter": "粉碎", "recorder": "录音机", "missile": "导弹", "martial": "军事的",
    "bolt": "螺栓", "resolution": "决心", "supreme": "最高的", "agent": "代理人", "critical": "关键的", "grand": "宏伟的",
    "truly": "真正地", "chicken": "鸡", "yard": "院子", "rally": "集会", "legacy": "遗产", "objective": "目标",
    "ultimate": "最终的", "feed": "喂养", "trail": "小径", "unknown": "未知的", "gap": "差距", "shock": "震惊",
    "aggressive": "好斗的", "apparent": "明显的", "frequent": "频繁的", "graphic": "图形的", "phrase": "短语", "stability": "稳定",
    "nightmare": "噩梦", "essence": "本质", "compulsory": "强制的", "valuation": "估值", "sincere": "真诚的", "eternity": "永恒",
    "bliss": "极乐", "synthesis": "合成", "extraction": "提取", "crusade": "十字军东征", "eminent": "杰出的", "drastic": "剧烈的",
    "plausible": "貌似合理的", "sewage": "污水", "kettle": "水壶", "renovate": "翻新", "vastly": "极大地", "cyclone": "气旋",
    "conglomerate": "企业集团", "duly": "按时地", "provocative": "挑衅的", "stout": "粗壮的", "turnaround": "好转", "recourse": "求助",
    "forfeit": "丧失", "foundry": "铸造厂", "chopper": "直升机", "couture": "高级时装", "brisk": "轻快的", "manipulative": "善于操纵的",
    "maniac": "疯子", "northward": "向北", "rejoin": "重新加入", "flashy": "浮华的", "distillery": "酿酒厂", "excavate": "挖掘",
    "dispatcher": "调度员", "catchment": "集水区", "juggernaut": "不可阻挡的力量", "trope": "修辞手法", "understate": "轻描淡写", "unpack": "打开行李",
    "epithet": "绰号", "eraser": "橡皮擦", "remover": "去除剂", "vindicate": "证明无辜", "soulless": "没有灵魂的", "tuner": "调谐器",
    "lurid": "耸人听闻的", "bootstrap": "自力更生", "teamster": "卡车司机", "throwaway": "一次性的", "overhang": "悬垂", "swank": "炫耀",
    "indigent": "贫困的", "rickety": "摇摇晃晃的", "sorbet": "冰沙", "effluent": "废水", "confidante": "女密友", "bogie": "转向架",
    "soundness": "健全", "concuss": "使脑震荡", "tarry": "逗留", "hibernate": "冬眠", "headcount": "人数", "bushland": "灌木林地",
    "sweatshirt": "运动衫", "chalet": "木屋", "cheddar": "切达干酪", "mezzanine": "夹层楼面", "consumer": "消费者",
    "able": "能够的", "across": "穿过", "around": "周围", "even": "甚至", "light": "光", "one": "一",
    "performance": "表演", "seem": "似乎", "some": "一些", "hold": "拿着", "somebody": "某人", "really": "真正地",
    "annual": "每年的", "global": "全球的", "relate": "有关", "sound": "声音", "tax": "税", "pick": "挑选",
    "fall": "落下", "save": "救", "section": "部分", "attorney": "律师", "sector": "部门", "southern": "南方的",
    "stick": "棍子", "criminal": "罪犯", "customer": "顾客", "mental": "精神的", "aim": "目标", "behalf": "代表",
    "exact": "确切的", "depression": "抑郁", "tiny": "极小的", "thread": "线", "odd": "奇怪的", "orange": "橙子",
    "refer": "提到", "perspective": "观点", "random": "随机的", "hopefully": "但愿", "alert": "警觉的", "mature": "成熟的",
    "pump": "泵", "sauce": "酱汁", "sponsor": "赞助", "regret": "后悔", "radical": "激进的", "casual": "随便的",
    "stun": "使震惊", "tribute": "致敬", "parallel": "平行的", "cave": "洞穴", "dairy": "乳制品", "nail": "指甲",
    "scenario": "情景", "setup": "设置", "suite": "套房", "taxi": "出租车", "visa": "签证", "trophy": "奖杯",
    "resume": "恢复", "counsel": "建议", "overwhelm": "压倒", "flexible": "灵活的", "evolve": "进化", "blank": "空白的",
    "lease": "租约", "swift": "迅速的", "compact": "紧凑的", "behave": "表现", "fry": "油炸", "fusion": "融合",
    "induce": "诱发", "median": "中位数", "recruit": "招募", "spectacular": "壮观的", "stark": "鲜明的", "toe": "脚趾",
    "voluntary": "自愿的", "delicate": "精致的", "robust": "强健的", "sneak": "偷偷溜走", "preview": "预览", "integral": "不可或缺的",
    "authentic": "真正的", "disk": "磁盘", "dope": "毒品", "liable": "有责任的", "remedy": "补救", "rack": "架子",
    "swan": "天鹅", "spill": "洒出", "partisan": "党派的", "fulfill": "履行", "migrant": "移民", "lime": "酸橙",
    "caption": "图片说明", "fixture": "固定装置", "hydraulic": "液压的", "marital": "婚姻的", "paranoid": "偏执的", "safari": "野外旅行",
    "singular": "单数的", "smack": "拍打", "stitch": "缝", "chord": "和弦", "bypass": "绕过", "brunette": "深褐色头发的女子",
    "hemp": "大麻", "mitigate": "减轻", "placebo": "安慰剂", "rhino": "犀牛", "sterile": "无菌的", "tequila": "龙舌兰酒",
    "boutique": "精品店", "auditorium": "礼堂", "dunk": "扣篮", "curl": "卷曲", "affluent": "富裕的", "purport": "声称",
    "rake": "耙子", "seduce": "引诱", "tack": "图钉", "perpendicular": "垂直的", "nemesis": "克星", "nectar": "花蜜",
    "percussion": "打击乐器", "plaid": "格子图案", "tweak": "微调", "defunct": "已不存在的", "canine": "犬的", "brownie": "巧克力蛋糕",
    "cipher": "密码", "motley": "杂乱的", "perm": "烫发", "thwart": "阻挠", "chameleon": "变色龙", "circumstantial": "间接的",
    "remand": "还押", "officiate": "主持", "exponent": "指数", "molar": "臼齿", "mortify": "使难堪", "hoot": "嘲笑",
    "wraith": "幽灵", "cervix": "子宫颈", "bylaw": "章程", "admissible": "可接受的", "buzzard": "秃鹰", "salvo": "齐射",
    "incontinence": "失禁", "hydrophobic": "疏水的", "inset": "插图", "thud": "砰的一声", "tithe": "什一税", "stooge": "傀儡",
    "euphoric": "欣快的", "commissar": "政委", "cloister": "修道院", "heft": "重量", "homology": "同源", "savour": "品味",
    "superlative": "最高级的", "cobble": "鹅卵石", "batty": "疯疯癫癫的", "ventricle": "心室", "calcareous": "钙质的", "fandango": "方丹戈舞",
    "judicious": "明智的", "ostentatious": "炫耀的", "shimmy": "摇摆", "snide": "讽刺的", "plod": "沉重地走", "whorl": "螺纹",
    "metamorphic": "变质的", "irrepressible": "抑制不住的", "boogeyman": "妖怪", "contusion": "挫伤", "dendrite": "树突", "fizzle": "失败告终",
    "cop": "警察", "ordinary": "普通的", "constraint": "限制", "gel": "凝胶", "doom": "厄运", "binge": "狂饮狂食",
    "edible": "可食用的", "mist": "薄雾", "persona": "人设", "slogan": "口号", "trench": "沟渠", "weary": "疲倦的",
    "swell": "肿胀", "bale": "大包", "sabotage": "蓄意破坏", "corpus": "语料库", "damp": "潮湿的", "breakup": "分手",
    "invariably": "总是", "martini": "马提尼酒", "picket": "纠察", "goof": "失误", "minuscule": "极小的", "sill": "窗台",
    "yoghurt": "酸奶", "ephemeral": "短暂的", "profane": "亵渎的", "hairdo": "发型", "condensate": "冷凝物", "convulsion": "抽搐",
    "preconception": "成见", "barnacle": "藤壶", "nape": "后颈", "truant": "逃学者", "bucolic": "田园的", "pineal": "松果体的",
    "spat": "口角", "triennial": "三年一次的", "gnat": "蚊蚋", "calve": "产犊",
}
POS = re.compile(r"^(?:n|v|vt|vi|a|adj|ad|adv|prep|conj|pron|int|interj|num|art|aux)\.\s*")
# 派生：去掉词缀后剩下的是更常用的词，就并进那个词的词族
SUFFIXES = sorted(
    "ation ition ication ness less ment able ible ful fully ity ion ish ism ist ize ise ive ous ery ship hood ward wards dom "
    "er or ee ly ily ally y al ial ic ical en th ance ence ant ent ary ory age ure ing ed est s es let ling ette".split(),
    key=len,
    reverse=True,
)
PREFIXES = sorted("counter under over super anti semi non mis out un dis in im ir il self multi mid fore micro mini mega bio geo bi tri re de en em".split(), key=len, reverse=True)
# 没有词典派生关系时也认的后缀：构词能力强、意思一看就懂
SAFE_SUFFIXES = set("ness less ly ily ally fully ful ment ity ability ibility ation ization isation ification ism ist ship hood ward wards wise able ize ise izer iser ically iness ish ic ical ian er ery th ie dom en".split())
# 去掉后要换回原词尾的后缀：availability ← available、archaeological ← archaeology
REWRITES = [
    ("ability", ["able"]), ("ibility", ["ible"]), ("ically", ["ic", "ical"]), ("ification", ["ify", ""]), ("ication", ["icate", "y"]),
    ("iness", ["y"]), ("ily", ["y"]), ("ier", ["y"]), ("iest", ["y"]), ("iful", ["y"]), ("ical", ["y", "ic", ""]), ("ial", ["y", ""]),
    ("ization", ["ize", ""]), ("isation", ["ise", ""]), ("ational", ["ation"]), ("ality", ["al"]), ("ivity", ["ive"]), ("osity", ["ous"]),
    ("ance", ["ant", "e"]), ("ence", ["ent", "e"]), ("ancy", ["ant"]), ("ency", ["ent"]), ("ist", ["ism", "y"]), ("ian", ["y", "ia", ""]),
    ("ous", ["y", "e"]), ("ative", ["ate", "e", ""]), ("itive", ["ite", "e"]), ("ation", ["ate", "e"]), ("tion", ["te"]), ("sion", ["de", "se", "t"]),
    ("ment", ["e"]), ("ee", ["e"]), ("ize", ["ism", "ic", "y"]), ("ise", ["ism", "ic", "y"]), ("er", ["e"]), ("ing", ["e"]), ("able", ["e", "ate"]), ("al", ["e"]),
]
ONSETS = "b bl br c cl cr d dr f fl fr g gl gr h j k l m n p pl pr qu r s sc sk sl sm sn sp st str t th tr v w wh z".split()
VOWELS = "a e i o u ea oa".split()
MIDDLES = "b d f g l m n p r s t v z".split()
ENDINGS = "al ance ate en er et ic ine ish ist ity ive let ment ness on or ous ure y".split()


def load_freq() -> list[str]:
    with gzip.open(DATA / "wordfreq_en.txt.gz", "rt", encoding="utf-8") as f:
        return [w for w in (line.strip() for line in f) if w and not w.startswith("#")]


def load_wordnet() -> set[str]:
    with gzip.open(DATA / "wordnet.tsv.gz", "rt", encoding="utf-8") as f:
        return {t for line in f for t in re.findall(r"[a-z]+", line.lower())}


def load_dict() -> tuple[dict[str, str], dict[str, str]]:
    """内置词典：词头 → 释义正文（每行一个义项），以及变形 → 词头"""
    z = zipfile.ZipFile(DATA / "lens-ecdict.zip")
    idx, body, syn = (z.read(f"lens-ecdict.{n}") for n in ("idx", "dict", "syn"))
    entries: dict[str, str] = {}
    words: list[str] = []
    i = 0
    while i < len(idx):
        end = idx.index(b"\0", i)
        word = idx[i:end].decode("utf-8")
        off, size = struct.unpack(">II", idx[end + 1 : end + 9])
        text = body[off : off + size].decode("utf-8")
        entries[word] = "\n".join(re.sub(r"<[^>]+>", "", d) for d in re.findall(r"<div>(.*?)</div>", text))
        words.append(word)
        i = end + 9
    forms: dict[str, str] = {}
    i = 0
    while i < len(syn):
        end = syn.index(b"\0", i)
        (n,) = struct.unpack(">I", syn[end + 1 : end + 5])
        forms[syn[i:end].decode("utf-8").lower()] = words[n]
        i = end + 5
    return entries, forms


ECDICT_POS = {"n": "n", "v": "v", "vt": "v", "vi": "v", "a": "a", "adj": "a", "ad": "r", "adv": "r"}


def load_main_pos() -> dict[str, str]:
    """每个词义项最多的词性（WordNet）：释义从这个词性里取，give 取「给」而不是名词「弹性」"""
    count: dict[str, dict[str, int]] = {}
    with gzip.open(DATA / "wordnet.tsv.gz", "rt", encoding="utf-8") as f:
        for line in f:
            if line.startswith("I\t"):
                _, w, pos, ids = line.rstrip("\n").split("\t")
                count.setdefault(w, {})[pos] = len(ids.split(","))
    return {w: max(c, key=c.__getitem__) for w, c in count.items()}


def gloss_of(translation: str, pos: str | None = None) -> str | None:
    """释义行里的第一个义项：优先用 `pos` 这个词性的那一行，没有就用第一条带词性的"""
    lines = [ln.strip() for ln in translation.split("\n") if POS.match(ln.strip())]
    if pos:
        lines.sort(key=lambda ln: ECDICT_POS.get(ln.split(".")[0].strip()) != pos)
    for line in lines[:1]:
        first = re.split(r"[,，;；、]", POS.sub("", line))[0]
        first = re.sub(r"[\[（(<【].*?[\]）)>】]", "", first).strip(" .…")
        if first and len(first) <= MAX_GLOSS and re.search(r"[一-鿿]", first) and not HAS_LATIN.search(first):
            return first
    return None


def load_derivations() -> set[frozenset[str]]:
    """WordNet 的派生关系（happy ↔ happiness）"""
    out = set()
    with gzip.open(DATA / "wordnet.tsv.gz", "rt", encoding="utf-8") as f:
        for line in f:
            if line.startswith("D\t"):
                _, a, b = line.rstrip("\n").split("\t")
                out.add(frozenset((a, b)))
    return out


def family_head(word: str, rank: dict[str, int], deriv: set[frozenset[str]], forms: dict[str, str]) -> str | None:
    """派生词、复合词所属的更常用的词；独立的词返回 None。`rank` 里只有词典里查得到的普通词"""
    r = rank[word]
    earlier = lambda b, k=1: len(b) >= 3 and b in rank and rank[b] * k <= r
    linked = lambda b: frozenset((word, b)) in deriv
    bases = []
    for s, reps in REWRITES:
        if word.endswith(s):
            bases += [(word[: -len(s)] + rep, s) for rep in reps]
    for s in SUFFIXES:
        if word.endswith(s):
            b = word[: -len(s)]
            bases += [(f, s) for f in (b, b + "e", b + "y", b[:-1] + "y" if b.endswith("i") else "", b[:-1] if len(b) > 3 and b[-1] == b[-2] else "", b + "le" if s == "ly" else "")]
    # 有词典派生关系的最可靠；没有的只认构词能力强的后缀，且原词要常用得多
    for b, _ in bases:
        if earlier(b) and linked(b):
            return b
    if r <= 2000:
        return None
    # 最常用的 2000 词以外：派生词、复合词哪怕原词更少见，意思也一看就懂，同样不单独算
    plain = lambda b: len(b) >= 3 and (b in rank or forms.get(b) in rank)
    # 去掉前缀后剩下的也可以再带一个后缀（unthinkable ← think + able）
    known = lambda b: plain(b) or any(b.endswith(s) and plain(b[: -len(s)] + t) for s in SAFE_SUFFIXES for t in ("", "e", "y"))
    for b, s in bases:
        if s in SAFE_SUFFIXES and len(b) >= 4 and known(b):
            return b
    for p in PREFIXES:
        b = word[len(p) :]
        if word.startswith(p) and len(b) >= (5 if p in ("re", "de", "en", "em") else 4) and known(b):
            return b
    # 复合词：两半都是普通词（streetlight、headcount、homemade、pickpocket）
    for i in range(3, len(word) - 2):
        a, b = word[:i], word[i:]
        if known(a) and (known(b) or any(known(b[: -len(s)] + t) for s, t in (("er", ""), ("er", "e"), ("ing", ""), ("ing", "e"), ("ed", ""), ("s", "")) if b.endswith(s))):
            return a
    return None


def families(freq: list[str], words: set[str], forms: dict[str, str]) -> tuple[list[tuple[str, int]], dict[str, str]]:
    """按词频排出的独立词（词，词频排名），以及每个并入别人的词所属的词。
    只数 `words` 里的普通词：人名、地名、缩写、网络拼写不算词汇量"""
    rank = {}
    for i, w in enumerate(freq, 1):
        if w in words:
            rank.setdefault(w, i)
    deriv = load_derivations()
    heads, merged = [], {}
    for i, w in enumerate(freq, 1):
        if rank.get(w) != i:
            continue
        h = family_head(w, rank, deriv, forms)
        if h:
            merged[w] = h
        else:
            heads.append((w, i))
    return heads, merged


def load_reference(path: str) -> dict[str, int]:
    import openpyxl

    wb = openpyxl.load_workbook(path, read_only=True)
    out: dict[str, int] = {}
    for row in wb.worksheets[0].iter_rows(min_row=2, values_only=True):
        if row and row[0]:
            out.setdefault(str(row[0]).strip().lower(), len(out) + 1)
    return out


def agreeing(cands: list[str], ref: dict[str, int]) -> set[str]:
    """两份词表都有、且难度位置相近的词：各自只在这批词里排位置再比"""
    both = [w for w in cands if w in ref]
    mine = {w: i for i, w in enumerate(both, 1)}
    theirs = {w: i for i, w in enumerate(sorted(both, key=ref.__getitem__), 1)}
    ok = set()
    for w in both:
        a, b = mine[w], theirs[w]
        if abs(a - b) <= AGREE_SLACK or max(a, b) <= AGREE_RATIO * min(a, b):
            ok.add(w)
    return ok


def make_bands(heads: list[tuple[str, int]], glosses: dict[str, str], ok: set[str], rng: random.Random) -> list[dict]:
    bands, start = [], 1
    # 最后一段一直到词频表里的最后一个词族
    for end in [e for e in BAND_ENDS if e < len(heads)] + [len(heads)]:
        pool = [w for w, _ in heads[start - 1 : end] if w in ok and glosses.get(w)]
        picked = sorted(rng.sample(pool, min(PER_BAND, len(pool))))
        # 人工审阅去掉的词在抽完之后再去掉：改审阅名单不会让其他段重抽
        words = [{"w": w, "zh": OVERRIDES.get(w, glosses[w])} for w in picked if w not in REVIEW_DROP]
        bands.append({"from": start, "to": end, "words": words})
        start = end + 1
    return bands


def make_fakes(real: set[str], rng: random.Random) -> list[str]:
    fakes: set[str] = set()
    while len(fakes) < FAKE_COUNT:
        w = rng.choice(ONSETS) + rng.choice(VOWELS) + rng.choice(MIDDLES) + rng.choice(ENDINGS)
        if not 5 <= len(w) <= 10 or any(b in w for b in EXCLUDE if len(b) > 3):
            continue
        # 去掉常见词尾后也不能是真词（plomets、plometer 这类）
        stems = {w, w[:-1], w[:-2], w[:-3], w + "s", w + "e", w + "ed", w + "ing"}
        if not stems & real:
            fakes.add(w)
    return sorted(fakes)


def main() -> None:
    ref_path, dest = sys.argv[1], sys.argv[2]
    sys.stdout.reconfigure(encoding="utf-8")
    rng = random.Random(SEED)
    freq = load_freq()
    entries, forms = load_dict()
    wordnet = load_wordnet()
    # 算词汇量的普通词：词典有中文释义、WordNet 里也有，不是人名地名缩写
    words = {
        w
        for w, t in entries.items()
        if len(w) >= 3 and w.isascii() and w.isalpha() and w.islower() and w in wordnet and re.search("[aeiouy]", w)
        and not NAME_LIKE.search(t) and not re.search(r"(?m)^abbr", t) and gloss_of(t)
    }
    heads, merged = families(freq, words, forms)
    main_pos = load_main_pos()
    glosses = {}
    for w, _ in heads:
        if w not in EXCLUDE:
            glosses[w] = gloss_of(entries[w], main_pos.get(w)) or gloss_of(entries[w])
    ok = agreeing([w for w, _ in heads if w in glosses], load_reference(ref_path))
    bands = make_bands(heads, glosses, ok, rng)
    # 词族数 → 词频排名 的换算表：阅读门槛仍按词频排名划生词
    scale = [[i, heads[i - 1][1]] for i in range(SCALE_STEP, len(heads) + 1, SCALE_STEP)]
    if scale[-1][0] != len(heads):
        scale.append([len(heads), heads[-1][1]])
    real = {w.lower() for w in entries} | set(forms) | set(freq) | wordnet
    fakes = make_fakes(real, rng)
    assert not set(fakes) & real
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0, compresslevel=9) as z:
        doc = {"version": VERSION, "bands": bands, "fakes": fakes, "scale": scale}
        z.write(json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    Path(dest).write_bytes(out.getvalue())
    print(f"独立词 {len(heads)}，并入的派生/复合词 {len(merged)}，可出题 {len(ok)}")
    for b in bands:
        print(b["from"], b["to"], len(b["words"]), " ".join(f'{x["w"]}={x["zh"]}' for x in b["words"][:6]))
    print("换算", scale[:: len(scale) // 10])
    print("fakes", len(fakes), "bytes", len(out.getvalue()))


if __name__ == "__main__":
    main()
