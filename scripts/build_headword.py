#!/usr/bin/env python3
"""生成查词页词头用的数据 src-tauri/data/headword.tsv.gz：音标、音节、构词。

    py -3 -I scripts/build_headword.py src-tauri/data/headword.tsv.gz [--review 输出目录]

只用仓库里已有的数据：内置词典（ECDICT）的音标和释义、WordNet 的词性和派生关系、内置词频表。
每行：词 \t 音标 \t 音节（re-LUC-tant-ly，大写的是重读音节）\t 构词（reluctant=不情愿的+ly=…地）；没有的留空。

构词只收两种把握大的：词尾要在 WordNet 里查得到派生关系，词头要中文释义对得上；
再减去 SKIP 里人工看过、拆得不对的，加上 FIX 里手改的。
"""

import collections
import gzip
import html
import io
import re
import struct
import sys
import zipfile
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "src-tauri" / "data"
# 构词只看最常用的这么多词
TOP = 20_000

# ———————————————— 音标：旧写法换成现在通行的符号 ————————————————

SAME = str.maketrans({"ә": "ə", "є": "e", "ε": "e", "ɛ": "e", "^": "ɡ", "g": "ɡ", "ː": ":", "ˊ": "'", "ˈ": "'", "ˌ": ","})
SOUNDS = [
    ("tʃ", "tʃ"), ("dʒ", "dʒ"),
    ("aiə", "aɪə"), ("auə", "aʊə"), ("eiə", "eɪə"), ("əuə", "əʊə"), ("ɔiə", "ɔɪə"),
    ("aɪ", "aɪ"), ("aʊ", "aʊ"), ("eɪ", "eɪ"), ("ɔɪ", "ɔɪ"), ("əʊ", "əʊ"), ("oʊ", "əʊ"),
    ("ei", "eɪ"), ("ai", "aɪ"), ("ɔi", "ɔɪ"), ("ɒi", "ɔɪ"), ("au", "aʊ"), ("ɑɪ", "aɪ"), ("ɑi", "aɪ"), ("əu", "əʊ"), ("ou", "əʊ"),
    ("i:", "iː"), ("ɪ:", "iː"), ("u:", "uː"), ("ʊ:", "uː"), ("ɑ:", "ɑː"), ("ɔ:", "ɔː"), ("ɒ:", "ɔː"), ("ə:", "ɜː"), ("ɜ:", "ɜː"),
    ("iə", "ɪə"), ("ɪə", "ɪə"), ("eə", "eə"), ("uə", "ʊə"), ("ʊə", "ʊə"),
    ("ɔ", "ɒ"), ("ɒ", "ɒ"), ("i", "ɪ"), ("u", "ʊ"),
]
OK = set("pbtdkɡfvszʃʒθðmnŋlrjwhiɪeæɑɒɔʌəɜʊuaː'ˈˌx")
VOWEL = re.compile(r"aɪə|aʊə|eɪ|aɪ|ɔɪ|əʊ|aʊ|ɪə|eə|ʊə|[iɪuʊeæɑɒɔʌəɜ]ː?")


def modern(raw: str, w: str) -> str:
    """内置词典的音标 → 现在通行的写法（英式）；只留第一种读音，认不出的符号整条不要"""
    s = html.unescape(raw).strip("/ ").translate(SAME)
    s = re.sub(r"\\+:", "ɜ:", s)
    s = re.split(r"[;\[]|\(\?@\)|[.,](?=\s)", s)[0].strip(" .,")
    s = s.replace("(r)", "").replace("(", "").replace(")", "").replace(" ", "")
    # 有的词条把 ʊ 误写成 j：后面不是元音的 j 都是它
    s = re.sub(r"j(?![iɪuʊeæɑaɒɔʌəɜoj])", "ʊ", s)
    # 「ə'bju:s.ə'bju:z」：前一半已经是整个词，点号后面是另一种读音；否则是次重音
    size = len(re.findall(r"[aeiouy]+", w.removesuffix("e")))
    for m in re.finditer(r"[.,]", s):
        if "'" in s[: m.start()] and "'" in s[m.end():] and len(VOWEL.findall(s[: m.start()])) >= max(size, 1):
            s = s[: m.start()]
            break
    s = re.sub(r"[.,]", "ˌ", s)
    # 标了几个主重音的，最后一个才是，前面的当次重音
    s = "ˌ".join(s.rsplit("'", 1)[0].split("'")) + "ˈ" + s.rsplit("'", 1)[1] if "'" in s else s
    s = re.sub(r"ˌ+(?=[ˌˈ])", "", s)
    out, i = "", 0
    while i < len(s):
        for a, b in SOUNDS:
            if s.startswith(a, i):
                out, i = out + b, i + len(a)
                break
        else:
            out, i = out + s[i], i + 1
    out = re.sub(r"(?<=[^aeɔ])ɪ$", "i", out)
    return out if out and VOWEL.search(out) and set(out) <= OK else ""


# ———————————————— 音节：字母和音标的元音一一对上才要 ————————————————

DIGRAPHS = {"ch", "sh", "th", "ph", "wh", "ck", "gh", "ng", "gn", "kn", "wr", "tch", "sch"}
ONSETS = {"bl", "br", "cl", "cr", "dr", "fl", "fr", "gl", "gr", "pl", "pr", "tr", "tw", "thr", "chr", "phr", "shr", "ch", "sh", "th", "ph", "wh", "qu", "sch"}


def ipa_nuclei(ipa: str, loose: bool = False) -> list[int]:
    """音标里每个音节的核心在哪；词尾的 bl / tn 这类也算一个音节。
    loose：没有重读的 ɪə、ʊə 和 aɪə、aʊə 算两个音节（lith-i-um、vi-o-let）"""
    at = []
    for m in VOWEL.finditer(ipa):
        at.append(m.start())
        if loose and (m[0] in ("aɪə", "aʊə") or m[0] in ("ɪə", "ʊə") and not re.search(r"ˈ[^iɪuʊeæɑaɒɔʌəɜ]*$", ipa[: m.start()])):
            at.append(m.end() - 1)
    at += [m.start(1) for m in re.finditer(r"[pbtdkɡfvszʃʒθðmn](l|(?<!m)(?<!n)n)(?=$|[^iɪuʊeæɑɒɔʌəɜajˈˌ])", ipa)]
    return sorted(at)


HIATUS = re.compile(r"ia(?!l$)|io(?!n|us)|(?<!g)ua(?!l$)|eo(?!us|n$)|iu|ie(?=t|r$)|uou|ue(?=l$|nt|nc)|(?<=[ae])[iy](?=[aeo])")
PAIRS = {"ia", "io", "ie", "iu", "eo", "ea", "ei", "ua", "ue", "ui", "uo", "oe", "oi", "ao", "yi", "oa", "eu"}


def letter_nuclei(w: str, ipa: str) -> list[list[tuple[int, int]]]:
    """拼写里每个音节的元音字母在哪。不发音的 e、连着的两个元音算一个还是两个，都有几种可能，按可能性从大到小给出"""
    base = []
    for m in re.finditer(r"[aeiouy]+", re.sub(r"qu", "qw", re.sub(r"^y(?=[aeiou])", "j", w))):
        a, b = m.span()
        h = HIATUS.search(w, a)
        if h and h.start() + 1 < b:
            base += [(a, h.start() + 1), (h.start() + 1, b)]
        else:
            base.append((a, b))
    silent = []
    if len(base) > 1:
        a, b = base[-1]
        tail = w[a:]
        # recipe、karate 的 e 要念：音标以元音收尾
        spoken = VOWEL.match(ipa[-1]) or ipa.endswith("ː") or VOWEL.search(ipa[-2:]) and ipa[-1] in "ɪʊə"
        if w.endswith("e") and b - a == 1 and not re.search(r"[^aeiouylrw]le$", w) and (not spoken or w.endswith("re")):
            silent.append(len(base) - 1)
        elif re.search(r"[^aeioutd]ed$", w) or (tail == "es" and not re.search(r"(s|z|c|g|x|sh|ch)es$", w)):
            silent.append(len(base) - 1)
        elif ipa.endswith("kli") and w.endswith("ally"):
            silent.append(len(base) - 2)
    # 中间不发音的 e：lovely、movement、homemade
    inner = [i for i in range(1, len(base) - 1) if w[slice(*base[i])] == "e" and base[i][0] - base[i - 1][1] in (1, 2)]
    known = [i for i in inner if re.match(r"e(ly|ment|ness|less|ful|some|ty)", w[base[i][0]:])]
    drop = lambda *gone: [v for i, v in enumerate(base) if i not in gone]
    out = [drop(*silent, *known), drop(*silent)]
    out += [drop(*silent, i) for i in inner] if len(inner) == 1 else []
    if not w.endswith("e"):
        out.append(base)
    # 两个连着的元音分开念：只有一处可能时才分
    for spans in (out[0], out[1]):
        at = [(i, a + 1) for i, (a, b) in enumerate(spans) if b - a > 1 and w[a : a + 2] in PAIRS]
        if len(at) == 1:
            i, cut = at[0]
            out.append(spans[:i] + [(spans[i][0], cut), (cut, spans[i][1])] + spans[i + 1 :])
    return out


def syllables(w: str, ipa: str) -> str:
    """re-LUC-tant-ly；对不上返回空"""
    if w.endswith(("sm", "thm")):
        ipa = re.sub(r"(?<=[zð])ə(?=m$)", "", ipa)
    match = next(((v, s) for s in letter_nuclei(w, ipa) for v in (ipa_nuclei(ipa, True), ipa_nuclei(ipa)) if v and len(v) == len(s)), None)
    if not match:
        return ""
    vowels, spans = match
    if len(spans) == 1:
        return w.upper()
    if "ˈ" not in ipa:
        return ""
    ng = re.search(r"ŋ(?!ɡ)", ipa) is not None
    cuts = [0]
    for (_, end), (start, _) in zip(spans, spans[1:]):
        gap = w[end:start]
        if gap in ("x", "ck") or (gap == "ng" and ng):
            cut = start
        elif len(gap) <= 1 or (gap in DIGRAPHS and gap != "ng"):
            cut = end
        elif re.fullmatch(r".*[^aeiouy]l", gap) and w[start:] == "e":
            cut = start - 2  # ta-ble
        else:
            # 后一个音节尽量多带辅音，但至少给前一个留一个；ght、ng 不拆
            keep = 3 if gap.startswith("ght") else 2 if gap.startswith("ng") and ng else 1
            cut = next((start - n for n in (3, 2) if len(gap) - n >= keep or (n == len(gap) == 2 and gap in ONSETS)) if gap[-3:] in ONSETS or gap[-2:] in ONSETS else iter([]), start - 1)
            if gap[-(start - cut):] not in ONSETS and start - cut > 1:
                cut = start - 2 if gap[-2:] in ONSETS and len(gap) - 2 >= keep else start - 1
            cut = max(cut, end + min(keep, len(gap)) if keep > 1 else cut)
        cuts.append(cut)
    cuts.append(len(w))
    main = sum(1 for v in vowels if v < ipa.index("ˈ"))
    parts = [w[a:b] for a, b in zip(cuts, cuts[1:])]
    if main >= len(parts) or not all(parts):
        return ""
    parts[main] = parts[main].upper()
    return "-".join(parts)


# ———————————————— 构词 ————————————————

SUFFIXES = {
    "ation": "行为、结果", "ition": "行为、结果", "ion": "行为、结果", "ment": "行为、结果", "ness": "性质、状态",
    "able": "能够…的", "ible": "能够…的", "ance": "性质、行为", "ence": "性质、行为", "less": "没有…的", "ful": "充满…的",
    "ship": "身份、关系", "hood": "身份、时期", "ward": "朝着…的", "ous": "…的", "ive": "…的", "ity": "性质、状态",
    "ism": "主义、行为", "ist": "…的人", "ize": "使…化", "ise": "使…化", "ify": "使成为", "ant": "…的／人", "ent": "…的／人",
    "age": "行为、总称", "dom": "状态、领域", "ish": "像…的", "al": "…的", "er": "…的人或物", "or": "…的人或物", "ly": "…地",
    "en": "使变得", "ic": "…的", "ty": "性质、状态", "y": "…的",
}
# 同一个词尾，词性不同意思不同
BY_POS = {("al", "n"): "行为", ("ly", "a"): "…的", ("en", "a"): "…制的", ("y", "n"): "性质、行为", ("ant", "a"): "…的", ("ant", "n"): "…的人或物", ("ent", "a"): "…的", ("ent", "n"): "…的人或物"}
NEG = "[不无非未没失缺]"
PREFIXES = {
    "counter": ("反|对|抵", "反、对"), "inter": ("互|相|间|际|交", "互相、之间"), "super": ("超|特|极", "超"), "under": ("下|低|不足|少|欠", "下、不足"),
    "over": ("过|超|越", "过度、越过"), "anti": ("反|抗|防", "反、抗"), "semi": ("半", "半"), "mis": ("误|错|不|坏", "错误"), "non": (NEG, "非"),
    "out": ("超|胜|过|外", "超过、向外"), "pre": ("预|前|先|早", "预先、在前"), "sub": ("下|次|副|亚|分|小", "下、次"), "un": (NEG + "|难|解|开|卸|揭|松", "不、解开"),
    "re": ("再|重新|重|复|新|回", "再、重新"), "dis": (NEG + "|取消|解|反", "不、相反"), "in": (NEG, "不"), "im": (NEG, "不"), "il": (NEG, "不"), "ir": (NEG, "不"),
}
# 词尾接在什么词性后面，词根的意思就从那个词性里取
FROM = {
    **dict.fromkeys(["ation", "ition", "ion", "ment", "able", "ible", "ance", "ence", "er", "or", "ive", "ant", "ent"], "v"),
    **dict.fromkeys(["ness", "ity", "ty", "ly", "ize", "ise", "ify", "en", "ish"], "a"),
    **dict.fromkeys(["less", "ful", "ship", "hood", "ous", "ic", "ist", "dom", "y"], "n"),
}
LOOSE = {"less": "nv", "ful": "nv", "able": "nv", "ish": "na", "en": "na", "ize": "na", "ise": "na", "ify": "na", "ness": "a", "ous": "n", "ship": "n"}
# 规则查不到、人工补上的
EXTRA = {
    "undress": "un=解开+dress=穿衣", "unable": "un=不+able=能够的", "unbeaten": "un=不+beaten=被击败的",
    "usable": "us=使用+able=能够…的",
    "unusable": "un=不+us=使用+able=能够…的",
    **{w + "y": f"{w}={g}+y=…的" for w, g in {"sunn": "太阳", "spic": "香料", "sweat": "汗", "spott": "斑点", "steam": "蒸汽", "sugar": "糖", "smil": "微笑", "smell": "气味"}.items()},
}
# 人工看过，不该这么拆的
SKIP: set[str] = set("""organise organisation organize organization organizer palatable signify chopper choppy popper dresser foresight
aspen chicken galen linen maiden mitten regimen warden holden flatten grateful specify modify modifier flagship battleship starship steamship warship unravel bullish wholesome kitten
affinity apparently barely batter better buffer bust buster busty butter buttery commoner corny counter counterpart
counterpoint crank cranky crappy dearly disappoint discharge disconcert discord disgrace disgraceful dismantle dismiss
disorder dissolution dissolve dodger eerily expertise facility foundation fowler gabby ghastly gravity grizzly gummy
gutter hardly heady hopper horny immaterial inbound indifferent infamous intense intercourse intermediate intermission
invaluable jerky kinky lacy lately letter liner liver livery longer lousy luggage masonic mastery measurable mimic
miscarriage misrepresent mistake multiply nappy nearly outbound outfitter outskirt overbear overcome overly override
partisan passer pastor pastoral pasty pigskin plier portage porter predation preface preoccupation preoccupy presenter
presently pressurize prevent primer puller pursuant quaker rebound recoil recollection recover recreation redeem
redeemer reflex relapse repair repetition represent restoration restore salvage scarcely scenic scrappy selective
sensor servant shortly skipper slower smoother sower spinner standardise steamer steeper stringer supervisory supper
supple survey surveyor temperance tender tensor tiller toner tonic tower trapper trial tucker undermine underwrite
unopen verbal wanker westerly wholly woolly
""".split())
# 词根的意思人工改过的：词根，或「词根>词」
FIX: dict[str, str] = dict(x.split() for x in """character 特征|fashion 时尚|favor 赞许|favour 赞许|reason 道理|comfort 舒适|standard 标准|self 自己|straight 直的|length 长度|foot>footer 脚|credit>creditor 信贷|critic>criticise 批评|digit 数字|wood>wooden 木头|moisture 水分|pleasure>pleasurable 愉快|lord 贵族|catch>catchy 抓住|
care>careful 小心|care>careless 小心|care>carefully 小心|care>carelessly 小心|tire>tireless 疲倦|tire>tirelessly 疲倦|size>sizable 大小|size>sizeable 大小|search 搜索|pay>payable 支付|port>portable 携带|prefer 更喜欢|download 下载|conduct>semiconductor 传导|beat 击败|global 全球的|virtue>virtuous 美德|solve>insolvent 偿付|believe 相信|modern 现代的|help 帮助|
account>accountant 记帐|bank>banker 银行|engine>engineer 引擎|deal>dealer 交易|content>contentment 满足的|impress 留下印象|local>localize 地方的|local>localization 地方的|
man>manly 男子|populate>population 居住|refer 提到|row>rower 划船|sex>sexy 性感|simple>simply 简单的|sin>sinner 犯罪|tropic>tropical 热带|
divine>divination 预言|comfortable>comfortably 舒服的|considerable>considerably 相当大的|possible>possibly 可能的|probable>probably 很可能的|class>classy 等级|dirt>dirty 脏东西|humble>humbly 谦虚的|
subtle>subtly 微妙的|gentle>gently 温和的|visible>visibly 看得见的|incredible>incredibly 难以置信的|terrible>terribly 可怕的|integrate 结合|engage>disengage 接合|decent>indecent 得体的|
eligible 合格的|disciplinary 学科的|galactic 银河的|personal 个人的|play>interplay 作用|historic 历史的|boot>reboot 启动|charge>recharge 充电|
direct>redirect 指引|finance>refinance 融资|group 组|live>relive 经历|locate>relocate 定位|locate>relocation 定位|open>reopen 打开|surface>resurface 表面|
earth>unearth 泥土|grateful 感激的|just 公正的|leash 皮带|lucky 幸运的|settle>unsettle 安定|score>outscore 得分|side>outside 面|
side>underside 面|source>outsource 资源|perform>outperform 表现|drive>overdrive 驱动|size>oversize 尺寸|bacterial 细菌的|array>disarray 排列|band>disband 队伍|
stop>nonstop 停|natural>unnatural 自然的|natural>supernatural 自然的|world>underworld 世界|fiction>nonfiction 虚构|dress>undress 衣服|usable 可用的|even>uneven 平的|
open 打开|aware 意识到的|conscious 有意识的|cast>recast 铸造|birth>rebirth 出生|unite 联合|regard>disregard 重视|capital>capitalist 资本|
capital>capitalize 资本|capital>capitalization 资本|captive>captivity 被俘的|commerc 商业|confer>conference 商谈|conserve>conservation 保存|converse>conversation 交谈|converse>conversational 交谈|
complex>complexity 复杂的|defer>deference 顺从|depose>deposition 作证|emote 表现感情|famil 家庭|feature 特点|glory>glorious 光荣|goth>gothic 哥特人|
note 注意|joke>joker 开玩笑|parent 父母|provide 提供|resident 居住|reside 居住|sense>sensible 感觉|sense>sensibly 感觉|
solve>solvent 溶解|sweet 甜的|secrete>secretive 保密|simulate 模拟|start>restart 开始|tension 紧张|turn 转|urge 催促|
wool 羊毛|wood>woody 木头|wood>underwood 树木|psyche 心灵|price>overprice 定价|person>personal 人|person>personify 人|person>personally 人|
person>impersonal 人|clinic>clinically 诊所|accident>accidentally 意外|stable>unstable 稳定的|affirm 确认|scholar 学者|chair 主席|contract>contractor 签合同|
contract>contraction 收缩|elect 选举|like>likeness 相像的|like>likable 喜欢|like>likeable 喜欢|like>unlike 相像的|conduct>conductor 引导|conduct>conductive 传导|
conduct>conductivity 传导|conduct>conduction 传导|flatter 奉承|embroider 绣花|master 精通|receive>receiver 接收|stop>stopper 塞住|steady 稳定的|
present>presenter 主持|treat 对待|post>poster 张贴|play>replay 播放|sure>unsure 确信的|sure>surely 确信的|human>humanly 人的|human>humanity 人的|
human>inhuman 人的|human>superhuman 人的|bound 界限|expect 期待|exhaust>exhaustion 耗尽|gravitate 受引力|locate>location 位于|locate>locator 定位|
medium 媒介|mode>modal 方式|quick>quicker 快的|spouse 配偶|strip>stripper 剥去|topp 顶|vary>variable 变化|vary>variance 变化|
vary>variant 变化|verb 动词|slow>slower 慢的|nerve>nervous 神经|crime 犯罪|critic>critical 批评|critic>critically 批评|critic>criticize 批评|
graph>graphic 图|organ>organic 器官|passage 通过|propose>proposal 提议|pose 姿势|fair>unfairly 公平的|sound>resound 发声|return 归还|
partial 偏向一方的|consider>reconsider 考虑|retail 零售|tour>tourist 旅行|view>viewer 观看|view>review 看|view>reviewer 看|view>preview 看|
read>misread 读|worthy>unworthy 值得的|pack>unpack 打包|plug>unplug 插上|fold>unfold 折叠|wind>unwind 缠绕|equal>unequal 相等的|patient>impatient 有耐心的|
variant 变化的|pleas 使高兴|please>pleasant 使高兴|please>pleasantly 使高兴|formal 正式的|natal 出生的|mortal 会死的|coherent 连贯的|
practical 实际的|bear>bearable 忍受|break>breakage 打破|tone 音调|commission 委托|condense 浓缩|season>preseason 赛季|bake 烘烤|
drama 戏剧|cook 做饭|bond 结合|depend 依靠|exhibit 展出|perform>performance 表演""".replace("\n", "").split("|"))


def load():
    z = zipfile.ZipFile(DATA / "lens-ecdict.zip")
    idx, body = z.read("lens-ecdict.idx"), z.read("lens-ecdict.dict")
    entries, i = {}, 0
    while i < len(idx):
        n = idx.index(b"\0", i)
        off, size = struct.unpack(">II", idx[n + 1 : n + 9])
        entries[idx[i:n].decode()] = html.unescape(body[off : off + size].decode())
        i = n + 9
    freq = [ln.strip() for ln in gzip.open(DATA / "wordfreq_en.txt.gz", "rt", encoding="utf-8") if ln[0] != "#"]
    pos, der = collections.defaultdict(set), collections.defaultdict(set)
    for ln in gzip.open(DATA / "wordnet.tsv.gz", "rt", encoding="utf-8"):
        f = ln.rstrip("\n").split("\t")
        if f[0] == "I":
            pos[f[1]].add(f[2])
        elif f[0] == "D":
            for o in f[2].split("|"):
                der[f[1]].add(o)
                der[o].add(f[1])
    return entries, freq, pos, der


class Splitter:
    def __init__(self, entries, freq, pos, der):
        self.entries, self.pos, self.der = entries, pos, der
        self.rank = {w: i for i, w in enumerate(freq)}

    def items(self, w: str, kinds: str = "") -> list[str]:
        """内置词典里这个词的中文意思，拆成一个个短的；kinds 限定词性（n v a r）"""
        out = []
        for line in re.findall(r"<div>(.*?)</div>", self.entries.get(w, "")):
            tag = re.match(r"\s*(n|v|vt|vi|a|adj|ad|adv)\.", line)
            kind = {"adj": "a", "ad": "r", "adv": "r", "vt": "v", "vi": "v"}.get(tag[1], tag[1]) if tag else ""
            if kinds and kind and kind not in kinds:
                continue
            s = re.sub(r"\([^)]*\)|（[^）]*）|\[[^\]]*\]|<[^>]*>|【[^】]*】|^\s*([a-z]+\.\s*&?\s*)+", "", line)
            out += [x for x in re.split(r"[,，;；、\s]+", s) if re.fullmatch(r"[\u4e00-\u9fff…]{1,6}", x)]
        return out

    def gloss(self, base: str, kinds: str, near: list[str]) -> tuple[str, int]:
        """词根用哪个意思：和拆开的那个词的意思最像的（un·fair 取「公平的」，不取「展览会」）。返回（意思，有几个字对得上）"""
        text = " ".join(x for w in near for x in self.items(w))
        best, score = "", -9.0
        for i, x in enumerate(self.items(base, kinds) or self.items(base)):
            same = sum(1 for c in set(x) - set("的地得使不无人者性了…") if c in text)
            value = same - i * 0.01 - (0.5 if x[-1] in "者人" else 0)
            if value > score:
                best, score = x, value
        return best, max(0, round(score + 0.4))

    def stems(self, s: str):
        yield s
        yield s + "e"
        if s.endswith("i"):
            yield s[:-1] + "y"
        if len(s) > 3 and s[-1] == s[-2]:
            yield s[:-1]

    def suffix(self, w: str):
        for x in SUFFIXES:
            if w.endswith(x) and len(w) - len(x) >= 3:
                b = w[: -len(x)]
                for c in self.stems(b):
                    known = c in self.pos and c in self.rank and c != w
                    if known and (c in self.der[w] or (x == "ly" and "a" in self.pos[c] and self.pos[w] == {"r"})):
                        return b, x, c
                    # WordNet 没有连上的（care → careless）：这几个词尾意思固定，中文也对得上就算
                    if known and x in LOOSE and self.pos[c] & set(LOOSE[x]) and self.gloss(c, LOOSE[x], [w])[1] > 0:
                        return b, x, c
        return None

    def prefix(self, w: str):
        for x, (clue, _) in PREFIXES.items():
            b = w[len(x) :]
            common = self.rank.get(b, 1 << 30) < 15_000 or (x in ("un", "in", "im", "ir", "il") and b in self.pos)
            if not w.startswith(x) or len(b) < 4 or not common or not (self.pos[b] & self.pos[w]):
                continue
            g = re.sub(r"<[^>]+>|\[[^\]]*\]", "", re.sub(r'<div class="ph">.*?</div>', "", self.entries.get(w, "")))
            if not re.search(clue, g):
                continue
            if x in ("in", "im", "il", "ir") and not ("a" in self.pos[b] and "a" in self.pos[w]):
                continue
            if x == "re" and "v" not in self.pos[b]:
                continue
            return x, b
        return None

    def meaning(self, x: str, w: str) -> str:
        kinds = {"s": "a"}
        pos = {kinds.get(p, p) for p in self.pos[w]}
        for p in ("a", "n"):
            if pos == {p} and (x, p) in BY_POS:
                return BY_POS[(x, p)]
        return SUFFIXES[x]

    def split(self, w: str) -> str:
        """un=不+believ=相信+able=能够…的；拆不开返回空"""
        self.score = 1
        if w in SKIP:
            return ""
        if w in EXTRA:
            return EXTRA[w]
        shown, tail, base, near, kinds = w, [], w, [w], "nvar"
        if s := self.suffix(w):
            shown, x, base = s
            # comfortabl·y：le 结尾的形容词变副词，写成 y，意思同 ly
            as_ly = x == "y" and base.endswith("le") and "a" in self.pos[base] and "r" in self.pos[w]
            kinds = "a" if as_ly else FROM.get(x, "nva")
            tail = [f"{x}={'…地' if as_ly else self.meaning(x, w)}"]
            s2 = self.suffix(base) if base not in SKIP else None
            if s2 and shown.startswith(s2[0]) and len(shown) > len(s2[0]):
                tail.insert(0, f"{shown[len(s2[0]):]}={self.meaning(s2[1], base)}")
                near.append(base)
                shown, base, kinds = s2[0], s2[2], FROM.get(s2[1], "nva")
        head = []
        p = self.prefix(base) if base not in SKIP else None
        if p and shown.startswith(p[0]):
            near.append(base)
            shared = "".join(self.pos[p[1]] & self.pos[base]).replace("s", "a")
            # un 接形容词、名词是「不」（unhappy），只接动词才是「解开」（unlock）
            sense = PREFIXES[p[0]][1] if p[0] != "un" else "不" if set(shared) & {"a", "n"} else "解开"
            head = [f"{p[0]}={sense}"]
            kinds = "v" if p[0] == "re" else "a" if p[0] in ("in", "im", "il", "ir") or p[0] == "un" and "a" in shared else shared or kinds
            shown, base = shown[len(p[0]) :], p[1]
            # un·believ·able：去掉词头，剩下的还能拆词尾
            if not tail and base not in SKIP and (s := self.suffix(base)):
                near.append(base)
                shown, base, kinds = s[0], s[2], FROM.get(s[1], "nva")
                tail = [f"{s[1]}={self.meaning(s[1], p[1])}"]
        if not head and not tail:
            return ""
        g, self.score = self.gloss(base, kinds, near)
        g = FIX.get(base + ">" + w, FIX.get(base, g))
        return "+".join([*head, f"{shown}={g}", *tail]) if g else ""


def main() -> None:
    out = Path(sys.argv[1])
    entries, freq, pos, der = load()
    sp = Splitter(entries, freq, pos, der)
    top = set([w for w in freq if w in entries and w.isalpha()][:TOP])
    rows, stat = [], collections.Counter()
    for w in sorted(entries):
        if not re.fullmatch(r"[a-z]+", w):
            continue
        m = re.search(r'<div class="ph">(.*?)</div>', entries[w])
        ipa = modern(m[1], w) if m else ""
        syl = syllables(w, ipa) if ipa else ""
        parts = sp.split(w) if w in top else ""
        assert not syl or syl.replace("-", "").lower() == w, (w, syl)
        assert not parts or "".join(p.split("=")[0] for p in parts.split("+")) == w, (w, parts)
        stat.update(ipa=bool(ipa), noipa=bool(m and not ipa), multi=len(ipa_nuclei(ipa)) > 1, syl=bool(syl), parts=bool(parts))
        if ipa or parts:
            rows.append(f"{w}\t{ipa}\t{syl}\t{parts}")
    raw = ("\n".join(rows) + "\n").encode()
    with open(out, "wb") as f, gzip.GzipFile("", "wb", 9, f, mtime=0) as g:
        g.write(raw)
    print(dict(stat), len(rows), "行", out.stat().st_size, "字节")
    if "--review" in sys.argv:
        d = Path(sys.argv[sys.argv.index("--review") + 1])
        (d / "headword.tsv").write_bytes(raw)
        # 词根的意思和整个词对不上的，要人看
        with open(d / "suspect.txt", "w", encoding="utf-8") as f:
            for w in sorted(top):
                if (p := sp.split(w)) and sp.score == 0:
                    f.write(f"{re.sub('=[^+]*', '', p)} {next(x.split('=')[1] for x in p.split('+') if x.split('=')[1] not in {m for _, m in PREFIXES.values()})}|{'、'.join(sp.items(w)[:2])}\n")


if __name__ == "__main__":
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
    main()
