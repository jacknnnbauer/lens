// 主窗口右下角的更新条：有新版本 → 更新并重启 → 下载进度 → 正在安装；失败可重试或去网页下载。

import { openUrl } from "@tauri-apps/plugin-opener";
import { tr } from "../i18n";
import { useUpdater } from "../stores/updater";
import styles from "./UpdateBanner.module.css";

export function UpdateBanner() {
  const phase = useUpdater((s) => s.phase);
  const dismissed = useUpdater((s) => s.dismissed);
  const { install, dismiss } = useUpdater.getState();
  if (phase.kind === "idle") return null;
  if (dismissed && (phase.kind === "available" || phase.kind === "error")) return null;

  const close = (
    <button type="button" className={styles.close} onClick={dismiss} aria-label={tr("关闭")}>
      ×
    </button>
  );
  const page = (url: string | null) =>
    url && (
      <button type="button" className={styles.ghost} onClick={() => void openUrl(url)}>
        {tr("去网页下载 ↗")}
      </button>
    );

  return (
    <div className={styles.box} role="status" aria-live="polite">
      {phase.kind === "available" && (
        <>
          <div className={styles.text}>
            <b>{tr("Lens {v} 可以更新了", { v: phase.info.latest ?? "" })}</b>
            <span>{tr("下载完自动安装，几秒后重新打开")}</span>
          </div>
          <div className={styles.acts}>
            <button type="button" className={styles.primary} onClick={() => void install(phase.info)}>
              {tr("更新并重启")}
            </button>
            {close}
          </div>
        </>
      )}
      {phase.kind === "downloading" && (
        <>
          <div className={styles.text}>
            <b>
              {tr("正在下载 {v}…", { v: phase.version })}
              {phase.percent !== null && <span className={styles.pct}> {phase.percent}%</span>}
            </b>
          </div>
          <div className={styles.bar} data-indeterminate={phase.percent === null || undefined}>
            <span style={{ width: `${phase.percent ?? 30}%` }} />
          </div>
        </>
      )}
      {phase.kind === "installing" && (
        <div className={styles.text}>
          <b>{tr("正在安装 {v}…", { v: phase.version })}</b>
          <span>{tr("Lens 会先关闭，装好后自动重新打开")}</span>
        </div>
      )}
      {phase.kind === "error" && (
        <>
          <div className={styles.text}>
            <b>{tr("更新没有成功")}</b>
            <span className={styles.err} title={phase.message}>
              {phase.message}
            </span>
          </div>
          <div className={styles.acts}>
            <button type="button" className={styles.primary} onClick={() => void install(phase.info)}>
              {tr("重试")}
            </button>
            {page(phase.info.url)}
            {close}
          </div>
        </>
      )}
    </div>
  );
}
