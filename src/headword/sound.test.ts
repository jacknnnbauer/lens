// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { onSounded, playSound, sounded } from "../dict-render/sound";
import { firstSound } from "./firstSound";

const card = (status: string, ...bodies: Array<{ html?: string; frame?: string }>) => ({ status, entries: bodies.map((b) => ({ html: "", ...b })) });
const horn = (url: string) => `<p>x</p><a href="#" data-sound="${url}">♪</a>`;

describe("点词头放哪个读音", () => {
  it("第一本带读音的词典，没命中的跳过", () => {
    expect(firstSound([card("miss", { html: horn("lens://a") }), card("hit", { html: "<b>none</b>" }), card("hit", { html: horn("lens://b") }), card("hit", { html: horn("lens://c") })])).toBe("lens://b");
  });
  it("带脚本的词典看 iframe 里的正文", () => {
    expect(firstSound([card("hit", { html: "<i>摘要</i>", frame: `<script>var a = 1</script>${horn("lens://f")}` })])).toBe("lens://f");
  });
  it("都没有就是 null", () => expect(firstSound([card("hit", { html: "<b>x</b>" })])).toBeNull());
});

describe("开始出声时告诉词头", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("报录音长度；退订后不再收", async () => {
    const got: number[] = [];
    class FakeAudio extends EventTarget {
      duration = 0.8;
      constructor(readonly src: string) {
        super();
      }
      play() {
        this.dispatchEvent(new Event("playing"));
        return Promise.resolve();
      }
    }
    vi.stubGlobal("Audio", FakeAudio);
    const off = onSounded((s) => got.push(s));
    await expect(playSound("lens://x")).resolves.toBe(true);
    sounded(1.5);
    off();
    sounded(9);
    expect(got).toEqual([0.8, 1.5]);
  });
  it("放不出来返回 false", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("Audio", class extends EventTarget {
      play() {
        return Promise.reject(new Error("no"));
      }
    });
    await expect(playSound("lens://x")).resolves.toBe(false);
  });
});
