//! The project files that were saved or opened last, for Open Recent.
//!
//! Only their places are kept, in the app data folder. The webview gets names
//! and an ID per file, never a path, and can open only files in this list.

use crate::{
    project::{ProjectSession, SaveError},
    save::write_atomic,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::UNIX_EPOCH,
};
use tauri::{ipc::Response, State};

const LIMIT: usize = 12;

#[derive(Default)]
pub struct Recent {
    /// The last used file comes first.
    files: Mutex<Vec<PathBuf>>,
    store: Option<PathBuf>,
}

/// What the webview may know about a recent project.
#[derive(Debug, PartialEq, Serialize)]
pub struct RecentProject {
    id: String,
    name: String,
    /// Only the name of the folder, to tell files with one name apart.
    folder: String,
    /// When the file was last written, in milliseconds, if that is known.
    modified: Option<u64>,
    /// Moved, deleted, or on a drive that is not connected.
    missing: bool,
    /// Whether this is the file of the project that is open now.
    current: bool,
}

/// The recent files. `id` is the project that is open now.
#[tauri::command]
pub async fn recent_projects(
    session: State<'_, ProjectSession>,
    id: String,
) -> Result<Vec<RecentProject>, ()> {
    Ok(session.recent.list(session.target(&id).as_deref()))
}

/// Opens a file from the list, exactly like `open_project` after its dialog.
#[tauri::command]
pub async fn open_recent(
    session: State<'_, ProjectSession>,
    id: String,
) -> Result<Response, SaveError> {
    session.read_recent(&id).map(Response::new)
}

/// Takes a file off the list. The file itself is not touched.
#[tauri::command]
pub async fn forget_recent(session: State<'_, ProjectSession>, id: String) -> Result<(), ()> {
    session.recent.forget(&id);
    Ok(())
}

impl Recent {
    /// A missing or unreadable list is an empty one.
    pub(crate) fn open(store: PathBuf) -> Self {
        let files = fs::read(&store)
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        Self {
            files: Mutex::new(files),
            store: Some(store),
        }
    }

    fn lock(&self) -> MutexGuard<'_, Vec<PathBuf>> {
        self.files.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Moves a file to the top. Autosave calls this often, so an unchanged list
    /// is not written again.
    pub(crate) fn add(&self, file: &Path) {
        let mut files = self.lock();
        if files.first().is_some_and(|first| first == file) {
            return;
        }
        files.retain(|other| other != file);
        files.insert(0, file.into());
        files.truncate(LIMIT);
        self.remember(&files);
    }

    fn forget(&self, id: &str) {
        let mut files = self.lock();
        files.retain(|file| key(file) != id);
        self.remember(&files);
    }

    /// The list is a convenience, so a failure must not disturb a save.
    fn remember(&self, files: &[PathBuf]) {
        let Some(store) = &self.store else {
            return;
        };
        if let Some(folder) = store.parent() {
            let _ = fs::create_dir_all(folder);
        }
        if let Ok(data) = serde_json::to_vec(files) {
            let _ = write_atomic(store, &data);
        }
    }

    pub(crate) fn find(&self, id: &str) -> Option<PathBuf> {
        self.lock().iter().find(|file| key(file) == id).cloned()
    }

    fn list(&self, current: Option<&Path>) -> Vec<RecentProject> {
        // Copied first: a slow drive must not hold up a save.
        let files = self.lock().clone();
        let name = |path: Option<&Path>| {
            path.and_then(Path::file_name)
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default()
        };
        files
            .iter()
            .map(|file| {
                let found = fs::metadata(file);
                RecentProject {
                    id: key(file),
                    name: name(Some(file)),
                    folder: name(file.parent()),
                    // Any other error, such as no permission, is explained on opening.
                    missing: found
                        .as_ref()
                        .is_err_and(|error| error.kind() == ErrorKind::NotFound),
                    modified: found
                        .and_then(|found| found.modified())
                        .ok()
                        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                        .map(|time| time.as_millis() as u64),
                    current: current == Some(file.as_path()),
                }
            })
            .collect()
    }
}

fn key(file: &Path) -> String {
    Sha256::digest(file.as_os_str().as_encoded_bytes())[..12]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::save::tests::folder;

    fn listed(recent: &Recent) -> Vec<String> {
        recent.list(None).into_iter().map(|file| file.name).collect()
    }

    #[test]
    fn the_last_used_file_comes_first_and_survives_a_restart() {
        let folder = folder("recent");
        let store = folder.join("data/recent-projects.json");
        let recent = Recent::open(store.clone());
        assert!(listed(&recent).is_empty());
        for name in ["A.foliq", "B.foliq", "A.foliq", "é.foliq"] {
            recent.add(&folder.join(name));
        }
        assert_eq!(listed(&recent), ["é.foliq", "A.foliq", "B.foliq"]);
        let recent = Recent::open(store.clone());
        assert_eq!(listed(&recent), ["é.foliq", "A.foliq", "B.foliq"]);

        let modified = fs::metadata(&store).unwrap().modified().unwrap();
        recent.add(&folder.join("é.foliq"));
        assert_eq!(fs::metadata(&store).unwrap().modified().unwrap(), modified);

        for number in 0..20 {
            recent.add(&folder.join(format!("{number}.foliq")));
        }
        assert_eq!(listed(&recent).len(), LIMIT);
        fs::write(&store, "damaged").unwrap();
        assert!(listed(&Recent::open(store)).is_empty());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn missing_files_stay_listed_until_removed() {
        let folder = folder("recent-missing");
        let (here, gone) = (folder.join("Here.foliq"), folder.join("Gone.foliq"));
        fs::write(&here, "x").unwrap();
        let recent = Recent::default();
        recent.add(&gone);
        recent.add(&here);
        let list = recent.list(Some(&here));
        assert!(list[0].modified.is_some() && !list[0].missing && list[0].current);
        assert!(list[1].modified.is_none() && list[1].missing && !list[1].current);
        assert_eq!(list[1].folder, folder.file_name().unwrap().to_str().unwrap());
        // Nothing that is handed over contains a path.
        assert!(!serde_json::to_string(&list).unwrap().contains('/'));

        assert_eq!(recent.find(&list[1].id), Some(gone));
        assert_eq!(recent.find("unknown"), None);
        recent.forget(&list[0].id);
        assert_eq!(listed(&recent), ["Gone.foliq"]);
        assert!(here.exists());
        fs::remove_dir_all(folder).unwrap();
    }
}
