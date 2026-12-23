mod project;
mod save;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(project::ProjectSession::default())
        .invoke_handler(tauri::generate_handler![
            save::save_file,
            project::save_project,
            project::release_project
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Foliq Studio");
}
