use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{
    ipc::{InvokeBody, Request},
    WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

/// Asks where to save, then writes the request body there.
/// Returns `false` when the user cancels. The webview never receives a path.
#[tauri::command]
pub async fn save_file(window: WebviewWindow, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("The file data was not received correctly. Nothing was saved.".into());
    };
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Path::new(value).file_name())
        .and_then(|value| value.to_str())
        .ok_or("The file name is not valid. Nothing was saved.")?;

    let Some(target) = choose_target(&window, name)? else {
        return Ok(false);
    };
    write_atomic(&target, data).map_err(|error| describe(&error))?;
    Ok(true)
}

/// Opens the native save dialog. `None` means the user cancelled.
pub(crate) fn choose_target(window: &WebviewWindow, name: &str) -> Result<Option<PathBuf>, String> {
    let mut dialog = window.dialog().file().set_parent(window).set_file_name(name);
    if let Some(extension) = Path::new(name).extension().and_then(|value| value.to_str()) {
        dialog = dialog.add_filter(extension.to_uppercase(), &[extension]);
    }
    dialog
        .blocking_save_file()
        .map(|target| target.into_path().map_err(|error| error.to_string()))
        .transpose()
}

/// Writes beside the target and renames, so a failure never leaves a partial
/// file or damages an existing one.
pub(crate) fn write_atomic(target: &Path, data: &[u8]) -> io::Result<()> {
    let folder = target
        .parent()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    let temporary = folder.join(format!(".foliq-{}-{stamp}.part", std::process::id()));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temporary)?;
    let result = file
        .write_all(data)
        .and_then(|()| file.sync_all())
        .and_then(|()| fs::rename(&temporary, target));
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    } else if let Ok(folder) = File::open(folder) {
        let _ = folder.sync_all();
    }
    result
}

pub(crate) fn describe(error: &io::Error) -> String {
    match error.kind() {
        io::ErrorKind::StorageFull => {
            "The disk is full. The file was not saved.".into()
        }
        io::ErrorKind::PermissionDenied => {
            "Foliq does not have permission to save there. Choose another folder.".into()
        }
        io::ErrorKind::NotFound => {
            "That folder is no longer available. Choose another folder.".into()
        }
        _ => format!("The file was not saved: {error}"),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn folder(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("foliq-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        path
    }
    pub(crate) fn names(path: &Path) -> Vec<String> {
        fs::read_dir(path)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect()
    }

    #[test]
    fn replaces_an_existing_file_completely() {
        let folder = folder("replace");
        let target = folder.join("album.foliq");
        fs::write(&target, b"an older and longer backup").unwrap();
        write_atomic(&target, b"new").unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new");
        assert_eq!(names(&folder), ["album.foliq"]);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn failure_leaves_no_partial_file() {
        let folder = folder("failure");
        // Renaming a file over a non-empty folder always fails.
        let target = folder.join("album.foliq");
        fs::create_dir(&target).unwrap();
        fs::write(target.join("keep"), b"keep").unwrap();
        assert!(write_atomic(&target, b"new").is_err());
        assert_eq!(names(&folder), ["album.foliq"]);
        assert_eq!(fs::read(target.join("keep")).unwrap(), b"keep");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn missing_folder_is_reported() {
        let target = folder("missing").join("gone").join("album.foliq");
        let error = write_atomic(&target, b"new").unwrap_err();
        assert!(describe(&error).contains("no longer available"));
    }
}
