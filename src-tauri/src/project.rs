use crate::save::{choose_target, describe, write_atomic};
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::SystemTime,
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager, State, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

/// Where the open project is saved. Lives only in Rust: the webview is told the
/// file name, never the path, and cannot ask for a write to a path of its own.
#[derive(Default)]
pub struct ProjectSession {
    current: Mutex<Option<Destination>>,
    /// A file the user opened, until the webview has validated its contents.
    opened: Mutex<Option<(PathBuf, Stamp)>>,
    /// Remembers the destination between launches.
    store: Option<PathBuf>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
struct Destination {
    project_id: String,
    target: PathBuf,
    revision: u64,
    /// The file as Foliq last wrote it, to notice changes made elsewhere.
    stamp: Option<Stamp>,
}
type Stamp = (u64, SystemTime);

/// Matches the limit in `src/storage.ts`.
const SIZE_LIMIT: u64 = 500 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Save,
    SaveAs,
}

struct Document<'a> {
    project_id: &'a str,
    revision: u64,
    data: &'a [u8],
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum Outcome {
    Saved { name: String, revision: u64 },
    Cancelled,
}

/// What the webview may know about a destination.
#[derive(Debug, PartialEq, Serialize)]
pub struct SavedFile {
    name: String,
    revision: u64,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct SaveError {
    code: &'static str,
    message: String,
}
impl SaveError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    fn io(error: &io::Error) -> Self {
        Self::new("failed", describe(error))
    }
}

/// Saves the project to its own file. Asks for a destination on the first save
/// and for `saveAs`; later saves write to the same file without a dialog.
#[tauri::command]
pub async fn save_project(
    window: WebviewWindow,
    session: State<'_, ProjectSession>,
    request: Request<'_>,
) -> Result<Outcome, SaveError> {
    let invalid = || SaveError::new("invalid", "The save request was not valid. Nothing was saved.");
    let InvokeBody::Raw(data) = request.body() else {
        return Err(invalid());
    };
    let header = |name: &str| {
        let value = request.headers().get(name)?.to_str().ok()?;
        let value = percent_decode_str(value).decode_utf8().ok()?.into_owned();
        (!value.is_empty()).then_some(value)
    };
    let project_id = header("x-project-id").ok_or_else(invalid)?;
    let revision = header("x-project-revision")
        .and_then(|value| value.parse().ok())
        .ok_or_else(invalid)?;
    let name = header("x-file-name").ok_or_else(invalid)?;
    let mode = match header("x-save-mode").as_deref() {
        Some("save") => Mode::Save,
        Some("saveAs") => Mode::SaveAs,
        _ => return Err(invalid()),
    };
    let document = Document {
        project_id: &project_id,
        revision,
        data,
    };
    session.save(&document, mode, || {
        choose_target(&window, &safe_name(&name))
            .map_err(|message| SaveError::new("failed", message))
    })
}

/// Asks for a project file and returns its contents, or nothing if cancelled.
/// The current project keeps its file until `adopt_project` is called.
#[tauri::command]
pub async fn open_project(
    window: WebviewWindow,
    session: State<'_, ProjectSession>,
) -> Result<Response, SaveError> {
    let chosen = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Foliq project", &["foliq", "json"])
        .blocking_pick_file();
    let Some(chosen) = chosen else {
        return Ok(Response::new(Vec::new()));
    };
    let target = chosen
        .into_path()
        .map_err(|error| SaveError::new("failed", error.to_string()))?;
    session.read(target).map(Response::new)
}

/// Makes the file that was just opened the project's own file. Call only after
/// its contents were validated and shown.
#[tauri::command]
pub fn adopt_project(
    session: State<'_, ProjectSession>,
    id: String,
    revision: u64,
) -> Option<SavedFile> {
    session.adopt(id, revision)
}

/// Forgets the destination. Call when another project is opened, because copies
/// of one project share an ID and must not be saved over each other.
#[tauri::command]
pub fn release_project(session: State<'_, ProjectSession>) -> Result<(), SaveError> {
    session.release().map_err(|error| SaveError::io(&error))
}

/// The file this project was last saved to, if any.
#[tauri::command]
pub fn project_file(session: State<'_, ProjectSession>, id: String) -> Option<SavedFile> {
    session.file(&id)
}

impl ProjectSession {
    pub fn load(app: &AppHandle) -> Self {
        match app.path().app_data_dir() {
            Ok(folder) => Self::open(folder.join("project-session.json")),
            Err(_) => Self::default(),
        }
    }

    /// A missing or unreadable record only means the next save asks again.
    fn open(store: PathBuf) -> Self {
        let current = fs::read(&store)
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok());
        Self {
            current: Mutex::new(current),
            store: Some(store),
            ..Self::default()
        }
    }

    fn file(&self, project_id: &str) -> Option<SavedFile> {
        self.lock()
            .as_ref()
            .filter(|current| current.project_id == project_id)
            .map(|current| SavedFile {
                name: file_name(&current.target),
                revision: current.revision,
            })
    }

    fn lock(&self) -> MutexGuard<'_, Option<Destination>> {
        // The destination is replaced in one step, so it is valid even after a panic.
        self.current.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn read(&self, target: PathBuf) -> Result<Vec<u8>, SaveError> {
        let mut opened = self.opened.lock().unwrap_or_else(PoisonError::into_inner);
        *opened = None;
        let unreadable = |error: io::Error| {
            SaveError::new("failed", format!("The project could not be opened: {error}"))
        };
        // Taken before reading, so a change during the read is noticed on save.
        let stamp = stamp(&target).map_err(unreadable)?;
        if stamp.0 == 0 {
            return Err(SaveError::new("invalid", "This file is empty."));
        }
        if stamp.0 > SIZE_LIMIT {
            return Err(SaveError::new(
                "invalid",
                "Projects above 500 MB are not supported in this alpha.",
            ));
        }
        let data = fs::read(&target).map_err(unreadable)?;
        *opened = Some((target, stamp));
        Ok(data)
    }

    fn adopt(&self, project_id: String, revision: u64) -> Option<SavedFile> {
        let opened = self
            .opened
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        let (target, stamp) = opened?;
        let destination = Destination {
            project_id,
            target,
            revision,
            stamp: Some(stamp),
        };
        let mut current = self.lock();
        if self.remember(&destination).is_err() {
            let _ = self.forget();
        }
        let file = SavedFile {
            name: file_name(&destination.target),
            revision,
        };
        *current = Some(destination);
        Some(file)
    }

    fn release(&self) -> io::Result<()> {
        let mut current = self.lock();
        *current = None;
        self.forget()
    }

    fn forget(&self) -> io::Result<()> {
        match self.store.as_ref().map(fs::remove_file) {
            Some(Err(error)) if error.kind() != io::ErrorKind::NotFound => Err(error),
            _ => Ok(()),
        }
    }

    fn remember(&self, destination: &Destination) -> io::Result<()> {
        let Some(store) = &self.store else {
            return Ok(());
        };
        if let Some(folder) = store.parent() {
            fs::create_dir_all(folder)?;
        }
        write_atomic(store, &serde_json::to_vec(destination)?)
    }

    /// The destination changes only after the project file is on disk.
    fn write(
        &self,
        current: &mut Option<Destination>,
        document: &Document,
        target: PathBuf,
    ) -> Result<Outcome, SaveError> {
        write_atomic(&target, document.data).map_err(|error| SaveError::io(&error))?;
        let destination = Destination {
            project_id: document.project_id.into(),
            stamp: stamp(&target).ok(),
            target,
            revision: document.revision,
        };
        // The project itself is saved, so a failure here is not a failed save:
        // the next launch simply asks for the file again.
        if self.remember(&destination).is_err() {
            let _ = self.forget();
        }
        let name = file_name(&destination.target);
        *current = Some(destination);
        Ok(Outcome::Saved {
            name,
            revision: document.revision,
        })
    }

    /// The lock is held for each whole write, so saves never overlap. It is not
    /// held while the dialog is open.
    fn save(
        &self,
        document: &Document,
        mode: Mode,
        choose: impl FnOnce() -> Result<Option<PathBuf>, SaveError>,
    ) -> Result<Outcome, SaveError> {
        if mode == Mode::Save {
            let mut session = self.lock();
            let known = session
                .as_ref()
                .filter(|current| current.project_id == document.project_id)
                .cloned();
            if let Some(current) = known {
                check_revision(&current, document)?;
                check_unchanged(&current)?;
                return self.write(&mut session, document, current.target);
            }
        }
        let Some(target) = choose()? else {
            return Ok(Outcome::Cancelled);
        };
        let mut session = self.lock();
        if let Some(current) = session
            .as_ref()
            .filter(|current| current.project_id == document.project_id)
        {
            check_revision(current, document)?;
        }
        self.write(&mut session, document, target)
    }
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn check_revision(current: &Destination, document: &Document) -> Result<(), SaveError> {
    if document.revision < current.revision {
        return Err(SaveError::new(
            "stale",
            "A newer version of this project is already saved. Nothing was overwritten.",
        ));
    }
    Ok(())
}

fn check_unchanged(current: &Destination) -> Result<(), SaveError> {
    match stamp(&current.target) {
        Ok(found) if Some(found) == current.stamp => Ok(()),
        Ok(_) => Err(SaveError::new(
            "changed",
            "The project file was changed outside Foliq. Use Save As to keep both versions.",
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Err(SaveError::new(
            "missing",
            "The project file was moved or deleted, or its drive is disconnected. Reconnect the drive or use Save As.",
        )),
        Err(error) => Err(SaveError::io(&error)),
    }
}

fn stamp(path: &Path) -> io::Result<Stamp> {
    let found = fs::metadata(path)?;
    Ok((found.len(), found.modified()?))
}

/// Keeps a suggested name inside the chosen folder and visible in Finder.
fn safe_name(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| if c.is_control() || "/\\:".contains(c) { '-' } else { c })
        .collect();
    let name = name.trim().trim_start_matches('.');
    if name.is_empty() { "Untitled.foliq" } else { name }.into()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::save::tests::{folder, names};

    fn document<'a>(project_id: &'a str, revision: u64, data: &'a [u8]) -> Document<'a> {
        Document {
            project_id,
            revision,
            data,
        }
    }
    fn no_dialog() -> Result<Option<PathBuf>, SaveError> {
        panic!("this save must not open a dialog")
    }
    fn code(result: Result<Outcome, SaveError>) -> &'static str {
        result.unwrap_err().code
    }
    fn started(target: &Path) -> ProjectSession {
        let session = ProjectSession::default();
        session
            .save(&document("a", 2, b"two"), Mode::Save, || {
                Ok(Some(target.into()))
            })
            .unwrap();
        session
    }

    #[test]
    fn first_save_asks_then_later_saves_reuse_the_file() {
        let folder = folder("project-repeat");
        let target = folder.join("Album.foliq");
        let session = started(&target);
        for (revision, data) in [(3, b"three".as_slice()), (3, b"again"), (4, b"4")] {
            assert_eq!(
                session.save(&document("a", revision, data), Mode::Save, no_dialog),
                Ok(Outcome::Saved {
                    name: "Album.foliq".into(),
                    revision
                })
            );
            assert_eq!(fs::read(&target).unwrap(), data);
        }
        assert_eq!(names(&folder), ["Album.foliq"]);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn cancelling_keeps_the_destination() {
        let folder = folder("project-cancel");
        let target = folder.join("Album.foliq");
        let empty = ProjectSession::default();
        let edit = document("a", 3, b"three");
        assert_eq!(
            empty.save(&edit, Mode::Save, || Ok(None)),
            Ok(Outcome::Cancelled)
        );
        assert!(empty.lock().is_none());

        let session = started(&target);
        let before = session.lock().clone();
        assert_eq!(
            session.save(&edit, Mode::SaveAs, || Ok(None)),
            Ok(Outcome::Cancelled)
        );
        assert_eq!(*session.lock(), before);
        assert_eq!(fs::read(&target).unwrap(), b"two");
        session.save(&edit, Mode::Save, no_dialog).unwrap();
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn save_as_moves_the_destination_and_leaves_the_old_file() {
        let folder = folder("project-save-as");
        let (old, new) = (folder.join("Old.foliq"), folder.join("New.foliq"));
        let session = started(&old);
        session
            .save(&document("a", 3, b"three"), Mode::SaveAs, || {
                Ok(Some(new.clone()))
            })
            .unwrap();
        session
            .save(&document("a", 4, b"four"), Mode::Save, no_dialog)
            .unwrap();
        assert_eq!(fs::read(&old).unwrap(), b"two");
        assert_eq!(fs::read(&new).unwrap(), b"four");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_failed_save_as_keeps_the_destination_and_file() {
        let folder = folder("project-failed");
        let target = folder.join("Album.foliq");
        let session = started(&target);
        let before = session.lock().clone();
        let edit = document("a", 3, b"three");
        let gone = folder.join("gone").join("Album.foliq");
        assert_eq!(
            code(session.save(&edit, Mode::SaveAs, || Ok(Some(gone)))),
            "failed"
        );
        assert_eq!(*session.lock(), before);
        assert_eq!(fs::read(&target).unwrap(), b"two");
        session.save(&edit, Mode::Save, no_dialog).unwrap();
        fs::remove_dir_all(folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_failed_repeat_save_keeps_the_last_valid_file() {
        use std::os::unix::fs::PermissionsExt;
        let folder = folder("project-readonly");
        let target = folder.join("Album.foliq");
        let session = started(&target);
        let before = session.lock().clone();
        let edit = document("a", 3, b"three");
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).unwrap();
        let result = session.save(&edit, Mode::Save, no_dialog);
        fs::set_permissions(&folder, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(code(result), "failed");
        assert_eq!(*session.lock(), before);
        assert_eq!(fs::read(&target).unwrap(), b"two");
        assert_eq!(names(&folder), ["Album.foliq"]);
        session.save(&edit, Mode::Save, no_dialog).unwrap();
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn an_older_revision_never_replaces_a_newer_one() {
        let folder = folder("project-stale");
        let target = folder.join("Album.foliq");
        let session = started(&target);
        let old = document("a", 1, b"one");
        assert_eq!(code(session.save(&old, Mode::Save, no_dialog)), "stale");
        let chosen = Ok(Some(target.clone()));
        assert_eq!(code(session.save(&old, Mode::SaveAs, || chosen)), "stale");
        assert_eq!(fs::read(&target).unwrap(), b"two");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn outside_changes_and_missing_files_are_not_overwritten() {
        let folder = folder("project-conflict");
        let target = folder.join("Album.foliq");
        let session = started(&target);
        let edit = document("a", 3, b"three");
        fs::write(&target, b"edited elsewhere").unwrap();
        assert_eq!(code(session.save(&edit, Mode::Save, no_dialog)), "changed");
        assert_eq!(fs::read(&target).unwrap(), b"edited elsewhere");
        fs::remove_file(&target).unwrap();
        assert_eq!(code(session.save(&edit, Mode::Save, no_dialog)), "missing");
        assert!(names(&folder).is_empty());
        // Choosing the file again in the dialog is explicit consent.
        session
            .save(&edit, Mode::SaveAs, || Ok(Some(target.clone())))
            .unwrap();
        fs::remove_dir_all(&folder).unwrap();
        assert_eq!(code(session.save(&edit, Mode::Save, no_dialog)), "missing");
    }

    #[test]
    fn another_or_released_project_must_choose_its_own_file() {
        let folder = folder("project-identity");
        let (first, second) = (folder.join("A.foliq"), folder.join("B.foliq"));
        let session = started(&first);
        session
            .save(&document("b", 1, b"other"), Mode::Save, || {
                Ok(Some(second.clone()))
            })
            .unwrap();
        assert_eq!(fs::read(&first).unwrap(), b"two");

        session.release().unwrap();
        // A reopened copy may carry the same ID and a lower revision.
        let copy = document("b", 1, b"copy");
        assert_eq!(
            session.save(&copy, Mode::Save, || Ok(None)),
            Ok(Outcome::Cancelled)
        );
        assert_eq!(fs::read(&second).unwrap(), b"other");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn simultaneous_saves_leave_the_newest_revision() {
        let folder = folder("project-parallel");
        let target = folder.join("Album.foliq");
        let session = started(&target);
        std::thread::scope(|scope| {
            for revision in 3..=20 {
                let session = &session;
                scope.spawn(move || {
                    let data = revision.to_string();
                    let result =
                        session.save(&document("a", revision, data.as_bytes()), Mode::Save, no_dialog);
                    assert!(result.is_ok() || code(result) == "stale");
                });
            }
        });
        assert_eq!(fs::read(&target).unwrap(), b"20");
        assert_eq!(names(&folder), ["Album.foliq"]);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_destination_survives_a_restart_until_released() {
        let folder = folder("project-restart");
        let (target, store) = (folder.join("Album.foliq"), folder.join("app/session.json"));
        let launch = || ProjectSession::open(store.clone());
        assert_eq!(launch().file("a"), None);
        launch()
            .save(&document("a", 2, b"two"), Mode::Save, || {
                Ok(Some(target.clone()))
            })
            .unwrap();

        let session = launch();
        assert_eq!(
            session.file("a"),
            Some(SavedFile {
                name: "Album.foliq".into(),
                revision: 2
            })
        );
        assert_eq!(session.file("b"), None);
        session
            .save(&document("a", 3, b"three"), Mode::Save, no_dialog)
            .unwrap();

        // A change made while Foliq was closed is still noticed.
        fs::write(&target, b"edited elsewhere").unwrap();
        let edit = document("a", 4, b"four");
        assert_eq!(code(launch().save(&edit, Mode::Save, no_dialog)), "changed");

        launch().release().unwrap();
        assert_eq!(launch().file("a"), None);
        fs::write(&store, b"{ damaged").unwrap();
        assert_eq!(launch().file("a"), None);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn an_opened_file_becomes_the_destination_only_when_adopted() {
        let folder = folder("project-open");
        let (current, other) = (folder.join("Current.foliq"), folder.join("Other.foliq"));
        fs::write(&other, b"other").unwrap();
        let session = started(&current);
        let before = session.lock().clone();

        assert_eq!(session.read(other.clone()).unwrap(), b"other");
        assert_eq!(*session.lock(), before);
        // An invalid file is never adopted, so the current project still saves.
        session
            .save(&document("a", 3, b"three"), Mode::Save, no_dialog)
            .unwrap();
        assert_eq!(fs::read(&current).unwrap(), b"three");

        // A copy with the same ID and a lower revision is still its own file.
        let file = session.adopt("a".into(), 1).unwrap();
        assert_eq!((file.name.as_str(), file.revision), ("Other.foliq", 1));
        assert_eq!(session.adopt("a".into(), 1), None);
        session
            .save(&document("a", 2, b"edited"), Mode::Save, no_dialog)
            .unwrap();
        assert_eq!(fs::read(&other).unwrap(), b"edited");
        assert_eq!(fs::read(&current).unwrap(), b"three");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_file_changed_after_opening_is_not_overwritten() {
        let folder = folder("project-open-changed");
        let target = folder.join("Album.foliq");
        fs::write(&target, b"opened").unwrap();
        let session = ProjectSession::default();
        session.read(target.clone()).unwrap();
        fs::write(&target, b"edited elsewhere").unwrap();
        session.adopt("a".into(), 1).unwrap();
        let edit = document("a", 2, b"two");
        assert_eq!(code(session.save(&edit, Mode::Save, no_dialog)), "changed");
        assert_eq!(fs::read(&target).unwrap(), b"edited elsewhere");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn unreadable_files_cannot_be_adopted() {
        let folder = folder("project-open-invalid");
        let (valid, empty, large) = (folder.join("a"), folder.join("b"), folder.join("c"));
        fs::write(&valid, b"valid").unwrap();
        fs::write(&empty, b"").unwrap();
        // Sparse: takes no real disk space.
        fs::File::create(&large)
            .unwrap()
            .set_len(SIZE_LIMIT + 1)
            .unwrap();
        for (path, expected) in [
            (empty, "invalid"),
            (large, "invalid"),
            (folder.join("gone"), "failed"),
        ] {
            let session = ProjectSession::default();
            session.read(valid.clone()).unwrap();
            assert_eq!(session.read(path).unwrap_err().code, expected);
            assert_eq!(session.adopt("a".into(), 1), None);
        }
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_save_succeeds_even_if_the_destination_cannot_be_remembered() {
        let folder = folder("project-forgetful");
        let target = folder.join("Album.foliq");
        fs::write(folder.join("blocked"), b"a file, not a folder").unwrap();
        let session = ProjectSession::open(folder.join("blocked/session.json"));
        session
            .save(&document("a", 2, b"two"), Mode::Save, || {
                Ok(Some(target.clone()))
            })
            .unwrap();
        session
            .save(&document("a", 3, b"three"), Mode::Save, no_dialog)
            .unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"three");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn suggested_names_stay_visible_and_inside_the_folder() {
        assert_eq!(safe_name("Aisyah & Amir – é.foliq"), "Aisyah & Amir – é.foliq");
        assert_eq!(safe_name("../a/b:c.foliq"), "-a-b-c.foliq");
        assert_eq!(safe_name(" .. "), "Untitled.foliq");
    }

    #[test]
    fn results_match_the_typescript_contract() {
        assert_eq!(
            serde_json::to_string(&Outcome::Saved { name: "A.foliq".into(), revision: 2 }).unwrap(),
            r#"{"status":"saved","name":"A.foliq","revision":2}"#
        );
        assert_eq!(serde_json::to_string(&Outcome::Cancelled).unwrap(), r#"{"status":"cancelled"}"#);
        assert_eq!(
            serde_json::to_string(&SaveError::new("stale", "m")).unwrap(),
            r#"{"code":"stale","message":"m"}"#
        );
    }
}
