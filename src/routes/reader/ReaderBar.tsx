// 阅读时的顶栏：平时只有章节名；鼠标移到顶部、键盘焦点进来、开着 Aa 面板时才出现按钮。编辑文章时一直显示编辑用的按钮。

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Hint, markHint } from "../../components/Hint";
import { BackIcon, ContextPanelIcon, DownloadIcon, SidebarIcon } from "../../components/icons";
import { tr } from "../../i18n";
import { useKeyLabel } from "../../keys";
import { useReader } from "../../stores/reader";
import { toggleSide } from "./sides";
import styles from "./ReaderBar.module.css";

/** 刚打开时先亮一会儿，让人知道按钮在这里 */
const GREET_MS = 1500;
/** 鼠标离开后多久收起 */
const LEAVE_MS = 500;
/** 翻页时栏浮在页面上：收着的时候，鼠标要到栏上方这么高的一条里（正文第一行上面的空白）才叫出来，免得挡住第一行 */
const FLOAT_REACH = 18;

interface Props {
  /** 换一本书就重新亮一下 */
  openKey: number | undefined;
  title: string;
  /** 正文会从栏的下面滚过去：栏要有底色 */
  over: boolean;
  onBack: () => void;
  /** PDF 书：正在看哪种；别的书为 null */
  pdf: { view: "reflow" | "pages"; onChange: (v: "reflow" | "pages") => void } | null;
  onExport: (() => void) | null;
  aaOpen: boolean;
  onAa: (open: boolean) => void;
  /** Aa 面板（开着时） */
  aa: ReactNode;
  /** 正在编辑：换成编辑用的按钮 */
  editing: ReactNode | null;
}

export function ReaderBar({ openKey, title, over, onBack, pdf, onExport, aaOpen, onAa, aa, editing }: Props) {
  const bar = useRef<HTMLElement>(null);
  const [near, setNear] = useState(true);
  const nearRef = useRef(true);
  nearRef.current = near;
  const float = !over;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pinned = useRef(false);
  pinned.current = aaOpen || editing !== null;

  useEffect(() => {
    const hideIn = (ms: number) => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        // 键盘焦点还在栏里就不收
        if (!bar.current?.querySelector(":focus-visible")) setNear(false);
      }, ms);
    };
    setNear(true);
    hideIn(GREET_MS);
    let inside = false;
    const onMove = (e: MouseEvent) => {
      const el = bar.current;
      const r = el?.getBoundingClientRect();
      if (!el || !r) return;
      // 从窗口顶到栏的下沿都算「顶部」（翻页时栏收着只算栏上方一小条）；两侧栏上方不算。栏露着时 Aa 面板挂在栏里，鼠标在面板上也算
      const reach = float && !nearRef.current ? r.top + FLOAT_REACH : r.bottom + 6;
      const now = (e.clientY <= reach && e.clientX >= r.left && e.clientX <= r.right) || (nearRef.current && e.target instanceof Node && el.contains(e.target));
      if (now) {
        clearTimeout(timer.current);
        setNear(true);
      } else if (inside) hideIn(LEAVE_MS);
      inside = now;
    };
    const onLeave = () => {
      inside = false;
      hideIn(LEAVE_MS);
    };
    const onBlur = () => hideIn(LEAVE_MS);
    const el = bar.current;
    window.addEventListener("mousemove", onMove, { passive: true });
    document.documentElement.addEventListener("mouseleave", onLeave);
    el?.addEventListener("focusout", onBlur);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener("mousemove", onMove);
      document.documentElement.removeEventListener("mouseleave", onLeave);
      el?.removeEventListener("focusout", onBlur);
    };
  }, [openKey, float]);

  const shown = near || pinned.current;
  const navOpen = useReader((s) => s.navHost !== null);
  const panelOpen = useReader((s) => s.sideHost !== null);
  const kNav = useKeyLabel("toggleNav");
  const kPanel = useKeyLabel("toggleContext");

  return (
    <header
      ref={bar}
      className={styles.bar}
      data-reader-bar=""
      data-over={over || undefined}
      data-shown={shown || undefined}
      onFocus={(e) => {
        if (!e.target.matches(":focus-visible")) return;
        clearTimeout(timer.current);
        setNear(true);
      }}
    >
      <div className={styles.group}>
        <button type="button" className={styles.icon} aria-label={tr("返回书库")} title={tr("返回书库")} onClick={onBack} disabled={editing !== null}>
          <BackIcon />
        </button>
        <button
          type="button"
          className={styles.icon}
          data-hint="toc"
          aria-label={tr("目录、批注、书签")}
          aria-pressed={navOpen}
          title={`${tr("目录、批注、书签")}（${kNav}）`}
          onClick={() => {
            markHint("toc");
            toggleSide("nav");
          }}
        >
          <SidebarIcon />
        </button>
        <Hint id="toc" anchor="toc" show={shown && !navOpen && editing === null}>
          {tr("目录、批注、书签都在左栏里，点这里打开。")}
        </Hint>
      </div>
      <span className={styles.title}>{title}</span>
      <div className={`${styles.group} ${styles.end}`}>
        {editing ?? (
          <>
            {pdf && (
              <div role="group" aria-label={tr("PDF 显示方式")} className={styles.segmented}>
                <button type="button" aria-pressed={pdf.view === "reflow"} onClick={() => pdf.onChange("reflow")} title={tr("按 Lens 的排版阅读，标出生词")}>
                  {tr("重排")}
                </button>
                <button type="button" aria-pressed={pdf.view === "pages"} onClick={() => pdf.onChange("pages")} title={tr("照原样一页页显示，图表公式都在")}>
                  {tr("原版")}
                </button>
              </div>
            )}
            <div className={styles.aaWrap} data-aa="">
              <button type="button" className={`${styles.icon} ${styles.aaBtn}`} aria-label={tr("阅读设置")} aria-expanded={aaOpen} title={tr("阅读设置")} onClick={() => onAa(!aaOpen)}>
                Aa
              </button>
              {aaOpen && aa}
            </div>
            <button type="button" className={styles.icon} aria-label={tr("导出")} title={tr("导出 PDF / HTML：标注过的原文 + 词汇表")} onClick={() => onExport?.()} disabled={!onExport}>
              <DownloadIcon size={16} />
            </button>
            <button type="button" className={styles.icon} aria-label={tr("释义、生词、拆解")} aria-pressed={panelOpen} title={`${tr("释义、生词、拆解")}（${kPanel}）`} onClick={() => toggleSide("context")}>
              <ContextPanelIcon />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
