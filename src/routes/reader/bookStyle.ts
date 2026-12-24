// 书自己的排版：只留下影响意思的那几样（斜体、粗体、居中、小型大写、上下标、缩进……），
// 颜色、字体、字号、行高、宽高、浮动一律不要，仍由阅读设置决定。
// 做法是照着样式表给每个元素算出这几样的结果，直接写在元素上：书里的类名和样式表都不进界面。

/** 留下的几样。一条样式只要写了其中一样就要算 */
const PROPS = [
  "font-style",
  "font-weight",
  "font-variant",
  "font-variant-caps",
  "text-transform",
  "text-align",
  "text-indent",
  "text-decoration",
  "text-decoration-line",
  "vertical-align",
  "margin-left",
  "margin-right",
  "padding-left",
  "padding-right",
] as const;
type Prop = (typeof PROPS)[number];

/** 整章的字数到这么多，才看是不是「整章都是同一种格式」；献词、题记很短，整页居中是对的 */
const UNIFORM_CHARS = 1200;
/** 盖住这么多正文的格式不是强调，是书做坏了 */
const UNIFORM = 0.9;
/** 盖住这么多正文的首行缩进是这本书的段落样式 */
const INDENT_UNIFORM = 0.5;
const MAX_EM = 6;
const MAX_PERCENT = 15;

/** 缩进由阅读页自己排的元素 */
const OWN_INDENT = "ul, ol, li, dl, dd, dt, blockquote, table, thead, tbody, tfoot, tr, td, th, body, h1, h2, h3, h4, h5, h6";
const HEADING = "h1, h2, h3, h4, h5, h6";
const BOLD = "b, strong, h1, h2, h3, h4, h5, h6, th";
const ITALIC = "i, em, cite, dfn, var, address";

type Parse = (css: string) => CSSRule[];

/** 独立的样式表对象：不挂到页面上，里面的网址和 @import 都不会加载 */
const parseSheet: Parse = (css) => {
  const s = new CSSStyleSheet();
  s.replaceSync(css);
  return Array.from(s.cssRules);
};

/** 选择器有多具体：id × 1000000 + 类、属性、伪类 × 1000 + 标签 */
export function specificity(selector: string): number {
  const s = selector.replace(/"[^"]*"|'[^']*'/g, "");
  const n = (re: RegExp) => (s.match(re) ?? []).length;
  return n(/#[\w-]+/g) * 1_000_000 + n(/\.[\w-]+|\[[^\]]*\]|(?<!:):(?!:)[\w-]+/g) * 1000 + n(/(?:^|[\s>+~])[a-zA-Z][\w-]*|::[\w-]+/g);
}

interface Decl {
  value: string;
  /** 比大小用：!important、写在标签上、具体程度 */
  rank: number;
}
type Declared = Map<Prop, Decl>;

const IMPORTANT = 1e12;
const INLINE = 1e10;

function put(to: Map<Element, Declared>, el: Element, style: CSSStyleDeclaration, rank: number) {
  let d = to.get(el);
  for (const p of PROPS) {
    const value = style.getPropertyValue(p).trim().toLowerCase();
    if (!value) continue;
    const r = rank + (style.getPropertyPriority(p) ? IMPORTANT : 0);
    if (!d) to.set(el, (d = new Map()));
    const old = d.get(p);
    if (!old || r >= old.rank) d.set(p, { value, rank: r });
  }
}

function eachRule(rules: CSSRule[], run: (r: CSSStyleRule) => void) {
  for (const r of rules) {
    if ("selectorText" in r) run(r as CSSStyleRule);
    // 给别的设备写的（Kindle 专用、打印）不算
    else if ("conditionText" in r && "media" in r && "cssRules" in r && matchMedia((r as CSSMediaRule).conditionText).matches) eachRule(Array.from((r as CSSMediaRule).cssRules), run);
  }
}

/** 缩进换成 em（书页窄，写死的长度不合适），负的不要，太宽的压到上限 */
function indent(value: string, negative = false): string | null {
  const m = /^(-?[\d.]+)(em|rem|px|pt|%)$/.exec(value);
  if (!m) return null;
  const n = Number(m[1]);
  if (!n || (n < 0 && !negative)) return null;
  const clamp = (v: number, max: number) => Math.max(-max, Math.min(max, Math.round(v * 100) / 100));
  if (m[2] === "%") return `${clamp(n, MAX_PERCENT)}%`;
  return `${clamp(m[2] === "px" ? n / 16 : m[2] === "pt" ? n / 12 : n, MAX_EM)}em`;
}

const heavy = (v: string) => v === "bold" || v === "bolder" || Number(v) >= 600;
const light = (v: string) => v === "normal" || v === "lighter" || (Number(v) > 0 && Number(v) < 600);

/** 一个元素上要写的样式 */
function wanted(el: Element, d: Declared): [string, string][] {
  const v = (p: Prop) => d.get(p)?.value ?? "";
  const out: [string, string][] = [];
  const style = v("font-style");
  if (style.startsWith("italic") || style.startsWith("oblique")) out.push(["font-style", "italic"]);
  else if (style === "normal") out.push(["font-style", "normal"]);
  const weight = v("font-weight");
  if (heavy(weight)) out.push(["font-weight", "700"]);
  else if (light(weight) && !el.matches(HEADING)) out.push(["font-weight", "400"]);
  const caps = v("font-variant-caps") || v("font-variant");
  if (/small-caps/.test(caps)) out.push(["font-variant", "small-caps"]);
  else if (caps === "normal") out.push(["font-variant", "normal"]);
  const transform = v("text-transform");
  if (/^(uppercase|lowercase|capitalize|none)$/.test(transform)) out.push(["text-transform", transform]);
  const align = v("text-align");
  if (align === "center" || align === "-webkit-center") out.push(["text-align", "center"]);
  else if (align === "right" || align === "end") out.push(["text-align", "right"]);
  else if (/^(left|start|justify)$/.test(align)) out.push(["text-align", "var(--reader-align, start)"]);
  const line = v("text-decoration-line") || v("text-decoration");
  if (!el.matches("a")) {
    if (/\bunderline\b/.test(line)) out.push(["text-decoration", "underline"]);
    else if (/\bline-through\b/.test(line)) out.push(["text-decoration", "line-through"]);
  }
  const raise = v("vertical-align");
  if ((raise === "super" || raise === "sub") && !el.matches("sup, sub")) out.push(["vertical-align", raise], ["font-size", "0.75em"], ["line-height", "0"]);
  if (!el.matches(OWN_INDENT)) {
    let left = false;
    for (const p of ["margin-left", "margin-right", "padding-left", "padding-right"] as const) {
      const size = indent(v(p));
      if (!size) continue;
      out.push([p, size]);
      left ||= p.endsWith("left");
    }
    const first = indent(v("text-indent"), true);
    if (first && (left || !first.startsWith("-"))) out.push(["text-indent", first]);
  }
  return out;
}

/** 本来就是这样、不用写的：没有斜体的祖先时写 normal 之类 */
const PLAIN: Record<string, { value: string; from: string }> = {
  "font-style": { value: "normal", from: ITALIC },
  "font-weight": { value: "400", from: BOLD },
  "font-variant": { value: "normal", from: "" },
  "text-transform": { value: "none", from: "" },
  "text-align": { value: "var(--reader-align, start)", from: "center" },
};

/** 照书里的样式表给正文每个元素写上要保留的样式；元素上原来的 style、align 去掉。不改动文字和结构 */
export function applyBookStyle(body: HTMLElement, sheets: string[], parse: Parse = parseSheet): void {
  const declared = new Map<Element, Declared>();
  const all = Array.from(body.querySelectorAll<HTMLElement>("*")).filter((el) => !el.closest("svg, math"));
  for (const el of all) {
    const align = el.getAttribute("align")?.trim().toLowerCase();
    if (align && /^(center|right)$/.test(align) && !el.matches("img, table")) declared.set(el, new Map([["text-align", { value: align, rank: -1 }]]));
  }
  for (const css of sheets) {
    let rules: CSSRule[];
    try {
      rules = parse(css);
    } catch {
      continue;
    }
    eachRule(rules, (r) => {
      if (!PROPS.some((p) => r.style.getPropertyValue(p))) return;
      for (const sel of r.selectorText.split(/,(?![^(]*\))/)) {
        const rank = specificity(sel);
        let hit: Iterable<Element>;
        try {
          // 写给整本书的（body { … }）是基准，不算强调；::first-letter 之类只管一部分，也不算
          if (/::|:first-l/.test(sel) || /^\s*(html|body)[^\s>+~]*\s*$/i.test(sel)) continue;
          hit = body.querySelectorAll(sel);
        } catch {
          continue;
        }
        for (const el of hit) if (!el.closest("svg, math")) put(declared, el, r.style, rank);
      }
    });
  }
  for (const el of all) {
    if (!el.hasAttribute("style")) continue;
    put(declared, el, el.style, INLINE);
    el.removeAttribute("style");
  }

  const groups = new Map<string, HTMLElement[]>();
  const plan = new Map<HTMLElement, [string, string][]>();
  for (const el of all) {
    const d = declared.get(el);
    const list = d ? wanted(el, d) : [];
    if (!list.length) continue;
    plan.set(el, list);
    for (const [p, value] of list) {
      const key = `${p}:${value}`;
      const g = groups.get(key);
      if (g) g.push(el);
      else groups.set(key, [el]);
    }
  }
  if (!plan.size) return;

  // 整章都是同一种格式的那条不用
  const total = (body.textContent ?? "").length;
  const drop = new Set<string>();
  for (const [key, els] of groups) {
    const first = key.startsWith("text-indent:") && !key.startsWith("text-indent:-");
    if (total < UNIFORM_CHARS && !first) continue;
    const set = new Set<Element>(els);
    let covered = 0;
    for (const el of els) {
      let up = el.parentElement;
      while (up && up !== body && !set.has(up)) up = up.parentElement;
      if (!up || up === body) covered += (el.textContent ?? "").length;
    }
    if (covered >= total * (first ? INDENT_UNIFORM : UNIFORM)) drop.add(key);
  }

  // 从外往里写：外面没有斜体时，里面写的 normal 是多余的
  for (const [el, list] of plan) {
    for (const [p, value] of list) {
      if (drop.has(`${p}:${value}`)) continue;
      const plain = PLAIN[p];
      if (plain?.value === value && !(plain.from && el.closest(plain.from)) && !el.parentElement?.closest(`[style*="${p}"]`)) continue;
      el.style.setProperty(p, value);
    }
  }
}
