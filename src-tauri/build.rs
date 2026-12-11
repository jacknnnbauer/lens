fn main() {
    // 一旦输出了任何 rerun-if-changed，cargo 只按这些路径决定是否重跑构建脚本；
    // 图标和配置也要列上，否则换图标后 exe 里嵌的还是旧图标
    println!("cargo:rerun-if-changed=icons");
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-changed=capabilities");
    build_speex();
    common_controls_manifest();
    // 清单改由链接器嵌入（见下），tauri_build 不再另嵌一份，否则资源重复
    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("tauri build")
}

/// 声明通用控件 6.0（和 tauri_build 默认清单的内容一样），由链接器嵌入正式程序和测试程序：
/// 依赖（对话框插件）引用了 comctl32 v6 才有的 TaskDialogIndirect，
/// 链接器把它带进测试程序时，没有清单的测试程序启动就找不到入口（0xc0000139）。
fn common_controls_manifest() {
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
        );
    }
}

/// 编译随仓库分发的 libspeex 1.2.1（BSD-3，见 third_party/speex/COPYING），
/// 用于把词典里的 .spx 发音转成 WebView2 能播放的 WAV。
/// 宏定义与 speex-sys 一致；不用 bindgen，FFI 声明手写在 src/audio.rs。
fn build_speex() {
    const FILES: &[&str] = &[
        "bits", "cb_search", "exc_5_64_table", "exc_5_256_table", "exc_8_128_table", "exc_10_16_table",
        "exc_10_32_table", "exc_20_32_table", "filters", "gain_table", "gain_table_lbr", "hexc_10_32_table",
        "hexc_table", "high_lsp_tables", "kiss_fft", "kiss_fftr", "lpc", "lsp", "lsp_tables_nb", "ltp", "modes",
        "modes_wb", "nb_celp", "quant_lsp", "sb_celp", "smallft", "speex", "speex_callbacks", "speex_header",
        "stereo", "vbr", "vorbis_psy", "vq", "window",
    ];
    let mut build = cc::Build::new();
    build.include("third_party/speex/include").include("third_party/speex/libspeex");
    for f in FILES {
        build.file(format!("third_party/speex/libspeex/{f}.c"));
    }
    build.define("FLOATING_POINT", None).define("EXPORT", Some("")).warnings(false);
    build.compile("speex");
    println!("cargo:rerun-if-changed=third_party/speex");
}
