mod project;
mod save;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(project::ProjectSession::load(app.handle()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            save::save_file,
            project::save_project,
            project::open_project,
            project::adopt_project,
            project::release_project,
            project::project_file
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Foliq Studio");
}
