// 设置 › 场景配置组：组的列表——新建、双击改名、拖动排序（左侧栏和 Ctrl+1…9 跟着这个顺序）、删除。
// 每组用哪些词典在下面的表格里勾。

import { useState } from "react";
import { GripIcon } from "../../components/icons";
import { useDragReorder } from "../../components/useDragReorder";
import { tr } from "../../i18n";
import { useDicts } from "../../stores/dicts";
import { useSettings } from "../../stores/settings";
import styles from "./ProfileList.module.css";

export function ProfileList() {
  const profiles = useDicts((s) => s.profiles);
  const { createProfile, renameProfile, setProfileOrder, deleteProfile } = useDicts.getState();
  const active = useSettings((s) => s.settings?.activeProfile);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const drag = useDragReorder(
    profiles.map((p) => p.id),
    (ids) => void setProfileOrder(ids),
  );

  const add = async () => {
    // 先用一个不重名的默认名建好，再直接进入改名
    const names = new Set(profiles.map((p) => tr(p.name)));
    let n = profiles.length + 1;
    while (names.has(tr("配置组 {n}", { n }))) n++;
    const id = await createProfile(tr("配置组 {n}", { n }));
    if (id) setRenaming(id);
  };

  const move = (id: string, dir: -1 | 1) => {
    const ids = profiles.map((p) => p.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void setProfileOrder(ids).then(() =>
      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-profile-grip="${CSS.escape(id)}"]`)?.focus()),
    );
  };

  return (
    <div className={styles.wrap}>
      <ul className={styles.list}>
        {profiles.map((p, index) => (
          <li key={p.id} ref={drag.rowRef(p.id)} className={styles.item} {...drag.rowState(p.id, index)}>
            <button
              type="button"
              className={styles.grip}
              data-profile-grip={p.id}
              aria-label={tr("拖动调整顺序（Alt+↑ / Alt+↓）") + ` · ${tr(p.name)}`}
              title={tr("拖动调整顺序（Alt+↑ / Alt+↓）")}
              onKeyDown={(e) => {
                if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                move(p.id, e.key === "ArrowUp" ? -1 : 1);
              }}
              {...drag.handleProps(p.id)}
            >
              <GripIcon size={14} />
            </button>
            {renaming === p.id ? (
              <input
                className={styles.nameInput}
                defaultValue={tr(p.name)}
                maxLength={20}
                aria-label={tr("配置组的新名称")}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") e.currentTarget.blur();
                  else if (e.key === "Escape") {
                    e.preventDefault();
                    e.currentTarget.value = tr(p.name);
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => {
                  const v = e.currentTarget.value.trim();
                  setRenaming(null);
                  if (v && v !== tr(p.name)) void renameProfile(p.id, v);
                }}
              />
            ) : (
              <span className={styles.name} title={tr("双击改名")} onDoubleClick={() => setRenaming(p.id)}>
                {tr(p.name)}
                {p.id === active && <span className={styles.current}>{tr("当前")}</span>}
              </span>
            )}
            <span className={styles.meta}>
              {tr("{n} 典", { n: p.dictCount })}
              {index < 9 && ` · Ctrl+${index + 1}`}
            </span>
            {confirming === p.id ? (
              <span className={styles.acts}>
                <button type="button" className={styles.danger} onClick={() => void deleteProfile(p.id).then(() => setConfirming(null))}>
                  {tr("确认删除")}
                </button>
                <button type="button" className={styles.ghost} onClick={() => setConfirming(null)}>
                  {tr("取消")}
                </button>
              </span>
            ) : (
              profiles.length > 1 && (
                <button type="button" className={styles.ghost} onClick={() => setConfirming(p.id)} aria-label={tr("删除配置组 {name}", { name: tr(p.name) })}>
                  {tr("删除")}
                </button>
              )
            )}
          </li>
        ))}
      </ul>
      <button type="button" className={styles.add} onClick={() => void add()}>
        {tr("+ 新建配置组")}
      </button>
    </div>
  );
}
