//! 截图取词：按快捷键冻结光标所在屏幕，在截图上框一块（或直接点词），用 Windows 自带的离线 OCR
//! （Windows.Media.Ocr，不用另装模型）认出每个词和位置，前端把词框叠在截图上，悬停看释义、点词查词。
//!
//! 坐标一律是截图里的物理像素（左上角为这块屏幕的左上角），转屏幕坐标时加上 `Shot::left/top`。

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use serde::Serialize;

use crate::error::{Error, Result};

pub const OCR_WINDOW: &str = "ocr";
pub const EVENT_SHOT: &str = "ocr:shot";

/// 冻结下来的一块屏幕（BGRA，自上而下），以及截图时前台的程序（存语境句的来源）
pub struct Shot {
    pub left: i32,
    pub top: i32,
    pub width: u32,
    pub height: u32,
    pub bgra: Vec<u8>,
    pub app: Option<String>,
    pub title: Option<String>,
}

pub static SHOT: Mutex<Option<Shot>> = Mutex::new(None);
/// 截图取词快捷键的 id（0 = 没注册），全局快捷键回调里用来区分是哪个键
pub static SHORTCUT_ID: AtomicU32 = AtomicU32::new(0);

pub fn is_ocr_shortcut(id: u32) -> bool {
    id != 0 && SHORTCUT_ID.load(Ordering::Relaxed) == id
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrWord {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrLine {
    pub words: Vec<OcrWord>,
}

/// 从整张截图里裁出一块（越界部分夹回截图内）；返回 (像素, 宽, 高, 实际起点)
pub fn crop(bgra: &[u8], width: u32, height: u32, x: i32, y: i32, w: i32, h: i32) -> Option<(Vec<u8>, u32, u32, (u32, u32))> {
    let x0 = x.clamp(0, width as i32) as u32;
    let y0 = y.clamp(0, height as i32) as u32;
    let x1 = (x.saturating_add(w)).clamp(0, width as i32) as u32;
    let y1 = (y.saturating_add(h)).clamp(0, height as i32) as u32;
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    let (cw, ch) = (x1 - x0, y1 - y0);
    let mut out = Vec::with_capacity((cw * ch * 4) as usize);
    for row in y0..y1 {
        let start = ((row * width + x0) * 4) as usize;
        out.extend_from_slice(&bgra[start..start + (cw * 4) as usize]);
    }
    Some((out, cw, ch, (x0, y0)))
}

/// 放大两倍（双线性）：屏幕上的字通常只有十来像素高，OCR 放大后认得准得多
pub fn upscale2(bgra: &[u8], w: u32, h: u32) -> Vec<u8> {
    let (nw, nh) = (w * 2, h * 2);
    let mut out = vec![0u8; (nw * nh * 4) as usize];
    let px = |x: u32, y: u32, c: usize| f32::from(bgra[((y.min(h - 1) * w + x.min(w - 1)) * 4) as usize + c]);
    for y in 0..nh {
        // 新像素中心对回原图的位置
        let sy = ((y as f32 + 0.5) / 2.0 - 0.5).max(0.0);
        let (y0, fy) = (sy.floor() as u32, sy.fract());
        for x in 0..nw {
            let sx = ((x as f32 + 0.5) / 2.0 - 0.5).max(0.0);
            let (x0, fx) = (sx.floor() as u32, sx.fract());
            let o = ((y * nw + x) * 4) as usize;
            for c in 0..4 {
                let top = px(x0, y0, c) * (1.0 - fx) + px(x0 + 1, y0, c) * fx;
                let bottom = px(x0, y0 + 1, c) * (1.0 - fx) + px(x0 + 1, y0 + 1, c) * fx;
                out[o + c] = (top * (1.0 - fy) + bottom * fy).round() as u8;
            }
        }
    }
    out
}

/// 32 位 BMP（自上而下）：给前端当截图背景，不用编码 PNG
pub fn bmp(bgra: &[u8], w: u32, h: u32) -> Vec<u8> {
    let size = 54 + bgra.len() as u32;
    let mut out = Vec::with_capacity(size as usize);
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&size.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&54u32.to_le_bytes());
    out.extend_from_slice(&40u32.to_le_bytes());
    out.extend_from_slice(&(w as i32).to_le_bytes());
    out.extend_from_slice(&(-(h as i32)).to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
    out.extend_from_slice(&(bgra.len() as u32).to_le_bytes());
    out.extend_from_slice(&[0u8; 16]);
    out.extend_from_slice(bgra);
    out
}

#[cfg(windows)]
pub use imp::{grab_at_cursor, recognize};

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::HSTRING;
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;
    use windows::Win32::Foundation::POINT;
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC, GetDIBits, GetMonitorInfoW, MonitorFromPoint,
        ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;

    /// 截下光标所在的那块屏幕
    pub fn grab_at_cursor() -> Result<Shot> {
        // SAFETY: 标准 GDI 截屏流程，所有句柄在本函数内创建并释放
        unsafe {
            let mut pt = POINT::default();
            GetCursorPos(&mut pt).map_err(|e| Error::Other(e.to_string()))?;
            let mon = MonitorFromPoint(pt, MONITOR_DEFAULTTONEAREST);
            let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
            if !GetMonitorInfoW(mon, &mut mi).as_bool() {
                return Err(Error::Other("GetMonitorInfo".into()));
            }
            let r = mi.rcMonitor;
            let (w, h) = (r.right - r.left, r.bottom - r.top);
            let screen = GetDC(None);
            let mem = CreateCompatibleDC(Some(screen));
            let bitmap = CreateCompatibleBitmap(screen, w, h);
            let old = SelectObject(mem, bitmap.into());
            let copied = BitBlt(mem, 0, 0, w, h, Some(screen), r.left, r.top, SRCCOPY | CAPTUREBLT);
            let mut info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w,
                    biHeight: -h,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bgra = vec![0u8; (w * h * 4) as usize];
            let lines = GetDIBits(mem, bitmap, 0, h as u32, Some(bgra.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
            SelectObject(mem, old);
            let _ = DeleteObject(bitmap.into());
            let _ = DeleteDC(mem);
            ReleaseDC(None, screen);
            copied.map_err(|e| Error::Other(format!("截屏失败：{e}")))?;
            if lines == 0 {
                return Err(Error::Other("截屏失败".into()));
            }
            // GDI 不填 alpha，统一设成不透明
            for px in bgra.chunks_exact_mut(4) {
                px[3] = 255;
            }
            Ok(Shot { left: r.left, top: r.top, width: w as u32, height: h as u32, bgra, app: None, title: None })
        }
    }

    fn engine() -> Result<OcrEngine> {
        let ocr_err = |e: windows::core::Error| Error::Other(format!("OCR：{e}"));
        // 先用英文识别（英文分词最准），系统没装英文 OCR 再按系统语言
        let en = Language::CreateLanguage(&HSTRING::from("en-US")).map_err(ocr_err)?;
        if OcrEngine::IsLanguageSupported(&en).unwrap_or(false) {
            if let Ok(e) = OcrEngine::TryCreateFromLanguage(&en) {
                return Ok(e);
            }
        }
        OcrEngine::TryCreateFromUserProfileLanguages().map_err(|_| {
            Error::Other(crate::i18n::t(
                "系统没有可用的文字识别语言：在 Windows 设置 › 时间和语言 › 语言 里添加英语（含「光学字符识别」）",
                "No OCR language is installed: add English (with Optical character recognition) in Windows Settings › Time & language › Language",
            ).into())
        })
    }

    /// 识别一块截图。`scale`：传进来的图放大过几倍，结果坐标会除回去
    pub fn recognize(bgra: &[u8], w: u32, h: u32, scale: f64) -> Result<Vec<OcrLine>> {
        let ocr_err = |e: windows::core::Error| Error::Other(format!("OCR：{e}"));
        let engine = engine()?;
        let writer = DataWriter::new().map_err(ocr_err)?;
        writer.WriteBytes(bgra).map_err(ocr_err)?;
        let buffer = writer.DetachBuffer().map_err(ocr_err)?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(&buffer, BitmapPixelFormat::Bgra8, w as i32, h as i32).map_err(ocr_err)?;
        let result = engine.RecognizeAsync(&bitmap).map_err(ocr_err)?.join().map_err(ocr_err)?;
        let mut out = Vec::new();
        for line in result.Lines().map_err(ocr_err)? {
            let mut words = Vec::new();
            for word in line.Words().map_err(ocr_err)? {
                let r = word.BoundingRect().map_err(ocr_err)?;
                let text = word.Text().map_err(ocr_err)?.to_string();
                words.push(OcrWord {
                    text,
                    x: f64::from(r.X) / scale,
                    y: f64::from(r.Y) / scale,
                    w: f64::from(r.Width) / scale,
                    h: f64::from(r.Height) / scale,
                });
            }
            if !words.is_empty() {
                out.push(OcrLine { words });
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 4×3 的图，每个像素的 B 通道是它的序号
    fn img() -> Vec<u8> {
        (0..12u8).flat_map(|i| [i, 0, 0, 255]).collect()
    }

    #[test]
    fn crop_clamps_to_the_shot() {
        let (px, w, h, at) = crop(&img(), 4, 3, 2, 1, 5, 5).unwrap();
        assert_eq!((w, h, at), (2, 2, (2, 1)));
        let blues: Vec<u8> = px.chunks(4).map(|p| p[0]).collect();
        assert_eq!(blues, vec![6, 7, 10, 11]);
        assert!(crop(&img(), 4, 3, 10, 10, 5, 5).is_none());
    }

    #[test]
    fn upscale_doubles_and_keeps_flat_colours() {
        let flat = vec![[9u8, 20, 30, 255]; 6].concat();
        let up = upscale2(&flat, 3, 2);
        assert_eq!(up.len(), 6 * 4 * 4);
        assert!(up.chunks(4).all(|p| p == [9, 20, 30, 255]));
    }

    #[test]
    fn bmp_header_is_top_down_32_bit() {
        let b = bmp(&img(), 4, 3);
        assert_eq!(&b[..2], b"BM");
        assert_eq!(b.len(), 54 + 48);
        assert_eq!(i32::from_le_bytes(b[22..26].try_into().unwrap()), -3);
        assert_eq!(u16::from_le_bytes(b[28..30].try_into().unwrap()), 32);
    }
}
