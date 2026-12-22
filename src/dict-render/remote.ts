// 词典里的联网图片、音频、视频：默认不加载（免得查了什么词被对方网站知道）。
// prepare 把被拦的地址存在 data-blocked-<属性名> 里；用户允许某部词典联网后，在渲染、复制前换回来。
// 只恢复图片、音频、视频，外网脚本和样式表始终不加载。

import { useSettings } from "../stores/settings";

const MEDIA = "img, audio, video, source, track, image";
const ATTRS = ["src", "poster", "href"] as const;
const MARK = "data-blocked-";

function parse(html: string): HTMLElement {
  return new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
}

/** 被拦的媒体来自哪些网站（按出现顺序，不重复）；没有就是空 */
export function blockedHosts(html: string): string[] {
  if (!html.includes(MARK)) return [];
  const hosts = new Set<string>();
  parse(html)
    .querySelectorAll(MEDIA)
    .forEach((el) => {
      for (const a of ATTRS) {
        const url = el.getAttribute(MARK + a);
        if (!url) continue;
        try {
          hosts.add(new URL(url).host);
        } catch {
          // 地址本身是坏的：允许了也加载不出来
        }
      }
    });
  return [...hosts];
}

/** 把被拦的图片、音频、视频地址换回来 */
export function allowRemote(html: string): string {
  if (!html.includes(MARK)) return html;
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  // 解析器会把开头的 <link>/<style>/<script> 挪进 <head>，挪回来保持原顺序
  doc.body.prepend(...Array.from(doc.head.childNodes));
  doc.body.querySelectorAll(MEDIA).forEach((el) => {
    for (const a of ATTRS) {
      const url = el.getAttribute(MARK + a);
      if (url === null) continue;
      el.removeAttribute(MARK + a);
      el.setAttribute(a, url);
      if (el.tagName === "IMG") el.setAttribute("referrerpolicy", "no-referrer");
    }
  });
  return doc.body.innerHTML;
}

export function isRemoteAllowed(dictId: string | undefined): boolean {
  return !!dictId && (useSettings.getState().settings?.appearance?.onlineDicts ?? []).includes(dictId);
}

export function useRemoteAllowed(dictId: string | undefined): boolean {
  return useSettings((s) => !!dictId && (s.settings?.appearance?.onlineDicts ?? []).includes(dictId));
}

export function setRemoteAllowed(dictId: string, on: boolean): void {
  const { settings, update } = useSettings.getState();
  const rest = (settings?.appearance?.onlineDicts ?? []).filter((d) => d !== dictId);
  update({ appearance: { onlineDicts: on ? [...rest, dictId] : rest } });
}
