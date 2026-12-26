// 换数据文件夹前的确认，搬的时候显示进度。

import { useEffect, useRef, useState } from "react";
import { useModalFocus } from "../components/modalFocus";
import { tr } from "../i18n";
import { locationCancel, locationChange, onDataMove, type LocationPlan } from "../ipc/location";
import dialog from "../weekly/WeeklyDialog.module.css";
import { collectPrefs, megabytes } from "./backup";
import styles from "./Backup.module.css";
import { CountsTable } from "./CountsTable";

export function LocationDialog({ chosen, plan, onClose }: { chosen: string | null; plan: LocationPlan; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  // 先停在「取消」上，免得随手一按回车就换了
  useModalFocus(box, true, cancel);

  const back = () => {
    if (busy) void locationCancel();
    else onClose();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      back();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  useEffect(() => {
    const off = onDataMove(setProgress);
    return () => void off.then((f) => f());
  }, []);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await locationChange(chosen, collectPrefs());
      // 正常返回 = 取消了；换成了的话 Lens 已经在重新打开
      onClose();
    } catch (e) {
      setError(tr("没有换成，现在的数据没动：{error}", { error: String(e) }));
      setBusy(false);
    }
  };

  const percent = progress.total > 0 ? Math.floor((progress.done / progress.total) * 100) : 0;
  return (
    <div className={dialog.backdrop} onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div ref={box} className={`${dialog.dialog} ${styles.dialog}`} role="dialog" aria-modal="true" aria-labelledby="location-title">
        <h2 id="location-title" className={styles.title}>
          {plan.kind === "move" ? tr("把数据搬到这里？") : tr("这个文件夹里已有 Lens 数据")}
        </h2>
        <p className={styles.path}>{plan.dir}</p>
        {plan.kind === "move" ? (
          <>
            <p className={styles.note}>
              {plan.free === null ? tr("约 {size}。", { size: megabytes(plan.bytes) }) : tr("约 {size}，那个盘还剩 {free}。", { size: megabytes(plan.bytes), free: megabytes(plan.free) })}
              {tr("搬完 Lens 会重新打开，旧位置的数据随后删掉。词典文件不搬，还在原来的地方。")}
            </p>
            {plan.replaces && <p className={styles.note}>{tr("那里有一份从没用过的空数据，会被换掉。")}</p>}
          </>
        ) : (
          <>
            <CountsTable left={[tr("这个文件夹"), plan.there]} right={[tr("现在用的"), plan.now]} />
            <p className={styles.note}>{tr("换过去以后 Lens 会重新打开。现在用的数据留在原处，不会删，也不会合并。")}</p>
          </>
        )}
        {plan.synced && <p className={styles.caution}>{tr("这是网盘的同步文件夹：一边用一边同步，数据可能损坏。更稳妥的做法是数据放在普通文件夹，只把「每天自动备份」放到网盘里。")}</p>}
        {busy && plan.kind === "move" && (
          <div className={styles.progress} role="progressbar" aria-label={tr("正在搬数据")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
            <i style={{ transform: `scaleX(${percent / 100})` }} />
          </div>
        )}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <footer className={dialog.foot}>
          <span className={dialog.spacer} />
          <button ref={cancel} type="button" className={dialog.ghost} onClick={back}>
            {tr("取消")}
          </button>
          <button type="button" className={dialog.primary} disabled={busy} onClick={() => void go()}>
            {plan.kind === "use" ? tr("用这个文件夹") : busy ? tr("正在搬… {n}%", { n: percent }) : tr("搬过去")}
          </button>
        </footer>
      </div>
    </div>
  );
}
