// 词典都没查到时的翻译：短句、词组、生僻词不像整句，先查词典，没有再交给 AI。
// 没配 AI 服务时不出现——打错一个词不该弹出「去填 Key」。

import { useAiReady } from "../ai/useAiReady";
import { translatableMiss } from "../translate/detect";
import { TranslateCard } from "./TranslateCard";

interface Props {
  text: string;
  /** 不跟设置走：false = 总是折叠着，点开才翻 */
  auto?: boolean;
  inPopup?: boolean;
}

export function MissTranslation({ text, auto, inPopup }: Props) {
  const ready = useAiReady(true);
  if (!ready || !translatableMiss(text)) return null;
  return <TranslateCard sentence={text} auto={auto} inPopup={inPopup} />;
}
