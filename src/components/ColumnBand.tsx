// 窗口顶端的一条（标题栏、沉浸模式的悬停区）按三栏切成三段：左右两段和侧栏同宽、同底色、同分隔线，
// 看上去侧栏一直通到窗口顶端，标题栏不再横着切断它们。左右段标 data-ui="side"，主题给侧栏的样式（如玻璃）一起生效。

import type { ReactNode } from "react";
import styles from "./ColumnBand.module.css";

interface Props {
  /** 左侧导航宽度；不显示左栏时传 0 */
  navWidth: number;
  /** 右侧栏宽度（含主区滚动条宽度）；不显示右栏时传 0 */
  contextWidth: number;
  left?: ReactNode;
  mid?: ReactNode;
  right?: ReactNode;
  className?: string;
  /** 整条都能拖动窗口（双击最大化） */
  drag?: boolean;
  /** 中段不挡下面的内容：只有中段里的按钮接收点击（标题栏浮在内容上时） */
  passMid?: boolean;
}

export function ColumnBand({ navWidth, contextWidth, left, mid, right, className, drag = true, passMid = false }: Props) {
  const d = drag ? { "data-tauri-drag-region": true } : {};
  return (
    <div className={`${styles.band} ${passMid ? styles.passBand : ""} ${className ?? ""}`} {...(passMid ? {} : d)}>
      {navWidth > 0 && (
        <div className={`${styles.seg} ${styles.left}`} data-ui="side" style={{ width: navWidth }} {...d}>
          {left}
        </div>
      )}
      <div className={`${styles.mid} ${passMid ? styles.pass : ""}`} {...(passMid ? {} : d)}>
        {mid}
      </div>
      {contextWidth > 0 && (
        <div className={`${styles.seg} ${styles.right}`} data-ui="side" style={{ width: contextWidth }} {...d}>
          {right}
        </div>
      )}
    </div>
  );
}
