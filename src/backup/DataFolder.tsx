// 设置 › 数据 › 数据文件夹：点路径换位置。

import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { tr } from "../i18n";
import { locationPlan, type LocationPlan } from "../ipc/location";
import type { AppPaths } from "../ipc/settings";
import { Row } from "../routes/settings/rows";
import row from "../routes/settings/SettingsPage.module.css";
import styles from "./Backup.module.css";
import { LocationDialog } from "./LocationDialog";

export function DataFolder({ paths }: { paths: AppPaths }) {
  const [error, setError] = useState<string | null>(null);
  // chosen 为空 = 默认位置
  const [next, setNext] = useState<{ chosen: string | null; plan: LocationPlan } | null>(null);

  const look = async (chosen: string | null) => {
    setError(null);
    try {
      setNext({ chosen, plan: await locationPlan(chosen) });
    } catch (e) {
      setError(String(e));
    }
  };

  const pick = async () => {
    const dir = await openDialog({ directory: true, title: tr("数据放在哪个文件夹"), defaultPath: paths.data });
    if (typeof dir === "string") await look(dir);
  };

  return (
    <>
      <Row
        label={tr("数据文件夹")}
        note={
          paths.movable ? (
            <>
              <button type="button" className={styles.link} title={tr("换一个位置，比如放到别的盘")} onClick={() => void pick()}>
                {paths.data}
              </button>
              {paths.moved && (
                <>
                  {" · "}
                  <button type="button" className={styles.link} onClick={() => void look(null)}>
                    {tr("放回默认位置")}
                  </button>
                </>
              )}
              {error && (
                <span role="alert" className={`${styles.error} ${styles.below}`}>
                  {error}
                </span>
              )}
            </>
          ) : (
            paths.data
          )
        }
      >
        <button type="button" className={row.ghost} onClick={() => void revealItemInDir(paths.settings)}>
          {tr("在资源管理器中显示")}
        </button>
      </Row>
      {next && <LocationDialog chosen={next.chosen} plan={next.plan} onClose={() => setNext(null)} />}
    </>
  );
}
