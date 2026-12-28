mod ai;
#[cfg(test)]
mod ai_live_tests;
mod builtin_dict;
mod builtin_reverse;
mod anki_pkg;
mod app_state;
mod audio;
mod audio_pick;
mod backup;
mod batch;
mod book_regex;
mod book_search;
mod capture;
mod clipboard;
mod coca;
mod corpus;
mod commands;
mod context_ai;
mod context_sense;
mod db;
mod dict;
mod digest;
mod epub;
mod epub_write;
mod fonts;
mod mobi;
mod error;
mod export;
mod fatal;
mod freq;
mod fulltext;
mod gloss;
mod hanzi;
mod headword;
mod i18n;
mod kindle;
mod lemma;
mod location;
mod logging;
mod online;
mod portable;
mod protocol;
mod query;
mod review;
mod scan;
mod sentence_ai;
mod expression_ai;
mod translate_ai;
mod txt;
mod expression_entry;
mod study;
mod wiki;
mod guide_ai;
mod senses;
mod settings;
mod themes;
mod update;
mod store;
mod vocab;
mod vocab_test;
mod family_ai;
mod recap_ai;
mod word_family;
mod window_state;
mod wordnet;
mod wordbook_export;

use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::ShortcutState;

use app_state::AppState;

/// 持有日志后台线程的 guard，随 App 一起释放。
struct LogGuard(#[allow(dead_code)] tracing_appender::non_blocking::WorkerGuard);

/// 第一次隐藏到托盘时推给主窗口，显示说明
const EVENT_TRAY_HINT: &str = "app:tray-hint";
const TRAY_ID: &str = "lens";

fn close_to_tray(app: &tauri::AppHandle) -> bool {
    app.try_state::<AppState>().and_then(|s| s.settings.get().ok()).is_some_and(|s| s.general.close_to_tray)
}

fn tray_hint_shown(app: &tauri::AppHandle) -> bool {
    app.try_state::<AppState>().and_then(|s| s.settings.get().ok()).is_some_and(|s| s.general.tray_hint_shown)
}

/// 托盘图标只在「点击关闭按钮时：隐藏到托盘」模式下显示
pub fn set_tray_visible(app: &tauri::AppHandle, visible: bool) {
    if let Some(t) = app.tray_by_id(TRAY_ID) {
        if let Err(e) = t.set_visible(visible) {
            tracing::warn!(error = %e, "切换托盘图标失败");
        }
    }
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// 托盘图标：单击 / 双击打开主窗口；右键菜单「打开词镜 / 退出」。
fn build_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    let open = MenuItem::with_id(app, "open", i18n::t("打开词镜", "Open Lens"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", i18n::t("退出", "Quit"), true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("词镜 Lens")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    let tray = tray.build(app)?;
    tray.set_visible(close_to_tray(app))?;
    Ok(())
}

/// 无边框窗口的阴影。系统自带的做法（tao 的 shadow）保留了一圈系统边框，Windows 10 上是一条很显眼的深色线；
/// 这里关掉它，改成把 DWM 框架向客户区延伸 1 像素：系统照样画阴影，那 1 像素被页面盖住，
/// 窗口边缘那条细线由界面按主题自己画（--window-edge）。
#[cfg(windows)]
pub(crate) fn soften_frame(w: &tauri::WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::DwmExtendFrameIntoClientArea;
    use windows::Win32::UI::Controls::MARGINS;
    let Ok(h) = w.hwnd() else { return };
    let margins = MARGINS { cxLeftWidth: 1, cxRightWidth: 1, cyTopHeight: 1, cyBottomHeight: 1 };
    // SAFETY: hwnd 来自刚创建的窗口；DwmExtendFrameIntoClientArea 只读 margins
    if let Err(e) = unsafe { DwmExtendFrameIntoClientArea(HWND(h.0 as _), &margins) } {
        tracing::warn!(error = %e, "设置窗口阴影失败");
    }
    sharp_icon(HWND(h.0 as _));
}

/// 窗口图标按这块屏幕的缩放取。框架在程序刚启动、还没切到高分屏模式时就读了系统图标尺寸，
/// 拿到的总是 100% 缩放下的 32 像素；任务栏没固定词镜时就用它放大显示，又糊，又是省掉细节的小图。
/// 这里按窗口实际的缩放比例，从程序自带的图标里重新取大、小两张。
#[cfg(windows)]
fn sharp_icon(hwnd: windows::Win32::Foundation::HWND) {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
    use windows::Win32::UI::WindowsAndMessaging::{LoadImageW, SendMessageW, ICON_BIG, ICON_SMALL, IMAGE_ICON, LR_DEFAULTCOLOR, SM_CXICON, SM_CXSMICON, WM_SETICON};
    /// 打包时程序图标放在这个资源编号（Tauri 的约定）
    const APP_ICON: u16 = 32512;
    // SAFETY: hwnd 是刚建好的窗口；图标从本程序的资源里读，句柄交给窗口，程序退出前一直用着
    unsafe {
        let Ok(module) = GetModuleHandleW(None) else { return };
        let dpi = match GetDpiForWindow(hwnd) {
            0 => 96,
            d => d,
        };
        for (kind, metric) in [(ICON_BIG, SM_CXICON), (ICON_SMALL, SM_CXSMICON)] {
            let size = GetSystemMetricsForDpi(metric, dpi);
            if size <= 0 {
                continue;
            }
            match LoadImageW(Some(module.into()), PCWSTR(APP_ICON as usize as *const u16), IMAGE_ICON, size, size, LR_DEFAULTCOLOR) {
                Ok(icon) => {
                    SendMessageW(hwnd, WM_SETICON, Some(WPARAM(kind as usize)), Some(LPARAM(icon.0 as isize)));
                }
                // 开发时直接跑的程序里也有这个资源；真取不到就保留框架给的那张
                Err(e) => tracing::warn!(error = %e, size, "读取窗口图标失败"),
            }
        }
    }
}

#[cfg(not(windows))]
pub(crate) fn soften_frame(_w: &tauri::WebviewWindow) {}

static MAIN_SHOWN: std::sync::Once = std::sync::Once::new();
static POPUP_CREATED: std::sync::Once = std::sync::Once::new();

/// 启动时第一次显示主窗口；之后再调不做事
pub(crate) fn first_show_main(app: &tauri::AppHandle) {
    MAIN_SHOWN.call_once(|| {
        fatal::mark_started();
        if let Some(main) = app.get_webview_window("main") {
            window_state::maximize_on_show(&main);
            let _ = main.show();
            let _ = main.set_focus();
        }
        tracing::info!("启动：主窗口已显示");
        // 主窗口出来后再建迷你弹窗：两个 WebView 同时加载会互相抢 CPU，拖慢主窗口
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(400));
            ensure_popup(&app);
        });
    });
}

/// 迷你弹窗：主窗口出来后创建、常驻隐藏，用时 show/hide
pub(crate) fn ensure_popup(app: &tauri::AppHandle) {
    POPUP_CREATED.call_once(|| {
        if app.get_webview_window(capture::POPUP).is_some() {
            return;
        }
        let built = portable::window(WebviewWindowBuilder::new(app, capture::POPUP, WebviewUrl::App("index.html".into())))
            .title("词镜 Lens · 查词")
            .inner_size(capture::POPUP_W, capture::POPUP_H)
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            // 拖动边缘调大小，松开后记住（隐藏时写回设置）
            .resizable(true)
            .min_inner_size(capture::POPUP_MIN_W, capture::POPUP_MIN_H)
            .visible(false)
            .focused(false)
            .shadow(false)
            .build();
        match built {
            Ok(w) => soften_frame(&w),
            Err(e) => tracing::error!(error = %e, "创建查词弹窗失败"),
        }
    });
}

static OCR_CREATED: std::sync::Once = std::sync::Once::new();

/// 截图取词窗口：无边框、置顶、不进任务栏，铺满截图的那块屏幕；用的时候才建，之后一直留着（隐藏）
pub(crate) fn ensure_ocr_window(app: &tauri::AppHandle) {
    OCR_CREATED.call_once(|| {
        if app.get_webview_window(capture::ocr::OCR_WINDOW).is_some() {
            return;
        }
        let built = portable::window(WebviewWindowBuilder::new(app, capture::ocr::OCR_WINDOW, WebviewUrl::App("index.html".into())))
            .title("词镜 Lens · 截图取词")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .visible(false)
            .focused(false)
            .build();
        if let Err(e) = built {
            tracing::error!(error = %e, "创建截图取词窗口失败");
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 便携版：数据放 exe 旁边。放不了（比如只读位置）就说明原因后退出，不退回系统目录
    let portable = portable::base();
    if let Some(base) = portable {
        if let Err(e) = portable::prepare(base) {
            fatal::show_error(&crate::tf!(
                "便携版无法在这里保存数据：{}\n请把 Lens 文件夹放到可写的位置。",
                "Portable Lens cannot save data here: {}\nPlease move the Lens folder to a writable location.",
                e
            ));
            std::process::exit(1);
        }
    }
    let mut context = tauri::generate_context!();
    // 便携版、微软商店版各用自己的单实例标识和网页数据目录，不和安装版互相干扰
    if let Some(base) = portable {
        context.config_mut().identifier = portable::identifier(base);
    } else if store::packaged() {
        context.config_mut().identifier = "com.lens.app.store".into();
    }
    // 主窗口改到 setup 里创建：先定下数据文件夹，才知道网页数据放哪
    for window in &mut context.config_mut().app.windows {
        window.create = false;
    }
    let mut builder = tauri::Builder::default();
    // 只允许一个实例：再次打开时把已有的主窗口拿到前台（必须最先注册）。
    // 开发时用 LENS_DATA_DIR 隔开数据的实例不受限制，可与已安装的版本同时运行
    if std::env::var_os("LENS_DATA_DIR").is_none() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
            // 资源管理器右键「用 Lens 打开」：已经开着时文件路径从这里转过来
            commands::articles::open_from_args(app, &args);
        }));
    }
    // 软件里一键更新（只有 Windows 安装版用得上；签名公钥和 latest.json 地址在 tauri.conf.json）
    #[cfg(windows)]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    fatal::install_panic_dialog();
    let result = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        if capture::ocr::is_ocr_shortcut(shortcut.id()) {
                            capture::on_ocr_trigger(app);
                        } else {
                            capture::on_trigger(app, capture::Trigger::Hotkey);
                        }
                    }
                })
                .build(),
        )
        // 关掉主窗口就退出整个程序：隐藏的弹窗 / 导出窗口不能让进程残留，
        // 否则再次打开会被单实例转给这个已没有主窗口的进程，看起来「点了打不开」
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => window_state::changed(window.app_handle()),
                tauri::WindowEvent::CloseRequested { .. } => window_state::snapshot(window.app_handle()),
                _ => {}
            }
            match event {
                // 设置 › 常规「点击关闭按钮时：隐藏到托盘」：只隐藏主窗口，从托盘菜单退出
                tauri::WindowEvent::CloseRequested { api, .. } if close_to_tray(window.app_handle()) => {
                    api.prevent_close();
                    // 第一次：先在窗口里说明 Lens 还在后台（由界面调用 hide_to_tray / quit_app）
                    if tray_hint_shown(window.app_handle()) {
                        let _ = window.hide();
                    } else {
                        let _ = window.emit_to("main", EVENT_TRAY_HINT, ());
                    }
                }
                tauri::WindowEvent::Destroyed => window.app_handle().exit(0),
                _ => {}
            }
        })
        .register_asynchronous_uri_scheme_protocol(protocol::SCHEME, |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            let path = request.uri().path().to_string();
            tauri::async_runtime::spawn_blocking(move || responder.respond(protocol::handle(&app, &path)));
        })
        .setup(move |app| {
            // LENS_DATA_DIR：开发时与已安装的版本隔开数据（配合 WEBVIEW2_USER_DATA_FOLDER）
            let home = match (std::env::var_os("LENS_DATA_DIR"), portable) {
                (Some(dir), _) => std::path::PathBuf::from(dir),
                (None, Some(base)) => portable::data_dir(base),
                // 商店版用包自己的文件夹，和安装版的数据分开（见 store.rs）
                (None, None) => match store::data_root() {
                    Some(dir) => dir,
                    None => app.path().data_dir()?.join("Lens"),
                },
            };
            let opened = location::start(home, commands::location::movable())?;
            let root = opened.root.clone();
            for config in &app.config().app.windows.clone() {
                portable::window(WebviewWindowBuilder::from_config(app.handle(), config)?).build()?;
            }
            let guard = logging::init(&root.join("logs"))?;
            logging::install_panic_hook();
            fatal::set_log_dir(root.join("logs"));
            app.manage(LogGuard(guard));
            // 刚从备份恢复：趁数据库还没打开，把准备好的换上
            backup::restore::apply_pending(&root);
            if let Some(base) = portable {
                match portable::relocate(&root, base) {
                    Ok(0) => {}
                    Ok(n) => tracing::info!(n, "便携文件夹换了位置，已更新词典路径"),
                    Err(e) => tracing::warn!(error = %e, "更新便携版词典路径失败"),
                }
            }

            let t_setup = std::time::Instant::now();
            let state = AppState::init(&root)?;
            location::note_language();
            let schema = state.db.with_conn(db::migrations::current_version)?;
            let dicts = state.dicts.len()?;
            // 刚搬过家：从新位置正常打开了，过一会儿再清理旧的，不和启动抢
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(15));
                if let Some(freed) = location::transfer::clean(&opened.home, &opened.root) {
                    tracing::info!(mb = freed >> 20, "旧位置的数据已清理");
                }
            });
            tracing::info!(root = %state.root.display(), version = env!("CARGO_PKG_VERSION"), schema, dicts, "Lens 启动");
            let capture_settings = state.settings.get()?.capture;
            app.manage(state);
            // 词典文件换过（启动时比对指纹）：后台原地重建索引，进度推给词典库
            let stale = app.state::<AppState>().stale_dicts.lock().map(|mut v| std::mem::take(&mut *v)).unwrap_or_default();
            if !stale.is_empty() {
                tracing::info!(n = stale.len(), "有词典文件换过，后台重建索引");
                commands::dicts::spawn_reindex(app.handle().clone(), stale);
            }
            // 后台：读 COCA 词频表，再把以前按屈折形式收藏的词并到原形下（不拖慢启动）
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let state = handle.state::<AppState>();
                state.load_wordnet();
                state.load_coca();
                match builtin_dict::install(&state) {
                    Ok(Some(meta)) => commands::dicts::announce_builtin(&handle, &meta),
                    Ok(None) => {}
                    Err(e) => tracing::warn!(error = %e, "安装内置词典失败"),
                }
                if let Err(e) = lemma::normalize_saved(&state) {
                    tracing::warn!(error = %e, "整理生词本原形失败");
                }
                if let Err(e) = lemma::clear_bad_briefs(&state) {
                    tracing::warn!(error = %e, "清理生词本简释失败");
                }
            });

            // 自带的反查索引：另开一个线程，不和上面的抢先后
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let state = handle.state::<AppState>();
                builtin_reverse::prepare(state.dicts.index_dir(), &state.builtin_reverse);
            });

            let service = capture::start(app.handle().clone(), capture_settings.double_copy)?;
            // 快捷键被其他程序占用时不影响启动，状态交给界面提示
            let status = capture::register_hotkey(app.handle(), None, &capture_settings.hotkey);
            let (ocr_registered, ocr_error) = capture::register_ocr_hotkey(app.handle(), None, &capture_settings.ocr_hotkey);
            if let Ok(mut s) = service.status.lock() {
                *s = capture::CaptureStatus { double_copy: s.double_copy, ocr_hotkey: capture_settings.ocr_hotkey.clone(), ocr_registered, ocr_error, ..status };
            }
            app.manage(service);
            if let Err(e) = build_tray(app.handle()) {
                tracing::warn!(error = %e, "创建托盘图标失败");
            }
            app.manage(batch::BatchManager::default());
            // 资源管理器右键「用 Lens 打开」启动的：导入文件，等界面画好后来取
            app.manage(commands::articles::PendingOpen::default());
            app.manage(commands::articles::PendingPdfs::default());
            // 书库例句：后台把阅读里的书建成逐句索引（只处理新的和改过的）
            corpus::init(app.handle());
            backup::auto::start(app.handle());
            let args: Vec<String> = std::env::args().skip(1).collect();
            commands::articles::open_from_args(app.handle(), &args);
            ai::forget_old_ai_key();
            tracing::info!(ms = t_setup.elapsed().as_millis() as u64, "启动：后端就绪");
            // 主窗口配置为先隐藏：取消最大化，摆到上次关闭时的位置（设置 › 常规「记住窗口位置和大小」），
            // 没有记录就缩到屏幕以内并居中；等界面画好第一帧（main_ready）再显示，
            // 避免先闪一个空白窗口；界面迟迟不报到也在 3 秒后显示
            if let Some(main) = app.get_webview_window("main") {
                if main.is_maximized().unwrap_or(false) {
                    let _ = main.unmaximize();
                }
                soften_frame(&main);
                let remember = app.state::<AppState>().settings.get().map(|s| s.general.remember_window).unwrap_or(true);
                if !(remember && window_state::restore(&main, &root)) {
                    fit_to_work_area(&main);
                }
            }
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                first_show_main(&handle);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::settings::get_settings,
            commands::settings::main_ready,
            commands::settings::set_ui_zoom,
            commands::settings::hide_to_tray,
            commands::settings::quit_app,
            commands::settings::check_update,
            commands::settings::install_update,
            commands::settings::set_settings,
            commands::settings::app_paths,
            commands::backup::backup_info,
            commands::backup::backup_create,
            commands::backup::backup_auto_now,
            commands::backup::backup_inspect,
            commands::backup::backup_restore,
            commands::backup::restored_take,
            commands::location::location_plan,
            commands::location::location_change,
            commands::location::location_cancel,
            commands::location::location_result,
            commands::settings::save_custom_theme,
            commands::settings::delete_custom_theme,
            commands::settings::export_theme,
            commands::settings::import_theme,
            commands::dicts::list_dicts,
            commands::dicts::import_dicts,
            commands::dicts::remove_dict,
            commands::dicts::builtin_dict_add,
            commands::dicts::relink_dict,
            commands::dicts::relink_folder,
            commands::dicts::reindex_dict,
            commands::dicts::reorder_dicts,
            commands::dicts::list_profiles,
            commands::dicts::create_profile,
            commands::dicts::rename_profile,
            commands::dicts::reorder_profiles,
            commands::dicts::delete_profile,
            commands::dicts::set_profile_dict,
            commands::dicts::rename_dict,
            commands::lookup::lookup,
            commands::lookup::sense_atlas,
            commands::lookup::first_entry,
            commands::lookup::context_sense,
            commands::lookup::headword_info,
            commands::lookup::han_word,
            commands::lookup::han_glyph,
            commands::lookup::word_family,
            commands::lookup::word_family_ai_cached,
            commands::lookup::word_family_ai,
            commands::lookup::word_glosses,
            commands::lookup::sense_glosses,
            commands::fulltext::fulltext_status,
            commands::fulltext::fulltext_build,
            commands::fulltext::fulltext_cancel,
            commands::fulltext::fulltext_delete,
            commands::fulltext::reverse_lookup,
            commands::fulltext::fulltext_search,
            commands::articles::article_list,
            commands::articles::article_open,
            commands::articles::article_create,
            commands::articles::article_import_files,
            commands::articles::article_rename,
            commands::articles::article_describe,
            commands::articles::article_finished,
            commands::articles::shelf_group_put,
            commands::articles::shelf_group_take_out,
            commands::articles::shelf_group_rename,
            commands::articles::shelf_group_delete,
            commands::articles::article_update_body,
            commands::articles::article_take_pending,
            commands::articles::article_take_pending_pdfs,
            commands::articles::pdf_read,
            commands::articles::pdf_import,
            commands::articles::words_exist,
            commands::articles::book_pdf,
            commands::articles::book_pdf_state,
            commands::ai::sentence_breakdown,
            commands::ai::sentence_breakdown_cached,
            commands::ai::expression_generate,
            commands::ai::translate_cached,
            commands::ai::translate_sentence,
            commands::ai::context_sense_ai_cached,
            commands::ai::context_sense_ai,
            commands::ai::expression_cached,
            commands::ai::expression_entry_generate,
            commands::ai::expression_entry_cached,
            commands::weekly::reading_log_add,
            commands::weekly::weekly_report,
            commands::weekly::month_report,
            commands::weekly::reading_pace,
            commands::weekly::reading_pace_add,
            commands::weekly::weekly_save_png,
            commands::annotations::annotation_list,
            commands::annotations::annotation_all,
            commands::annotations::annotation_save_markdown,
            commands::annotations::annotation_add,
            commands::annotations::annotation_set_color,
            commands::annotations::annotation_set_note,
            commands::annotations::annotation_delete,
            commands::articles::article_progress,
            commands::articles::article_fill_covers,
            commands::articles::article_delete,
            commands::articles::book_examples,
            commands::articles::book_open,
            commands::articles::book_chapter,
            commands::articles::book_search,
            commands::articles::book_regex_ranges,
            fonts::fonts_installed,
            commands::articles::book_progress,
            commands::articles::bookmark_list,
            commands::articles::bookmark_add,
            commands::articles::bookmark_delete,
            commands::scan::scan_text,
            commands::scan::saved_words_in,
            commands::vocab::vocab_test_next,
            commands::vocab::vocab_test_finish,
            commands::vocab::vocab_refresh,
            commands::vocab::vocab_summary,
            commands::vocab::vocab_last_mode,
            commands::scan::set_known_words,
            commands::scan::import_known_words,
            commands::scan::known_words_count,
            commands::scan::clear_known_words,
            commands::scan::save_scanned_words,
            commands::study::book_study_preview,
            commands::study::book_study_list,
            commands::study::book_guide,
            commands::study::book_guide_ai,
            commands::digest::book_digest_plan,
            commands::digest::book_digest_step,
            commands::digest::book_digest,
            commands::digest::book_digest_summaries,
            commands::digest::book_recap_ai,
            commands::ai::coca_status,
            commands::ai::coca_import,
            commands::ai::coca_save,
            commands::ai::coca_lookup,
            commands::ai::ai_key_status,
            commands::ai::ai_key_saved,
            commands::ai::ai_set_key,
            commands::ai::ai_test,
            commands::ai::ai_examples,
            commands::ai::ai_usage,
            commands::ai::ai_usage_clear,
            commands::ai::vocab_examples,
            commands::lookup::cancel_lookup,
            commands::lookup::suggest,
            commands::history::record_history,
            commands::history::list_history,
            commands::history::delete_history,
            commands::history::clear_history,
            commands::history::lookup_count,
            commands::history::extend_context,
            commands::history::get_context,
            commands::kindle::kindle_find,
            commands::kindle::kindle_preview,
            commands::kindle::kindle_import,
            commands::words::save_word,
            commands::words::word_id,
            commands::words::list_words,
            commands::words::export_wordbook,
            commands::words::export_anki_package,
            commands::words::update_word,
            commands::words::delete_word,
            commands::words::unlink_word_context,
            commands::words::set_context_sense,
            commands::words::edit_context_sentence,
            commands::words::list_tags,
            commands::words::wordbook_stats,
            commands::words::review_counts,
            commands::words::review_queue,
            commands::words::review_rate,
            commands::export::export_prepare,
            commands::export::export_print_pdf,
            commands::export::export_save_html,
            commands::export::latest_context,
            commands::online::list_online_providers,
            commands::online::add_online_dict,
            commands::online::update_online_dict,
            commands::online::set_online_key,
            commands::online::lookup_online,
            commands::online::open_web_dict,
            commands::batch::batch_parse,
            commands::batch::batch_preflight,
            commands::batch::start_batch,
            commands::batch::pause_batch,
            commands::batch::resume_batch,
            commands::batch::cancel_batch,
            commands::batch::retry_failed_batch,
            commands::batch::list_unfinished_batches,
            commands::batch::batch_status,
            commands::batch::batch_items,
            commands::batch::discard_batch,
            commands::batch::batch_render_done,
            commands::batch::batch_window_ready,
            commands::batch::export_print_pdf_outline,
            commands::popup::hide_popup,
            commands::ocr::ocr_shot,
            commands::ocr::ocr_image,
            commands::ocr::ocr_ready,
            commands::ocr::ocr_recognize,
            commands::ocr::ocr_lookup,
            commands::ocr::ocr_close,
            commands::popup::capture_status,
            commands::popup::write_clipboard,
            commands::popup::open_in_main,
            commands::popup::lookup_in_popup,
            commands::popup::set_popup_pinned,
            commands::popup::save_in_app_context,
            commands::popup::context_of,
            commands::popup::save_clip_context,
        ])
        .build(context)
        .map(|app| {
            app.run(|app, event| {
                if let tauri::RunEvent::Exit = event {
                    if let Some(Err(e)) = app.try_state::<app_state::AppState>().map(|s| s.db.settle()) {
                        tracing::warn!(error = %e, "退出前整理数据库日志文件失败");
                    }
                }
            });
        });

    if let Err(e) = result {
        tracing::error!(error = %e, "Tauri 运行失败");
        fatal::startup_failed(&e.to_string());
        std::process::exit(1);
    }
}

/// 默认 1100×760 在小屏（如 1280×720 的 150% 缩放笔记本）上比屏幕还大，又没有系统边框，
/// 看起来像全屏。启动时把主窗口缩到工作区的 80% × 85% 以内，并居中。
fn fit_to_work_area(window: &tauri::WebviewWindow) {
    let (Ok(Some(monitor)), Ok(size)) = (window.current_monitor(), window.outer_size()) else { return };
    let area = monitor.work_area();
    let max_w = (f64::from(area.size.width) * 0.8) as u32;
    let max_h = (f64::from(area.size.height) * 0.85) as u32;
    let w = size.width.min(max_w);
    let h = size.height.min(max_h);
    if w != size.width || h != size.height {
        let _ = window.set_size(tauri::PhysicalSize::new(w, h));
    }
    let x = area.position.x + ((area.size.width - w) / 2) as i32;
    let y = area.position.y + ((area.size.height - h) / 2) as i32;
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
}
