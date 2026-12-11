// 截图取词窗口：冻结的屏幕铺满窗口，拖一个框认出里面的字（或直接点一个词），
// 认出的词描上细框，悬停看词性和中文，点词在旁边弹出查词小窗。Esc 或右键退出。

import { useCallback, useEffect, useRef, useState } from "react";
import { tr } from "../../i18n";
import { wordGlosses, type WordGloss } from "../../ipc/lookup";
import { ocrClose, ocrImage, ocrLookup, ocrReady, ocrRecognize, ocrShot, onOcrShot, type ShotMeta } from "../../ipc/ocr";
import { paragraphOf, wordAt, type OcrLine } from "./layout";
import styles from "./OcrWindow.module.css";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 拖动不到这么多像素算点击 */
const CLICK = 5;
/** 直接点词时，认光标周围这么大一块（CSS 像素） */
const BAND = { w: 640, h: 110 };

const norm = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  w: Math.abs(a.x - b.x),
  h: Math.abs(a.y - b.y),
});

export function OcrWindow() {
  const [shot, setShot] = useState<ShotMeta | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [drag, setDrag] = useState<Box | null>(null);
  const [region, setRegion] = useState<Box | null>(null);
  const [lines, setLines] = useState<OcrLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [glosses, setGlosses] = useState<Map<string, WordGloss | null>>(new Map());
  const start = useRef<{ x: number; y: number } | null>(null);
  const seq = useRef(0);

  // 截图的物理像素 / 窗口的 CSS 像素
  const ratio = shot ? shot.width / Math.max(1, window.innerWidth) : window.devicePixelRatio || 1;

  const load = useCallback((meta: ShotMeta) => {
    setShot(meta);
    setDrag(null);
    setRegion(null);
    setLines([]);
    setMessage(null);
    setHover(null);
    // 截图解码好再换上、再显示窗口，不闪上一张
    ocrImage().then(
      (buf) => {
        const next = URL.createObjectURL(new Blob([buf], { type: "image/bmp" }));
        const img = new Image();
        img.onload = () => {
          setUrl((old) => {
            if (old) URL.revokeObjectURL(old);
            return next;
          });
          requestAnimationFrame(() => void ocrReady());
        };
        img.src = next;
      },
      () => undefined,
    );
  }, []);

  useEffect(() => {
    const un = onOcrShot(load);
    // 窗口第一次建好时可能错过了推送
    void ocrShot().then((m) => m && load(m));
    return () => void un.then((f) => f());
  }, [load]);

  const close = useCallback(() => {
    seq.current++;
    setUrl((old) => {
      if (old) URL.revokeObjectURL(old);
      return null;
    });
    setShot(null);
    void ocrClose();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const lookup = useCallback(
    (all: OcrLine[], li: number, wi: number) => {
      const p = paragraphOf(all);
      const span = p.spans[li]?.[wi];
      const w = all[li]?.words[wi];
      if (!span || !w) return;
      void ocrLookup(span.word, p.text, [span.start, span.end], w.x, w.y, w.h).catch((e) => setMessage(String(e)));
    },
    [],
  );

  /** 认一块（CSS 像素）；`at` 给了就是直接点词：认完查点中的那个 */
  const recognize = useCallback(
    (box: Box, at?: { x: number; y: number }) => {
      const id = ++seq.current;
      setRegion(box);
      setLines([]);
      setHover(null);
      setMessage(null);
      setBusy(true);
      ocrRecognize(box.x * ratio, box.y * ratio, box.w * ratio, box.h * ratio).then(
        (got) => {
          if (id !== seq.current) return;
          setBusy(false);
          setLines(got);
          if (got.length === 0) {
            setMessage(tr("这里没认出文字，换个地方框选试试"));
            return;
          }
          if (at) {
            const hit = wordAt(got, at.x * ratio, at.y * ratio);
            if (hit) lookup(got, hit[0], hit[1]);
          }
        },
        (e) => {
          if (id !== seq.current) return;
          setBusy(false);
          setMessage(String(e));
        },
      );
    },
    [ratio, lookup],
  );

  // 悬停的词：取词性和中文（同一个词只取一次）
  const hoverWord = hover ? paragraphOf(lines).spans[hover[0]]?.[hover[1]]?.word : undefined;
  useEffect(() => {
    if (!hoverWord || glosses.has(hoverWord)) return;
    let alive = true;
    wordGlosses([hoverWord]).then(
      (list) => alive && setGlosses((m) => new Map(m).set(hoverWord, list[0] ?? null)),
      () => alive && setGlosses((m) => new Map(m).set(hoverWord, null)),
    );
    return () => {
      alive = false;
    };
  }, [hoverWord, glosses]);

  if (!shot || !url) return null;

  const onDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    start.current = { x: e.clientX, y: e.clientY };
    setDrag({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
  };
  const onMove = (e: React.MouseEvent) => {
    if (start.current) setDrag(norm(start.current, { x: e.clientX, y: e.clientY }));
  };
  const onUp = (e: React.MouseEvent) => {
    const s = start.current;
    start.current = null;
    setDrag(null);
    if (!s || e.button !== 0) return;
    const box = norm(s, { x: e.clientX, y: e.clientY });
    if (box.w >= CLICK || box.h >= CLICK) {
      recognize(box);
      return;
    }
    // 点击：点在认出的词上就查它，否则认光标周围一条再查
    const hit = wordAt(lines, e.clientX * ratio, e.clientY * ratio);
    if (hit) lookup(lines, hit[0], hit[1]);
    else recognize({ x: e.clientX - BAND.w / 2, y: e.clientY - BAND.h / 2, w: BAND.w, h: BAND.h }, { x: e.clientX, y: e.clientY });
  };

  const shown = drag && (drag.w >= CLICK || drag.h >= CLICK) ? drag : region;
  const spans = paragraphOf(lines).spans;
  const hovered = hover ? lines[hover[0]]?.words[hover[1]] : undefined;
  const gloss = hoverWord ? glosses.get(hoverWord) : undefined;

  return (
    <div
      className={styles.stage}
      style={{ backgroundImage: `url(${url})` }}
      onMouseDown={onDown}
      onMouseMove={onMove}
      onMouseUp={onUp}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {shown ? <div className={styles.cut} style={{ left: shown.x, top: shown.y, width: shown.w, height: shown.h }} data-busy={busy || undefined} /> : <div className={styles.dim} />}

      {lines.map((line, li) =>
        line.words.map((w, wi) =>
          spans[li]?.[wi] ? (
            <span
              key={`${li}-${wi}`}
              className={styles.word}
              data-hover={(hover && hover[0] === li && hover[1] === wi) || undefined}
              style={{ left: w.x / ratio - 2, top: w.y / ratio - 2, width: w.w / ratio + 4, height: w.h / ratio + 4 }}
              onMouseEnter={() => setHover([li, wi])}
              onMouseLeave={() => setHover((h) => (h && h[0] === li && h[1] === wi ? null : h))}
            />
          ) : null,
        ),
      )}

      {hovered && hoverWord && (
        <div className={styles.tip} style={{ left: hovered.x / ratio, top: (hovered.y + hovered.h) / ratio + 8 }}>
          <b>{hoverWord}</b>
          {gloss?.pos && <i>{gloss.pos}</i>}
          {gloss?.gloss && <span>{gloss.gloss}</span>}
        </div>
      )}

      <p className={styles.hint} role="status">
        {message ?? (busy ? tr("正在识别…") : lines.length > 0 ? tr("点词查释义 · 再拖一个框换一块 · Esc 退出") : tr("拖动框选文字，或直接点一个词 · Esc 退出"))}
      </p>
    </div>
  );
}
