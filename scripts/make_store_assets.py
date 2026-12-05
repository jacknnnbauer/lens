"""Generate the Microsoft Store (MSIX) tile and logo images from src-tauri/icons/icon.png.

    py -3 scripts/make_store_assets.py

Writes src-tauri/windows/store/Assets/. Re-run after changing the app icon.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src-tauri" / "icons" / "icon.png"
OUT = ROOT / "src-tauri" / "windows" / "store" / "Assets"


def square(icon: Image.Image, size: int, pad: float = 0.0) -> Image.Image:
    """Icon centred on a transparent square, with `pad` (fraction of the side) left empty around it."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    inner = max(1, round(size * (1 - 2 * pad)))
    canvas.alpha_composite(icon.resize((inner, inner), Image.LANCZOS), ((size - inner) // 2, (size - inner) // 2))
    return canvas


def wide(icon: Image.Image, w: int, h: int) -> Image.Image:
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    inner = round(h * 0.66)
    canvas.alpha_composite(icon.resize((inner, inner), Image.LANCZOS), ((w - inner) // 2, (h - inner) // 2))
    return canvas


def main() -> None:
    icon = Image.open(SRC).convert("RGBA")
    OUT.mkdir(parents=True, exist_ok=True)
    files: dict[str, Image.Image] = {}
    # 开始菜单、任务栏用的小图标：按比例和按像素尺寸各一套；unplated 是任务栏不加底板的版本
    for scale, px in [(100, 44), (125, 55), (150, 66), (200, 88), (400, 176)]:
        files[f"Square44x44Logo.scale-{scale}.png"] = square(icon, px, 0.04)
    for t in [16, 24, 32, 48, 256]:
        img = square(icon, t)
        files[f"Square44x44Logo.targetsize-{t}.png"] = img
        files[f"Square44x44Logo.targetsize-{t}_altform-unplated.png"] = img
        files[f"Square44x44Logo.targetsize-{t}_altform-lightunplated.png"] = img
    for scale in [100, 200, 400]:
        k = scale / 100
        files[f"Square150x150Logo.scale-{scale}.png"] = square(icon, round(150 * k), 0.18)
        files[f"Square71x71Logo.scale-{scale}.png"] = square(icon, round(71 * k), 0.14)
        files[f"Square310x310Logo.scale-{scale}.png"] = square(icon, round(310 * k), 0.2)
        files[f"Wide310x150Logo.scale-{scale}.png"] = wide(icon, round(310 * k), round(150 * k))
        files[f"StoreLogo.scale-{scale}.png"] = square(icon, round(50 * k))
    for name, img in files.items():
        img.save(OUT / name, optimize=True)
    print(f"{len(files)} files -> {OUT}")


if __name__ == "__main__":
    main()
