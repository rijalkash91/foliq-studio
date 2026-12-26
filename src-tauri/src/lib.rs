mod close;
mod convert;
mod dropped;
mod export;
pub mod linked;
pub mod photos;
mod project;
mod recent;
#[cfg(target_os = "macos")]
mod reduce;
mod save;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(photos::SCHEME, photos::respond)
        .setup(|app| {
            app.manage(project::ProjectSession::load(app.handle()));
            app.manage(close::CloseGuard::default());
            app.manage(convert::Conversion::default());
            app.manage(export::Export::default());
            app.manage(photos::Photos::load(app.handle()));
            #[cfg(target_os = "macos")]
            if !close::macos::install(app.handle()) {
                eprintln!("Quit cannot ask about unsaved work");
            }
            Ok(())
        })
        .on_window_event(close::on_window_event)
        .on_window_event(dropped::on_window_event)
        .invoke_handler(tauri::generate_handler![
            save::save_file,
            project::save_project,
            project::open_project,
            project::adopt_project,
            project::release_project,
            project::project_file,
            recent::recent_projects,
            recent::open_recent,
            recent::forget_recent,
            photos::choose_photos,
            dropped::take_dropped,
            photos::link_photo,
            photos::refresh_photo,
            photos::remember_photos,
            photos::check_photos,
            photos::read_photo,
            convert::begin_conversion,
            convert::convert_photo,
            convert::cancel_conversion,
            export::begin_export,
            export::export_page,
            export::finish_export,
            export::cancel_export,
            close::set_unsaved,
            close::quit_app
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Foliq Studio");
}
