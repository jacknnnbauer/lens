import type { ContextRow } from "../../ipc/history";

/** 语境句，带引号，查的词高亮；原句开头或末尾自己有引号的不再加一层 */
export function Sentence({ ctx }: { ctx: ContextRow }) {
  return (
    <>
      {!/^\s*[“"「]/.test(ctx.sentence) && "“"}
      {ctx.sentence.slice(0, ctx.hlStart)}
      <mark>{ctx.sentence.slice(ctx.hlStart, ctx.hlEnd)}</mark>
      {ctx.sentence.slice(ctx.hlEnd)}
      {!/[”"」]\s*$/.test(ctx.sentence) && "”"}
    </>
  );
}
