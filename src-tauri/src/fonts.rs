//! 这台电脑上装了哪些字体（阅读页「字体」下拉用）。

#[cfg(windows)]
fn installed() -> Vec<String> {
    use std::collections::BTreeSet;
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::Graphics::Gdi::{EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, LOGFONTW, RASTER_FONTTYPE, SYMBOL_CHARSET, TEXTMETRICW};

    unsafe extern "system" fn each(font: *const LOGFONTW, _: *const TEXTMETRICW, kind: u32, out: LPARAM) -> i32 {
        // SAFETY: font 由系统给出、回调期间有效；out 是下面传进来的 BTreeSet，枚举是同步的
        let (font, out) = unsafe { (&*font, &mut *(out.0 as *mut BTreeSet<String>)) };
        let end = font.lfFaceName.iter().position(|&c| c == 0).unwrap_or(font.lfFaceName.len());
        let name = String::from_utf16_lossy(&font.lfFaceName[..end]);
        // @ 开头的是竖排用的；点阵字和符号字体不能拿来看书
        if !name.is_empty() && !name.starts_with('@') && kind & RASTER_FONTTYPE == 0 && font.lfCharSet != SYMBOL_CHARSET {
            out.insert(name);
        }
        1
    }

    let mut out: BTreeSet<String> = BTreeSet::new();
    let want = LOGFONTW { lfCharSet: DEFAULT_CHARSET, ..Default::default() };
    // SAFETY: 屏幕 DC 用完就还；回调只在这个调用期间用到 out
    unsafe {
        let dc = GetDC(None);
        EnumFontFamiliesExW(dc, &want, Some(each), LPARAM(&mut out as *mut _ as isize), 0);
        ReleaseDC(None, dc);
    }
    out.into_iter().collect()
}

#[cfg(not(windows))]
fn installed() -> Vec<String> {
    Vec::new()
}

#[tauri::command]
pub async fn fonts_installed() -> Vec<String> {
    installed()
}

#[cfg(all(test, windows))]
mod tests {
    #[test]
    fn lists_text_fonts_once_each() {
        let f = super::installed();
        assert!(f.iter().any(|n| n == "Arial"), "{f:?}");
        assert!(!f.iter().any(|n| n.starts_with('@') || n == "Wingdings"));
        assert!(f.windows(2).all(|w| w[0] < w[1]));
    }
}
