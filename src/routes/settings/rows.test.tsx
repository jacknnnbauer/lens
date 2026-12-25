// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Card, Fold, reveal, Section, Select, Toggle } from "./rows";
import { collectSettings } from "./settingsSearch";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
beforeEach(() => {
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const click = (el: Element | null | undefined) => act(() => el?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
const more = () => box.querySelector("[data-toggle]");

describe("设置的一行", () => {
  it("有说明的：点整行展开说明，不会误碰开关", () => {
    const onChange = vi.fn();
    act(() => root.render(<Toggle label="减少动画" hint="都直接到位" checked={false} onChange={onChange} />));
    click(box.querySelector("[data-name]"));
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
    expect(onChange).not.toHaveBeenCalled();
    click(box.querySelector("input"));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(more()?.getAttribute("aria-expanded")).toBe("true");
  });

  it("没有说明的：点名字就是拨开关", () => {
    const onChange = vi.fn();
    act(() => root.render(<Toggle label="显示状态栏" checked={false} onChange={onChange} />));
    expect(more()).toBeNull();
    click(box.querySelector("[data-name]"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("收起的内容和说明照样搜得到，跳过去时自己展开", () => {
    act(() =>
      root.render(
        <Section id="ai" title="AI 服务">
          <Card title="双语例句">
            <Select label="例句长度" hint="适中约 20 词" value="a" options={[["a", "适中"]]} onChange={() => undefined} />
            <Fold label="指定句型" value="不指定">
              <label>
                <span>主语从句</span>
                <input type="checkbox" />
              </label>
            </Fold>
          </Card>
        </Section>,
      ),
    );
    const found = collectSettings(box);
    expect(found.map((x) => [x.title, x.hint])).toEqual([
      ["AI 服务", ""],
      ["双语例句", ""],
      ["例句长度", "适中约 20 词"],
      ["指定句型", ""],
      ["主语从句", ""],
    ]);
    const inner = found[4].el;
    expect(inner?.closest("[inert]")).not.toBeNull();
    act(() => reveal(inner));
    expect(inner?.closest("[inert]")).toBeNull();
  });
});
