// 线条图标（stroke = currentColor）。全部 aria-hidden，由外层按钮提供 aria-label。

import type { SVGProps } from "react";

const base = (size: number): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
});

export const SearchIcon = ({ size = 18 }) => (
  <svg {...base(size)}>
    <circle cx="11" cy="11" r="7" />
    <path d="M16 16l4 4" />
  </svg>
);

export const BackIcon = ({ size = 16 }) => (
  <svg {...base(size)}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </svg>
);

export const LibraryIcon = ({ size = 18 }) => (
  <svg {...base(size)}>
    {/* 上下两块：词库是上下翻动的 */}
    <path d="M4 10V5.5A1.5 1.5 0 015.5 4h13A1.5 1.5 0 0120 5.5V10z" />
    <path d="M4 14h16v4.5a1.5 1.5 0 01-1.5 1.5h-13A1.5 1.5 0 014 18.5z" />
  </svg>
);

export const GearIcon = ({ size = 18 }) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M10.1 5.1L10.1 2.6L13.9 2.6L13.9 5.1L15.5 5.7L17.3 4.0L20.0 6.7L18.3 8.5L18.9 10.1L21.4 10.1L21.4 13.9L18.9 13.9L18.3 15.5L20.0 17.3L17.3 20.0L15.5 18.3L13.9 18.9L13.9 21.4L10.1 21.4L10.1 18.9L8.5 18.3L6.7 20.0L4.0 17.3L5.7 15.5L5.1 13.9L2.6 13.9L2.6 10.1L5.1 10.1L5.7 8.5L4.0 6.7L6.7 4.0L8.5 5.7Z" />
  </svg>
);

export const ChevronIcon = ({ size = 14, open = false }) => (
  <svg {...base(size)} style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform 120ms" }}>
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export const PlusIcon = ({ size = 16 }) => (
  <svg {...base(size)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const CloseIcon = ({ size = 16 }) => (
  <svg {...base(size)}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const ClockIcon = ({ size = 18 }) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="8" />
    <path d="M12 8v4l3 2" />
  </svg>
);

export const StarIcon = ({ size = 18, filled = false }) => (
  <svg {...base(size)} fill={filled ? "currentColor" : "none"}>
    <path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9z" />
  </svg>
);

export const BookmarkIcon = ({ size = 18 }) => (
  <svg {...base(size)}>
    <path d="M6 4h12v16l-6-4-6 4z" />
  </svg>
);

export const DownloadIcon = ({ size = 18 }) => (
  <svg {...base(size)}>
    <path d="M12 4v11" />
    <path d="M7 10l5 5 5-5" />
    <path d="M5 19h14" />
  </svg>
);

/** 侧栏开关 */
export const SidebarIcon = ({ size = 16 }) => (
  <svg {...base(size)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M9.5 4.5v15" />
  </svg>
);

/** 右侧栏开关（与 SidebarIcon 左右对称） */
export const ContextPanelIcon = ({ size = 16 }) => (
  <svg {...base(size)}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
    <path d="M14.5 4.5v15" />
  </svg>
);

/** 沉浸模式：四角向外 */
/** 卡片墙：高矮不一、上沿对齐的几列卡片 */
export const WallIcon = ({ size = 18 }) => (
  <svg {...base(size)}>
    <rect x="3.5" y="4" width="7" height="9" rx="1.5" />
    <rect x="13.5" y="4" width="7" height="5.5" rx="1.5" />
    <rect x="3.5" y="15.5" width="7" height="4.5" rx="1.5" />
    <rect x="13.5" y="12" width="7" height="8" rx="1.5" />
  </svg>
);

export const ImmersiveIcon = ({ size = 18 }) => (
  <svg {...base(size)}>
    <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
  </svg>
);

/** 窗口按钮：线宽 1，与系统标题栏一致 */
const thin = (size: number): SVGProps<SVGSVGElement> => ({ ...base(size), viewBox: "0 0 10 10", strokeWidth: 1, strokeLinecap: "butt", strokeLinejoin: "miter" });

export const MinimizeIcon = () => (
  <svg {...thin(10)}>
    <path d="M0 5.5h10" />
  </svg>
);

export const MaximizeIcon = ({ restore = false }) =>
  restore ? (
    <svg {...thin(10)}>
      <rect x="0.5" y="2.5" width="7" height="7" />
      <path d="M2.5 2.5V0.5h7v7h-2" />
    </svg>
  ) : (
    <svg {...thin(10)}>
      <rect x="0.5" y="0.5" width="9" height="9" />
    </svg>
  );

export const WindowCloseIcon = () => (
  <svg {...thin(10)}>
    <path d="M0 0l10 10M10 0L0 10" />
  </svg>
);

/** 拖动把手：两列三行的点 */
export const GripIcon = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <circle cx="5.5" cy="3.5" r="1.4" />
    <circle cx="10.5" cy="3.5" r="1.4" />
    <circle cx="5.5" cy="8" r="1.4" />
    <circle cx="10.5" cy="8" r="1.4" />
    <circle cx="5.5" cy="12.5" r="1.4" />
    <circle cx="10.5" cy="12.5" r="1.4" />
  </svg>
);

const GROUP_ICONS = {
  book: "M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5zM4 20.5A2.5 2.5 0 006.5 21H20v-3",
  look: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 3v18M12 8h7.5M12 12h9M12 16h7.5",
  find: "M11 4a7 7 0 100 14 7 7 0 000-14zM16.2 16.2L21 21",
  read: "M12 6C10 4.5 7 4 3 4v14c4 0 7 .5 9 2 2-1.5 5-2 9-2V4c-4 0-7 .5-9 2zM12 6v14",
  ai: "M12 3l1.9 5.6 5.6 1.9-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9zM19 16v5M16.5 18.5h5",
  box: "M4 8h16v12H4zM3 4h18v4H3zM10 12h4",
};

/** 设置左侧六个大类的图标 */
export const GroupIcon = ({ name, size = 18 }: { name: keyof typeof GROUP_ICONS; size?: number }) => (
  <svg {...base(size)} strokeWidth={1.6}>
    <path d={GROUP_ICONS[name]} />
  </svg>
);
