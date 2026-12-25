// 设置分成六个大类，右边从第一类到最后一类连成一页；左边标出滚到了哪一类、哪一节。

export const GROUPS = [
  {
    name: "词典",
    icon: "book",
    sections: [
      { id: "library", name: "词典库" },
      { id: "online", name: "在线词典" },
      { id: "profiles", name: "场景配置组" },
      { id: "search", name: "网页搜索" },
    ],
  },
  {
    name: "外观",
    icon: "look",
    sections: [
      { id: "look", name: "主题与字体" },
      { id: "layout", name: "布局" },
      { id: "immersive", name: "沉浸模式" },
    ],
  },
  {
    name: "查词与取词",
    icon: "find",
    sections: [
      { id: "capture", name: "取词" },
      { id: "shortcuts", name: "快捷键" },
    ],
  },
  {
    name: "阅读",
    icon: "read",
    sections: [
      { id: "reading", name: "阅读版面" },
      { id: "study", name: "全书预习包" },
    ],
  },
  { name: "AI", icon: "ai", sections: [{ id: "ai", name: "AI 服务" }] },
  {
    name: "数据与其他",
    icon: "box",
    sections: [
      { id: "copy", name: "复制" },
      { id: "export", name: "导出" },
      { id: "data", name: "数据" },
      { id: "general", name: "常规" },
      { id: "about", name: "关于" },
    ],
  },
] as const;

export type SectionId = (typeof GROUPS)[number]["sections"][number]["id"];
export const SECTION_IDS: SectionId[] = GROUPS.flatMap((g) => g.sections.map((s) => s.id));

/** 这一节在第几类；不认识的算第一类 */
export function groupOf(section: string): number {
  return Math.max(0, GROUPS.findIndex((g) => g.sections.some((s) => s.id === section)));
}
