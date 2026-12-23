fn main() {
    // Listing the command makes it opt-in: only windows whose capability grants
    // `allow-save-file` can call it.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["save_file"])),
    )
    .expect("Unable to prepare the Foliq Studio build");
}
