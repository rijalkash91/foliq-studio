fn main() {
    // Listing commands makes them opt-in: only windows whose capability grants
    // the matching `allow-…` permission can call them.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&[
                "save_file",
                "save_project",
                "open_project",
                "adopt_project",
                "release_project",
                "project_file",
                "recent_projects",
                "open_recent",
                "forget_recent",
                "choose_photos",
                "take_dropped",
                "link_photo",
                "refresh_photo",
                "remember_photos",
                "check_photos",
                "read_photo",
                "begin_conversion",
                "convert_photo",
                "cancel_conversion",
                "begin_export",
                "export_page",
                "finish_export",
                "cancel_export",
                "set_unsaved",
                "quit_app",
            ])),
    )
    .expect("Unable to prepare the Foliq Studio build");
}
