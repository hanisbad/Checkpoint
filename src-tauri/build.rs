fn main() {
    // Cargo builds embed the Vite output and application icon at compile time.
    println!("cargo:rerun-if-changed=../dist");
    println!("cargo:rerun-if-changed=icons/icon.ico");
    println!("cargo:rerun-if-changed=icons/icon.png");
    // Recent MinGW GCC versions inject a second application manifest. Keep Tauri's
    // Common Controls manifest and preserve the toolchain's other end files.
    if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu")
        && let Ok(specs) = std::process::Command::new("gcc").arg("-dumpspecs").output()
        && let Some((_, rest)) = String::from_utf8_lossy(&specs.stdout).split_once("*endfile:")
        && let Some(line) = rest.trim_start().lines().next()
        && line.contains("%:if-exists(default-manifest.o%s)")
    {
        let file =
            std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("manifest.specs");
        let spec = line.replace("%:if-exists(default-manifest.o%s)", "");
        std::fs::write(&file, format!("*endfile:\n{spec}\n\n")).unwrap();
        println!("cargo:rustc-link-arg=-specs={}", file.display());
    }
    tauri_build::build()
}
