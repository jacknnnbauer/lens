//! 打开时找不到数据文件夹：先问用户怎么办。这时还没有窗口，用系统自己的对话框。

use std::path::{Path, PathBuf};

pub enum Answer {
    Retry,
    /// 它现在在这里
    Elsewhere(PathBuf),
    /// 用默认位置的数据；`always`：以后也不再找原来那个
    Default { always: bool },
    Quit,
}

#[cfg(not(windows))]
pub fn ask(_dir: &Path) -> Answer {
    Answer::Default { always: false }
}

#[cfg(windows)]
pub fn ask(dir: &Path) -> Answer {
    match choose(dir) {
        Some((RETRY, _)) => Answer::Retry,
        Some((PICK, _)) => pick().map_or(Answer::Retry, Answer::Elsewhere),
        Some((DEFAULT, always)) => Answer::Default { always },
        Some(_) => Answer::Quit,
        None => plain(dir),
    }
}

const RETRY: i32 = 101;
const PICK: i32 = 102;
const DEFAULT: i32 = 103;

/// 这时设置还没读到：用记下来的界面语言，没记过就跟系统走
pub fn speak(known: Option<&'static str>) {
    crate::i18n::set_language(known.unwrap_or_else(system_language));
}

#[cfg(windows)]
fn system_language() -> &'static str {
    // SAFETY: 没有参数，只读系统设置
    let lang = unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() };
    const CHINESE: u16 = 0x04;
    if lang & 0x3ff == CHINESE { "zh" } else { "en" }
}

#[cfg(not(windows))]
fn system_language() -> &'static str {
    "zh"
}

/// 四个选项的对话框：按下的按钮、有没有勾「以后都用」。
/// TaskDialog 只在 6.0 版的公共控件里有，直接链接会让没有清单的程序（测试）打不开，所以现取；取不到时返回 None。
#[cfg(windows)]
fn choose(dir: &Path) -> Option<(i32, bool)> {
    use windows::core::{s, w, BOOL, HRESULT, HSTRING, PCWSTR};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::Win32::UI::Controls::{TASKDIALOGCONFIG, TASKDIALOG_BUTTON, TDCBF_CLOSE_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION, TDF_USE_COMMAND_LINKS};
    type Show = unsafe extern "system" fn(*const TASKDIALOGCONFIG, *mut i32, *mut i32, *mut BOOL) -> HRESULT;

    let title = HSTRING::from(crate::tf!("找不到数据文件夹 {}", "Can't find the data folder {}", dir.display()));
    let why = HSTRING::from(crate::i18n::t("可能是硬盘没有接上，或者盘符变了。", "The drive may be unplugged, or its letter may have changed."));
    let retry = HSTRING::from(crate::i18n::t("再试一次", "Try again"));
    let pick = HSTRING::from(crate::i18n::t("选择它现在的位置…", "Choose where it is now…"));
    let default = HSTRING::from(crate::i18n::t(
        "先用默认位置的数据\n原来那份不受影响，接上硬盘后下次打开还用它",
        "Use the data in the default location for now\nThe other data is left alone and will be used again once its drive is back",
    ));
    let always = HSTRING::from(crate::i18n::t("以后都用默认位置，不再找这个文件夹", "Always use the default location from now on"));
    let button = |id: i32, text: &HSTRING| TASKDIALOG_BUTTON { nButtonID: id, pszButtonText: PCWSTR(text.as_ptr()) };
    let buttons = [button(RETRY, &retry), button(PICK, &pick), button(DEFAULT, &default)];
    let config = TASKDIALOGCONFIG {
        cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
        dwFlags: TDF_USE_COMMAND_LINKS | TDF_ALLOW_DIALOG_CANCELLATION,
        dwCommonButtons: TDCBF_CLOSE_BUTTON,
        pszWindowTitle: w!("Lens"),
        pszMainInstruction: PCWSTR(title.as_ptr()),
        pszContent: PCWSTR(why.as_ptr()),
        cButtons: buttons.len() as u32,
        pButtons: buttons.as_ptr(),
        nDefaultButton: RETRY,
        pszVerificationText: PCWSTR(always.as_ptr()),
        ..Default::default()
    };
    let (mut pressed, mut checked) = (0i32, BOOL(0));
    // SAFETY: 函数签名照系统文档；config 里的字符串和按钮在调用期间都活着
    unsafe {
        let lib = LoadLibraryW(w!("comctl32.dll")).ok()?;
        let show: Show = std::mem::transmute(GetProcAddress(lib, s!("TaskDialogIndirect"))?);
        show(&config, &mut pressed, std::ptr::null_mut(), &mut checked).ok().ok()?;
    }
    Some((pressed, checked.as_bool()))
}

/// 退路：普通的消息框，只有重试和退出
#[cfg(windows)]
fn plain(dir: &Path) -> Answer {
    use windows::core::{w, HSTRING};
    use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDRETRY, MB_ICONWARNING, MB_RETRYCANCEL};
    let text = HSTRING::from(crate::tf!(
        "找不到数据文件夹 {}\n可能是硬盘没有接上，或者盘符变了。",
        "Can't find the data folder {}\nThe drive may be unplugged, or its letter may have changed.",
        dir.display()
    ));
    // SAFETY: 字符串在调用期间有效，没有父窗口
    if unsafe { MessageBoxW(None, &text, w!("Lens"), MB_RETRYCANCEL | MB_ICONWARNING) } == IDRETRY { Answer::Retry } else { Answer::Quit }
}

/// 系统的选文件夹对话框；取消时为 None
#[cfg(windows)]
fn pick() -> Option<PathBuf> {
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS, SIGDN_FILESYSPATH};
    // SAFETY: 标准的 COM 用法；主线程上已经初始化过时 CoInitializeEx 只是加一次计数
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        dialog.SetOptions(dialog.GetOptions().ok()? | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM).ok()?;
        dialog.Show(None).ok()?;
        let name = dialog.GetResult().ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = name.to_string().ok().map(PathBuf::from);
        CoTaskMemFree(Some(name.0 as *const _));
        path
    }
}
