// 搜索框：100ms 防抖查词 + 前缀候选下拉。
// ↑↓ 选候选、Enter 立即查并全选（接着输入即替换）、Esc 先关下拉再清空；Tab 交给页面跳到第一张卡片。
// 输入框是单行起步、随内容长高的 textarea：长句子折行显示全，不会被挤出框外。
// 框里是纯汉字的词（铬钼钢）时：点哪个字查哪个字（钼），拖选查几个字；Enter 仍查整个词。
// 粘贴的是一整句时：句子留在框里，点句中的词就选中并查它，Shift+点 / 拖选查一段；光标移到词上按 Enter 也行。
// 带 `*` 时是通配符：下拉框列出匹配的词头（最多 50 个），Enter 查第一个（或选中的那个）。

import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from "react";
import { suggest } from "../ipc/lookup";
import { SearchIcon } from "./icons";
import { isHanPhrase, isHeadwordHit, isSentenceInput, markHeadword, wordSpan } from "./sentence";
import { markHint } from "./Hint";
import { isWildcard, WILDCARD_LIMIT } from "./wildcard";
import styles from "./SearchBox.module.css";
import { tr } from "../i18n";

const DEBOUNCE_MS = 100;

export interface SearchBoxHandle {
  focus: () => void;
  setValue: (v: string) => void;
  /** 从页面别处开始打字：用这个字符替换原来的词，光标放在末尾，照常联想与查询 */
  startTyping: (ch: string) => void;
  /** 框里是一整句时选中其中一段（区间相对去掉首尾空白后的句子） */
  selectInSentence: (start: number, end: number) => void;
}

interface Props {
  /** commit = 用户明确发起（Enter / 选候选），否则是输入防抖触发 */
  onSearch: (q: string, commit: boolean) => void;
  /** Tab（下拉未打开时）：跳到结果区 */
  onTabOut: () => void;
  /** 框里是一整句时选中了其中的词（区间相对去掉首尾空白后的句子） */
  onPickInSentence?: (sentence: string, start: number, end: number) => void;
}

export const SearchBox = forwardRef<SearchBoxHandle, Props>(function SearchBox({ onSearch, onTabOut, onPickInSentence }, ref) {
  const [value, setValue] = useState("");
  const [items, setItems] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const suggestSeq = useRef(0);
  const listId = useId();

  useImperativeHandle(ref, () => ({
    focus: () => {
      // 滚动交给调用的一方（要滑回顶部），聚焦本身不跳
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    },
    setValue: (v) => {
      clearTimeout(timer.current);
      setValue(v);
      setOpen(false);
    },
    startTyping: (ch) => {
      input.current?.focus();
      onChange(ch);
      requestAnimationFrame(() => input.current?.setSelectionRange(ch.length, ch.length));
    },
    selectInSentence: (start, end) => {
      const el = input.current;
      if (!el) return;
      const lead = el.value.length - el.value.trimStart().length;
      el.focus();
      el.setSelectionRange(start + lead, end + lead);
    },
  }));

  useEffect(() => () => clearTimeout(timer.current), []);

  const runNow = (q: string) => {
    clearTimeout(timer.current);
    // 让还在路上的候选请求作废：Enter 之后下拉框不能再弹出来
    suggestSeq.current++;
    setOpen(false);
    setActive(-1);
    onSearch(q, true);
  };

  const onChange = (q: string) => {
    setValue(q);
    setActive(-1);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      onSearch(q, false);
      const seq = ++suggestSeq.current;
      const wild = isWildcard(q);
      // 像句子的（长的中文词头也像）：词典里正好有这个词头时照常给候选
      const sentence = !wild && onPickInSentence && isSentenceInput(q);
      suggest(q, wild ? WILDCARD_LIMIT : 8)
        .then((list) => {
          if (seq !== suggestSeq.current) return;
          if (wild) {
            // 没有匹配的也打开下拉框，说一声
            setItems(list);
            setOpen(true);
            return;
          }
          if (sentence) {
            if (!isHeadwordHit(q, list)) {
              setItems([]);
              setOpen(false);
              return;
            }
            markHeadword(q);
          }
          setItems(list);
          setOpen(list.length > 0 && !(list.length === 1 && list[0] === q.trim().toLowerCase()));
        })
        .catch(() => setItems([]));
    }, DEBOUNCE_MS);
  };

  // 框里是一整句：把选区 / 光标扩到整词，选中它并交给页面去查。不是句子时返回 false
  // 点击时传入鼠标位置：中文词挨着没有空格，光标落在两个词之间时要看点的是哪个字
  const pickInSentence = (point?: { x: number; y: number }) => {
    const el = input.current;
    if (!el || !onPickInSentence || !isSentenceInput(value)) return false;
    let [from, to] = [el.selectionStart ?? 0, el.selectionEnd ?? 0];
    if (point && from === to && from > 0 && charHit(el, from - 1, point)) from = to = from - 1;
    const span = wordSpan(value, from, to);
    if (!span) return true;
    el.setSelectionRange(span.start, span.end);
    const lead = value.length - value.trimStart().length;
    onPickInSentence(value.trim(), span.start - lead, span.end - lead);
    return true;
  };

  // 框里是纯汉字的词：点到的字（或拖选的几个字）单独查，框里的词不动
  const pickHanChar = (point: { x: number; y: number }) => {
    const el = input.current;
    if (!el || !isHanPhrase(value)) return;
    let [from, to] = [el.selectionStart ?? 0, el.selectionEnd ?? 0];
    if (from > to) [from, to] = [to, from];
    if (from === to) {
      // 光标在两个字之间：看鼠标点在前一个字还是后一个字上
      const i = from > 0 && (from >= value.length || charHit(el, from - 1, point)) ? from - 1 : from;
      [from, to] = [i, i + 1];
    }
    const part = value.slice(from, to).trim();
    if (!/^\p{Script=Han}+$/u.test(part)) return;
    el.setSelectionRange(from, to);
    markHint("han-char");
    runNow(part);
  };

  const pick = (s: string) => {
    setValue(s);
    runNow(s);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" && items.length > 0) {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % items.length);
    } else if (e.key === "ArrowUp" && open) {
      e.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (open && active >= 0) pick(items[active]);
      else if (isWildcard(value)) {
        if (items.length > 0) pick(items[0]);
        return;
      } else if (pickInSentence()) return;
      else runNow(value);
      // 查完全选，直接输入下一个词就会替换掉
      requestAnimationFrame(() => input.current?.select());
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (open) setOpen(false);
      else {
        setValue("");
        runNow("");
      }
    } else if (e.key === "Tab" && !e.shiftKey) {
      if (open) setOpen(false);
      e.preventDefault();
      onTabOut();
    }
  };

  const activeId = open && active >= 0 ? `${listId}-${active}` : undefined;

  return (
    <div className={styles.wrap}>
      <label className={styles.box} data-ui="search">
        <span className={styles.icon}>
          <SearchIcon />
        </span>
        <span className="sr-only">{tr("查词")}</span>
        <textarea
          ref={input}
          data-hint="search"
          className={styles.input}
          rows={1}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          placeholder={tr("输入单词、短语，或粘贴一句话")}
          value={value}
          // 粘贴来的换行当空格：查的是一句话 / 一个词，不是多行文本
          onChange={(e) => onChange(e.target.value.replace(/\r?\n/g, " "))}
          onKeyDown={onKeyDown}
          onMouseUp={(e) => {
            const point = { x: e.clientX, y: e.clientY };
            // 点在已选中的文字上时，浏览器在 mouseup 之后才把选区收成光标：等它收完再读
            setTimeout(() => {
              if (!pickInSentence(point)) pickHanChar(point);
            });
          }}
          onBlur={() => setOpen(false)}
        />
        <span className={styles.hint} aria-hidden="true">
          {value ? tr("Esc 清空") : "Ctrl+K"}
        </span>
      </label>
      {open && items.length === 0 && isWildcard(value) && (
        <p className={`${styles.list} ${styles.empty}`} role="status">
          {tr("没有匹配的词头")}
        </p>
      )}
      {open && items.length > 0 && (
        <ul id={listId} role="listbox" aria-label={tr("候选词")} className={styles.list}>
          {items.map((s, i) => (
            <li key={s} role="presentation">
              <button
                type="button"
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                tabIndex={-1}
                className={styles.option}
                // mousedown 先于 input 的 blur，避免下拉先被关掉
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(s);
                }}
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

/** 点的位置是不是落在第 i 个字上：用一个和输入框排版相同的隐形副本量出这个字的位置 */
function charHit(el: HTMLTextAreaElement, i: number, p: { x: number; y: number }): boolean {
  const cs = getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  const mirror = document.createElement("div");
  for (const k of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "paddingLeft", "paddingRight", "paddingTop", "paddingBottom", "borderLeftWidth", "borderRightWidth", "borderTopWidth", "borderBottomWidth", "borderStyle", "textIndent", "wordSpacing"] as const)
    mirror.style[k] = cs[k];
  Object.assign(mirror.style, {
    position: "fixed",
    left: `${rect.left}px`,
    top: `${rect.top - el.scrollTop}px`,
    boxSizing: "border-box",
    width: `${el.clientWidth + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth)}px`,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    visibility: "hidden",
    pointerEvents: "none",
  });
  const text = document.createTextNode(el.value);
  mirror.appendChild(text);
  document.body.appendChild(mirror);
  try {
    const range = document.createRange();
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const r = range.getBoundingClientRect();
    return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
  } finally {
    mirror.remove();
  }
}
