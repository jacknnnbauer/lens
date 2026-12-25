// 下载按钮直接指向最新版本的安装包 / 便携版：读 GitHub 的最新 Release。
// 读不到（离线、接口限流）时保持原链接：Releases 页面。
(() => {
  const els = document.querySelectorAll("[data-dl], [data-ver]");
  if (!els.length) return;
  const apply = (r) => {
    const ver = String(r.tag_name || "").replace(/^v/, "");
    const find = (re) => (r.assets || []).find((a) => re.test(a.name));
    const pick = { setup: find(/-setup\.exe$/i), portable: find(/-portable\.zip$/i) };
    document.querySelectorAll("[data-dl]").forEach((a) => {
      const f = pick[a.dataset.dl];
      if (f) {
        a.href = f.browser_download_url;
        const name = a.closest(".opt")?.querySelector(".file");
        if (name) name.textContent = f.name;
      }
    });
    if (ver) document.querySelectorAll("[data-ver]").forEach((e) => (e.textContent = ver));
  };
  let cached = null;
  try { cached = JSON.parse(sessionStorage.getItem("lens-latest") || "null"); } catch {}
  if (cached) return apply(cached);
  fetch("https://api.github.com/repos/jacknnnbauer/lens/releases/latest", { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((r) => {
      const slim = { tag_name: r.tag_name, assets: (r.assets || []).map((a) => ({ name: a.name, browser_download_url: a.browser_download_url })) };
      try { sessionStorage.setItem("lens-latest", JSON.stringify(slim)); } catch {}
      apply(slim);
    })
    .catch(() => {});
})();

// 短片：封面上放一个大播放键，点了才下载视频
document.querySelectorAll(".film video").forEach((v) => {
  v.controls = false;
  const b = document.createElement("button");
  b.className = "play";
  b.type = "button";
  b.setAttribute("aria-label", "播放短片");
  b.innerHTML = "<i></i>";
  b.addEventListener("click", () => {
    b.remove();
    v.controls = true;
    v.play().catch(() => {});
    v.focus();
  });
  v.after(b);
});

// 截图点一下放大看原图，再点或按 Esc 关掉
(() => {
  if (!window.HTMLDialogElement) return;
  const imgs = document.querySelectorAll(".shot img, .themes img, .pages img, .pack-pages img, .desk .popup img");
  let box = null;
  const open = (img) => {
    if (!box) {
      box = document.createElement("dialog");
      box.className = "zoom";
      box.append(new Image());
      box.addEventListener("click", () => box.close());
      document.body.append(box);
    }
    const big = box.firstChild;
    const w = +img.getAttribute("width"), h = +img.getAttribute("height");
    // 整张放进窗口；手机上横图放进去太小，改成铺满高度、左右拖着看
    const fit = Math.min((innerWidth - 32) / w, (innerHeight - 32) / h, 1);
    const k = innerWidth < 700 && w > h ? Math.min((innerHeight * 0.7) / h, 1) : fit;
    big.style.width = Math.round(w * k) + "px";
    big.style.height = Math.round(h * k) + "px";
    big.alt = img.alt;
    big.src = img.getAttribute("src");
    box.showModal();
  };
  imgs.forEach((img) => {
    img.classList.add("zoomable");
    img.tabIndex = 0;
    img.setAttribute("role", "button");
    img.addEventListener("click", () => open(img));
    img.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(img); }
    });
  });
})();
