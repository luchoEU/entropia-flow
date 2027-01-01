fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        // The Mac window and menu behavior is shared with its Objective-C tests.
        cc::Build::new()
            .files(["../script/mac-window.m", "../script/mac-menu.m"])
            .flag("-fobjc-arc")
            .compile("flowmac");
        for framework in ["AppKit", "WebKit", "UserNotifications"] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
        println!("cargo:rerun-if-changed=../script/mac-window.m");
        println!("cargo:rerun-if-changed=../script/mac-menu.m");
    }
    tauri_build::build()
}
