import { useSyncExternalStore } from "react";

/** 媒体查询现在成不成立；窗口大小变了会跟着变 */
export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(query);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => matchMedia(query).matches,
  );
}
