// 设置 › 数据 里的备份：存一份、每天自动存、从备份恢复。

import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useState } from "react";
import { tr } from "../i18n";
import { backupAutoNow, backupCreate, backupInfo, backupInspect, type BackupInfo } from "../ipc/backup";
import row from "../routes/settings/SettingsPage.module.css";
import { useSettings } from "../stores/settings";
import { toast } from "../stores/toast";
import { ASK_ABOUT_BOOKS, backupName, collectPrefs, megabytes, when } from "./backup";
import styles from "./Backup.module.css";
import { RestoreDialog, type Candidate } from "./RestoreDialog";

export function BackupSettings() {
  const auto = useSettings((s) => s.settings?.general.autoBackup ?? true);
  const updateNow = useSettings((s) => s.updateNow);
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [saving, setSaving] = useState(false);
  // 书很多时先问要不要带上
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidate, setCandidate] = useState<Candidate | null>(null);

  const refresh = useCallback(() => backupInfo().then(setInfo, () => undefined), []);
  useEffect(() => void refresh(), [refresh]);

  const save = async (books: boolean) => {
    setAsking(false);
    setError(null);
    const path = await saveDialog({ title: tr("存一份备份"), defaultPath: backupName(), filters: [{ name: tr("Lens 备份"), extensions: ["zip"] }] });
    if (!path) return;
    setSaving(true);
    try {
      await backupCreate(path, books, collectPrefs());
      toast(tr("备份已存好"), null, { label: tr("在资源管理器中显示"), run: () => void revealItemInDir(path) });
    } catch (e) {
      setError(tr("备份没有存成：{error}", { error: String(e) }));
    }
    setSaving(false);
    await refresh();
  };

  /** 开关、文件夹改了：马上试存一份，用不了当场就能看到 */
  const change = async (general: { autoBackup?: boolean; backupDir?: string }) => {
    await updateNow({ general });
    if (general.autoBackup !== false) await backupAutoNow().catch(() => undefined);
    await refresh();
  };

  const pickFolder = async () => {
    const dir = await openDialog({ directory: true, title: tr("自动备份放在哪个文件夹"), defaultPath: info?.dir });
    if (typeof dir === "string") await change({ backupDir: dir });
  };

  const pickBackup = async () => {
    setError(null);
    const path = await openDialog({ multiple: false, title: tr("选择备份文件"), defaultPath: info?.dir, filters: [{ name: tr("Lens 备份"), extensions: ["zip"] }] });
    if (typeof path !== "string") return;
    try {
      setCandidate({ path, ...(await backupInspect(path)) });
    } catch (e) {
      setError(String(e));
    }
  };

  const last = !info
    ? ""
    : info.lastAt === 0
      ? tr("还没有备份过")
      : tr(info.lastAuto ? "上次：{when}（自动）" : "上次：{when}", { when: when(info.lastAt) });

  return (
    <>
      <div className={row.row}>
        <span>
          {tr("备份")}
          <small>{asking ? tr("书和 PDF 一共 {size}，要一起存吗？", { size: megabytes(info?.booksBytes ?? 0) }) : last}</small>
        </span>
        {asking ? (
          <span className={styles.choices}>
            <button type="button" className={row.ghost} onClick={() => void save(false)}>
              {tr("不带书")}
            </button>
            <button type="button" className={row.ghost} onClick={() => void save(true)}>
              {tr("连书一起")}
            </button>
          </span>
        ) : (
          <button type="button" className={row.ghost} disabled={saving} onClick={() => ((info?.booksBytes ?? 0) > ASK_ABOUT_BOOKS ? setAsking(true) : void save(true))}>
            {saving ? tr("正在存…") : tr("存一份备份…")}
          </button>
        )}
      </div>
      <div className={row.row}>
        <span>
          {tr("每天自动备份")}
          <small>
            {tr("保留最近 7 天，不含书。存在")}{" "}
            <button type="button" className={styles.link} title={tr("换一个文件夹，比如 OneDrive 里的，电脑坏了也不怕")} onClick={() => void pickFolder()}>
              {info?.dir}
            </button>
          </small>
          {auto && info?.error && (
            <small role="alert" className={styles.error}>
              {tr("上次自动备份没有存到这个文件夹：{error}", { error: info.error })}
            </small>
          )}
        </span>
        <input type="checkbox" role="switch" className={row.switch} aria-label={tr("每天自动备份")} checked={auto} onChange={(e) => void change({ autoBackup: e.target.checked })} />
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      <p className={styles.restore}>
        <button type="button" className={styles.link} onClick={() => void pickBackup()}>
          {tr("从备份恢复…")}
        </button>
      </p>
      {candidate && <RestoreDialog candidate={candidate} onClose={() => setCandidate(null)} />}
    </>
  );
}
