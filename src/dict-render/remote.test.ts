// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { basicHtml } from "../copy/inlineHtml";
import { prepareEntry } from "./prepare";
import { allowRemote, blockedHosts } from "./remote";

const prep = (content: string) => prepareEntry({ type: "html", content }, "d1");

describe("remote content", () => {
  const entry = `<img src="https://a.example/1.jpg"><img src="//b.example/2.jpg"><video controls src="https://a.example/v.mp4" poster="https://a.example/p.jpg"></video><img src="i.png">`;

  it("never leaves a loadable remote address by default, and names the hosts", () => {
    const { html } = prep(entry);
    expect(html).not.toMatch(/\s(?:src|poster)="(?:https?:)?\/\/[ab]\.example/);
    expect(blockedHosts(html)).toEqual(["a.example", "b.example"]);
  });

  it("restores every address once allowed", () => {
    const d = document.createElement("div");
    d.innerHTML = allowRemote(prep(entry).html);
    expect(d.querySelectorAll("img")[0].getAttribute("src")).toBe("https://a.example/1.jpg");
    expect(d.querySelectorAll("img")[1].getAttribute("src")).toBe("https://b.example/2.jpg");
    expect(d.querySelector("video")?.getAttribute("src")).toBe("https://a.example/v.mp4");
    expect(d.querySelector("video")?.getAttribute("poster")).toBe("https://a.example/p.jpg");
    expect(blockedHosts(d.innerHTML)).toEqual([]);
  });

  it("only restores pictures, audio and video, never remote scripts", () => {
    const { frame = "" } = prep(`<script src="https://a.example/x.js"></script><img src="https://a.example/1.jpg">`);
    const out = allowRemote(frame);
    expect(out).toContain(`src="https://a.example/1.jpg"`);
    expect(out).not.toMatch(/<script[^>]*\ssrc=/);
    expect(blockedHosts(prep(`<script src="https://a.example/x.js"></script>`).frame ?? "")).toEqual([]);
  });

  it("plays links to audio files in the app; other links still go to the browser", () => {
    const d = document.createElement("div");
    d.innerHTML = prep(`<a class="p" href="https://a.example/x.wav"></a><a class="q" href="https://a.example/x.html">y</a>`).html;
    expect(d.querySelector(".p")?.getAttribute("data-sound")).toBe("https://a.example/x.wav");
    expect(d.querySelector(".p")?.hasAttribute("data-external")).toBe(false);
    expect(d.querySelector(".q")?.hasAttribute("data-external")).toBe(true);
  });

  it("keeps pictures when copying an entry that lives in the sandboxed frame", () => {
    const opts = { colors: true, includeExamples: true };
    const { html } = prep(`<script>x()</script><p><img class="c" src="i.png"><img src="https://a.example/1.jpg"></p>`);
    const blocked = document.createElement("div");
    blocked.innerHTML = basicHtml(html, opts);
    expect(blocked.querySelectorAll("img")).toHaveLength(1);
    expect(blocked.querySelector("img")?.hasAttribute("data-embed")).toBe(true);
    expect(basicHtml(allowRemote(html), opts)).toContain(`<img src="https://a.example/1.jpg">`);
  });
});
