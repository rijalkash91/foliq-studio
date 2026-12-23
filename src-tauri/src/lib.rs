mod close;
mod project;
mod save;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            app.manage(project::ProjectSession::load(app.handle()));
            app.manage(close::CloseGuard::default());
            #[cfg(target_os = "macos")]
            if !close::macos::install(app.handle()) {
                eprintln!("Quit cannot ask about unsaved work");
            }
            Ok(())
        })
        .on_window_event(close::on_window_event)
        .invoke_handler(tauri::generate_handler![
            save::save_file,
            project::save_project,
            project::open_project,
            project::adopt_project,
            project::release_project,
            project::project_file,
            close::set_unsaved,
            close::quit_app
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Foliq Studio");
}
