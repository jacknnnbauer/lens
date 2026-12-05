//! 微软商店版：以 MSIX 包身份运行时
//! - 由商店负责更新，软件内更新要关掉；
//! - 数据放在包自己的 LocalState 文件夹。不能用 %APPDATA%\Lens：包里的程序改 %APPDATA% 下已有的文件是原地改的，
//!   商店版和安装版就会共用一个数据库，新版升级数据库后旧版打不开。要搬数据：两边都退出后，把安装版的数据文件夹内容复制过来。

use std::path::{Path, PathBuf};

/// 当前进程是不是以 MSIX 包身份运行（从微软商店安装的就是）。结果在进程内不会变，只查一次。
pub fn packaged() -> bool {
    static PACKAGED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *PACKAGED.get_or_init(detect)
}

/// 商店版的数据目录：%LOCALAPPDATA%\Packages\<包系列名>\LocalState\Lens。不是商店版时为 None。
pub fn data_root() -> Option<PathBuf> {
    if !packaged() {
        return None;
    }
    let local = std::env::var_os("LOCALAPPDATA")?;
    Some(local_state(Path::new(&local), &family_name()?))
}

fn local_state(local_appdata: &Path, family: &str) -> PathBuf {
    local_appdata.join("Packages").join(family).join("LocalState").join("Lens")
}

#[cfg(windows)]
fn family_name() -> Option<String> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFamilyName;
    let mut buf = [0u16; 256];
    let mut len = buf.len() as u32;
    let rc = unsafe { GetCurrentPackageFamilyName(&mut len, Some(PWSTR(buf.as_mut_ptr()))) };
    if rc != ERROR_SUCCESS || len == 0 {
        return None;
    }
    // len 含结尾的 0
    Some(String::from_utf16_lossy(&buf[..(len as usize).saturating_sub(1)]))
}

#[cfg(not(windows))]
fn family_name() -> Option<String> {
    None
}

#[cfg(windows)]
fn detect() -> bool {
    use windows::Win32::Foundation::APPMODEL_ERROR_NO_PACKAGE;
    use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
    let mut len = 0u32;
    // 没有包身份时返回 APPMODEL_ERROR_NO_PACKAGE；有包身份时因缓冲区为空返回「缓冲区太小」
    let rc = unsafe { GetCurrentPackageFullName(&mut len, None) };
    rc != APPMODEL_ERROR_NO_PACKAGE
}

#[cfg(not(windows))]
fn detect() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_plain_process_is_not_a_store_package() {
        // cargo test 不是以包身份运行的
        assert!(!packaged());
        assert_eq!(data_root(), None);
    }

    #[test]
    fn store_data_lives_in_the_package_local_state() {
        assert_eq!(
            local_state(Path::new(r"C:\Users\u\AppData\Local"), "Pub.Lens_abc123"),
            PathBuf::from(r"C:\Users\u\AppData\Local\Packages\Pub.Lens_abc123\LocalState\Lens")
        );
    }
}
