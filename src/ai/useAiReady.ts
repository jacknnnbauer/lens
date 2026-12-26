// AI 服务是否可用（填了 Key，或选的是不要 Key 的本机服务）。设置里 AI 一节变了就重查。
// null = 还没查完。translate：问的是整句翻译用的那家。

import { useEffect, useState } from "react";
import { aiKeyStatus } from "../ipc/ai";
import { useSettings } from "../stores/settings";

export function useAiReady(translate = false): boolean | null {
  const ai = useSettings((s) => s.settings?.ai);
  const [ready, setReady] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    // 设置是延迟保存的：等改动写进后端再问，不然读到的是旧设置
    void useSettings
      .getState()
      .saved()
      .then(() => aiKeyStatus(translate))
      .then(
        (k) => alive && setReady(k),
        () => alive && setReady(false),
      );
    return () => {
      alive = false;
    };
  }, [ai, translate]);
  return ready;
}
