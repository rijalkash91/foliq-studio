use crate::{
    convert::Conversion,
    linked::{self, FormatError, Kind},
    photos::{Link, Photos, Status},
    recent::Recent,
    save::{choose_target, describe, write_atomic},
};
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    collections::BTreeMap,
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
    opened: Mutex<Option<OpenedFile>>,
    /// Remembers the destination between launches.
    store: Option<PathBuf>,
    pub(crate) recent: Recent,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
struct Destination {
    project_id: String,
    target: PathBuf,
    revision: u64,
    /// The file as Foliq last wrote it, to notice changes made elsewhere.
    stamp: Option<Stamp>,
    /// Whether the file links to its photographs or contains them. A file is
    /// never overwritten with the other format.
    #[serde(default)]
    linked: bool,
    /// Checksums of what Foliq wrote to a linked file. While a write is under
    /// way it also has the new contents, so that a crash right after the write
    /// does not look like a change made elsewhere.
    #[serde(default)]
    written: Vec<String>,
}
struct OpenedFile {
    target: PathBuf,
    stamp: Stamp,
    /// The photographs of a linked project. None for a portable one.
    links: Option<Vec<(String, Link)>>,
    written: Vec<String>,
}
/// A linked project as the webview receives it, without any path.
#[derive(Serialize)]
struct LinkedView {
    format: &'static str,
    project: Box<RawValue>,
    photos: BTreeMap<String, Status>,
}
type Stamp = (u64, SystemTime);

/// Matches the limit in `src/storage.ts`.
const SIZE_LIMIT: u64 = 500 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Save,
    SaveAs,
    /// Like `Save`, but does nothing rather than ask for a file.
    Auto,
}

struct Document<'a> {
    project_id: &'a str,
    revision: u64,
    /// The complete portable file, or only the design of a linked project.
    data: &'a [u8],
    /// Set for a linked project.
    photos: Option<&'a Photos>,
}
impl Document<'_> {
    /// Relative paths depend on where the file goes.
    fn contents(&self, target: &Path) -> Result<Cow<'_, [u8]>, SaveError> {
        let Some(photos) = self.photos else {
            return Ok(self.data.into());
        };
        let design = std::str::from_utf8(self.data).map_err(|_| invalid())?;
        match linked::encode(design, photos, target) {
            Ok(data) => Ok(data.into()),
            Err(FormatError::Unlinked(name)) => Err(SaveError::new(
                "failed",
                format!("{name} is no longer linked to a file. Refresh it, then save again."),
            )),
            Err(_) => Err(invalid()),
        }
    }
}
fn invalid() -> SaveError {
    SaveError::new("invalid", "The save request was not valid. Nothing was saved.")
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
    /// Whether the file links to its photographs, so that it can be autosaved.
    linked: bool,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct SaveError {
    code: &'static str,
    message: String,
}
impl SaveError {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
    pub(crate) fn io(error: &io::Error) -> Self {
        Self::new("failed", describe(error))
    }
}

/// Saves the project to its own file. Asks for a destination on the first save
/// and for `saveAs`; later saves write to the same file without a dialog.
/// `auto` never opens a dialog, and `convert` uses the destination from
/// `begin_conversion`.
#[tauri::command]
pub async fn save_project(
    window: WebviewWindow,
    session: State<'_, ProjectSession>,
    photos: State<'_, Photos>,
    conversion: State<'_, Conversion>,
    request: Request<'_>,
) -> Result<Outcome, SaveError> {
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
        Some("auto") => Mode::Auto,
        Some("convert") => {
            let target = conversion.target().ok_or_else(invalid)?;
            let document = Document {
                project_id: &project_id,
                revision,
                data,
                photos: Some(&photos),
            };
            let outcome = session.save(&document, Mode::SaveAs, || Ok(Some(target)))?;
            conversion.finish();
            return Ok(outcome);
        }
        _ => return Err(invalid()),
    };
    let photos = match header("x-project-format").as_deref() {
        Some("linked") => Some(&*photos),
        Some("portable") => None,
        _ => return Err(invalid()),
    };
    let document = Document {
        project_id: &project_id,
        revision,
        data,
        photos,
    };
    session.save(&document, mode, || {
        choose_target(&window, &safe_name(&name))
            .map_err(|message| SaveError::new("failed", message))
    })
}

/// Asks for a project file and returns its contents, or nothing if cancelled.
/// A portable project is returned as it is, a linked one as `LinkedView`.
/// The current project keeps its file and photographs until `adopt_project` is called.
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

/// Makes the file that was just opened the project's own file, and links its
/// photographs. Call only after its contents were validated and kept.
#[tauri::command]
pub fn adopt_project(
    session: State<'_, ProjectSession>,
    photos: State<'_, Photos>,
    id: String,
    revision: u64,
) -> Option<SavedFile> {
    session.adopt(id, revision, &photos)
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
            Ok(folder) => {
                let session = Self {
                    recent: Recent::open(folder.join("recent-projects.json")),
                    ..Self::open(folder.join("project-session.json"))
                };
                // The file from a version that did not keep a list yet.
                if let Some(current) = session.lock().as_ref() {
                    session.recent.add(&current.target);
                }
                session
            }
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
                linked: current.linked,
            })
    }

    pub(crate) fn target(&self, project_id: &str) -> Option<PathBuf> {
        self.lock()
            .as_ref()
            .filter(|current| current.project_id == project_id)
            .map(|current| current.target.clone())
    }

    pub(crate) fn read_recent(&self, id: &str) -> Result<Vec<u8>, SaveError> {
        let target = self.recent.find(id).ok_or_else(|| {
            SaveError::new("missing", "This project is no longer in the list.")
        })?;
        self.read(target)
    }

    fn lock(&self) -> MutexGuard<'_, Option<Destination>> {
        // The destination is replaced in one step, so it is valid even after a panic.
        self.current.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn read(&self, target: PathBuf) -> Result<Vec<u8>, SaveError> {
        let mut opened = self.opened.lock().unwrap_or_else(PoisonError::into_inner);
        *opened = None;
        let unreadable = |error: io::Error| match error.kind() {
            io::ErrorKind::NotFound => SaveError::new(
                "missing",
                "The project file was moved or deleted, or its drive is disconnected.",
            ),
            io::ErrorKind::PermissionDenied => SaveError::new(
                "failed",
                "Foliq does not have permission to read that file. Use Open project to choose it again.",
            ),
            _ => SaveError::new("failed", format!("The project could not be opened: {error}")),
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
        let (data, links, written) = match linked::kind(&data) {
            Kind::Portable => (data, None, Vec::new()),
            _ => {
                let found = linked::decode(&data, &target).map_err(|error| match error {
                    FormatError::Newer => SaveError::new(
                        "invalid",
                        "This project was made with a newer version of Foliq.",
                    ),
                    _ => SaveError::new(
                        "invalid",
                        "This file is damaged or is not a Foliq project.",
                    ),
                })?;
                let view = LinkedView {
                    format: "foliq-studio-opened",
                    project: found.project,
                    photos: found.photos,
                };
                let written = vec![checksum(&data)];
                let data = serde_json::to_vec(&view)
                    .map_err(|error| SaveError::new("failed", error.to_string()))?;
                (data, Some(found.links), written)
            }
        };
        *opened = Some(OpenedFile {
            target,
            stamp,
            links,
            written,
        });
        Ok(data)
    }

    fn adopt(&self, project_id: String, revision: u64, photos: &Photos) -> Option<SavedFile> {
        let opened = self
            .opened
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        let OpenedFile {
            target,
            stamp,
            links,
            written,
        } = opened?;
        let destination = Destination {
            project_id,
            target,
            revision,
            stamp: Some(stamp),
            linked: links.is_some(),
            written,
        };
        photos.replace(links.unwrap_or_default());
        let mut current = self.lock();
        if self.remember(&destination).is_err() {
            let _ = self.forget();
        }
        let file = SavedFile {
            name: file_name(&destination.target),
            revision,
            linked: destination.linked,
        };
        self.recent.add(&destination.target);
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
        let contents = document.contents(&target)?;
        let linked = document.photos.is_some();
        let written = if linked { vec![checksum(&contents)] } else { Vec::new() };
        if let Some(current) = current.as_ref().filter(|c| linked && c.target == target) {
            let mut ahead = current.clone();
            ahead.written.extend_from_slice(&written);
            // Without this only the crash protection is missing.
            let _ = self.remember(&ahead);
        }
        write_atomic(&target, &contents).map_err(|error| SaveError::io(&error))?;
        let destination = Destination {
            project_id: document.project_id.into(),
            stamp: stamp(&target).ok(),
            target,
            revision: document.revision,
            linked,
            written,
        };
        // The project itself is saved, so a failure here is not a failed save:
        // the next launch simply asks for the file again.
        if self.remember(&destination).is_err() {
            let _ = self.forget();
        }
        self.recent.add(&destination.target);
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
        if mode != Mode::SaveAs {
            let mut session = self.lock();
            let known = session
                .as_ref()
                .filter(|current| current.project_id == document.project_id)
                .filter(|current| current.linked == document.photos.is_some())
                .cloned();
            if let Some(current) = known {
                check_revision(&current, document)?;
                check_unchanged(&current)?;
                return self.write(&mut session, document, current.target);
            }
            if mode == Mode::Auto {
                return Ok(Outcome::Cancelled);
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
        check_format(&target, document.photos.is_some())?;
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

/// Projects from earlier versions contain the only copy of their photographs,
/// so a linked project must not replace one, even if the user agreed in the
/// save dialog. A file from a newer version is protected too.
pub(crate) fn check_format(target: &Path, linked: bool) -> Result<(), SaveError> {
    let data = match fs::read(target) {
        Ok(data) => data,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(SaveError::io(&error)),
    };
    let message = match (linked::kind(&data), linked) {
        (Kind::Portable, true) => {
            "That file is an older project that contains its photos. It was not replaced. Choose another name."
        }
        (Kind::Linked, false) | (Kind::Newer, _) => {
            "That file is a project in another format. It was not replaced. Choose another name."
        }
        _ => return Ok(()),
    };
    Err(SaveError::new("format", message))
}

fn check_unchanged(current: &Destination) -> Result<(), SaveError> {
    match stamp(&current.target) {
        Ok(found) if Some(found) == current.stamp => Ok(()),
        // Same contents with another date, for example after a cloud sync.
        Ok(found)
            if found.0 <= SIZE_LIMIT
                && !current.written.is_empty()
                && fs::read(&current.target)
                    .is_ok_and(|data| current.written.contains(&checksum(&data))) =>
        {
            Ok(())
        }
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

fn checksum(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

fn stamp(path: &Path) -> io::Result<Stamp> {
    let found = fs::metadata(path)?;
    Ok((found.len(), found.modified()?))
}

/// Keeps a suggested name inside the chosen folder and visible in Finder.
pub(crate) fn safe_name(name: &str) -> String {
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
    use std::fs::File;

    fn document<'a>(project_id: &'a str, revision: u64, data: &'a [u8]) -> Document<'a> {
        Document {
            project_id,
            revision,
            data,
            photos: None,
        }
    }
    const PORTABLE: &[u8] = br#"{"format":"foliq-studio-portable","version":1}"#;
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
                revision: 2,
                linked: false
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
        fs::write(&other, PORTABLE).unwrap();
        let session = started(&current);
        let before = session.lock().clone();

        assert_eq!(session.read(other.clone()).unwrap(), PORTABLE);
        assert_eq!(*session.lock(), before);
        // An invalid file is never adopted, so the current project still saves.
        session
            .save(&document("a", 3, b"three"), Mode::Save, no_dialog)
            .unwrap();
        assert_eq!(fs::read(&current).unwrap(), b"three");

        // A copy with the same ID and a lower revision is still its own file.
        let file = session.adopt("a".into(), 1, &Photos::default()).unwrap();
        assert_eq!((file.name.as_str(), file.revision), ("Other.foliq", 1));
        assert_eq!(session.adopt("a".into(), 1, &Photos::default()), None);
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
        fs::write(&target, PORTABLE).unwrap();
        let session = ProjectSession::default();
        session.read(target.clone()).unwrap();
        fs::write(&target, b"edited elsewhere").unwrap();
        session.adopt("a".into(), 1, &Photos::default()).unwrap();
        let edit = document("a", 2, b"two");
        assert_eq!(code(session.save(&edit, Mode::Save, no_dialog)), "changed");
        assert_eq!(fs::read(&target).unwrap(), b"edited elsewhere");
        fs::remove_dir_all(folder).unwrap();
    }

    /// A linked album with one photograph, saved as `Album.foliq`.
    fn linked_album(folder: &Path) -> (ProjectSession, Photos, String) {
        let photo = folder.join("DSC_0001.jpg");
        fs::write(&photo, b"\xff\xd8\xff\xe0 a small photograph").unwrap();
        let photos = Photos::default();
        let linked = photos.link("v1", &photo).unwrap();
        let design = format!(
            r#"{{"assets":[{{"version":"v1","filename":"DSC_0001.jpg","fingerprint":"{}"}}]}}"#,
            linked.fingerprint
        );
        let session = ProjectSession::default();
        let edit = Document {
            photos: Some(&photos),
            ..document("a", 1, design.as_bytes())
        };
        session
            .save(&edit, Mode::Save, || Ok(Some(folder.join("Album.foliq"))))
            .unwrap();
        (session, photos, design)
    }

    #[test]
    fn a_linked_project_opens_with_its_photographs_and_without_paths() {
        let folder = folder("project-linked");
        let (_, _, design) = linked_album(&folder);
        let target = folder.join("Album.foliq");
        let session = ProjectSession::default();
        let view = String::from_utf8(session.read(target.clone()).unwrap()).unwrap();
        assert!(view.contains(&design) && view.contains(r#""photos":{"v1":"ready"}"#));
        assert!(!view.contains(folder.to_str().unwrap()));

        // Nothing is linked until the project is adopted, and then only its own.
        let photos = Photos::default();
        photos.link("old", &folder.join("DSC_0001.jpg")).unwrap();
        session.adopt("a".into(), 1, &photos).unwrap();
        assert!(photos.get("v1").is_some() && photos.get("old").is_none());
        let edit = Document {
            photos: Some(&photos),
            ..document("a", 2, design.as_bytes())
        };
        session.save(&edit, Mode::Save, no_dialog).unwrap();
        assert_eq!(linked::kind(&fs::read(&target).unwrap()), Kind::Linked);
        let unlinked = Photos::default();
        let edit = Document {
            photos: Some(&unlinked),
            ..document("a", 3, design.as_bytes())
        };
        let before = fs::read(&target).unwrap();
        assert_eq!(code(session.save(&edit, Mode::Save, no_dialog)), "failed");
        assert_eq!(fs::read(&target).unwrap(), before);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn one_format_never_replaces_the_other() {
        let folder = folder("project-formats");
        let (session, photos, design) = linked_album(&folder);
        let (target, old) = (folder.join("Album.foliq"), folder.join("Old.foliq"));
        fs::write(&old, PORTABLE).unwrap();
        let linked = Document {
            photos: Some(&photos),
            ..document("a", 2, design.as_bytes())
        };
        let to_old = || Ok(Some(old.clone()));
        assert_eq!(code(session.save(&linked, Mode::SaveAs, to_old)), "format");
        assert_eq!(fs::read(&old).unwrap(), PORTABLE);
        // The first file is still the destination.
        session.save(&linked, Mode::Save, no_dialog).unwrap();

        // Saved in the other format, the same project asks for another file.
        let before = fs::read(&target).unwrap();
        let portable = document("a", 3, PORTABLE);
        let to_linked = || Ok(Some(target.clone()));
        assert_eq!(code(session.save(&portable, Mode::Save, to_linked)), "format");
        assert_eq!(fs::read(&target).unwrap(), before);
        session.save(&portable, Mode::Save, to_old).unwrap();
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn unreadable_files_cannot_be_adopted() {
        let folder = folder("project-open-invalid");
        let (valid, empty, large) = (folder.join("a"), folder.join("b"), folder.join("c"));
        fs::write(&valid, PORTABLE).unwrap();
        let unknown = folder.join("d");
        fs::write(&unknown, b"{\"format\":\"foliq-v6\",\"version\":6}").unwrap();
        fs::write(&empty, b"").unwrap();
        // Sparse: takes no real disk space.
        fs::File::create(&large)
            .unwrap()
            .set_len(SIZE_LIMIT + 1)
            .unwrap();
        for (path, expected) in [
            (empty, "invalid"),
            (large, "invalid"),
            (unknown, "invalid"),
            (folder.join("gone"), "missing"),
        ] {
            let session = ProjectSession::default();
            session.read(valid.clone()).unwrap();
            assert_eq!(session.read(path).unwrap_err().code, expected);
            assert_eq!(session.adopt("a".into(), 1, &Photos::default()), None);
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

    fn linked<'a>(revision: u64, data: &'a [u8], photos: &'a Photos) -> Document<'a> {
        Document {
            project_id: "a",
            revision,
            data,
            photos: Some(photos),
        }
    }
    const DESIGN: &[u8] = br#"{"assets":[]}"#;

    #[test]
    fn autosave_writes_only_to_the_known_file_and_never_asks() {
        let folder = folder("project-auto");
        let target = folder.join("Album.foliq");
        let photos = Photos::default();
        let session = ProjectSession::default();
        let auto = |revision| {
            session.save(&linked(revision, DESIGN, &photos), Mode::Auto, no_dialog)
        };
        assert_eq!(auto(2), Ok(Outcome::Cancelled));
        assert!(names(&folder).is_empty());
        session
            .save(&linked(2, DESIGN, &photos), Mode::Save, || Ok(Some(target.clone())))
            .unwrap();
        assert!(matches!(auto(3), Ok(Outcome::Saved { revision: 3, .. })));
        assert_eq!(code(auto(2)), "stale");

        // Another date alone is not a change, other contents are.
        let data = fs::read(&target).unwrap();
        let touch = |data: &[u8]| {
            fs::write(&target, data).unwrap();
            let later = SystemTime::now() + std::time::Duration::from_secs(60);
            File::options().write(true).open(&target).unwrap().set_modified(later).unwrap();
        };
        touch(&data);
        assert!(auto(4).is_ok());
        let edited = [data.as_slice(), b" "].concat();
        touch(&edited);
        assert_eq!(code(auto(5)), "changed");
        assert_eq!(fs::read(&target).unwrap(), edited);
        fs::remove_file(&target).unwrap();
        assert_eq!(code(auto(5)), "missing");
        assert!(names(&folder).is_empty());
        session.release().unwrap();
        assert_eq!(auto(6), Ok(Outcome::Cancelled));
        fs::remove_dir_all(folder).unwrap();
    }

    /// Not a test of its own: `a_killed_app_...` runs it and kills it.
    #[test]
    #[ignore]
    fn save_until_killed() {
        let Some(folder) = std::env::var_os("FOLIQ_KILL_TEST").map(PathBuf::from) else {
            return;
        };
        let photos = Photos::default();
        let session = ProjectSession::open(folder.join("session.json"));
        let first = session.file("a").map_or(1, |file| file.revision);
        for revision in first.. {
            let design = format!(r#"{{"assets":[],"n":{revision},"x":"{}"}}"#, "x".repeat(300_000));
            let document = linked(revision, design.as_bytes(), &photos);
            session
                .save(&document, Mode::Save, || Ok(Some(folder.join("Album.foliq"))))
                .unwrap();
        }
    }

    #[test]
    fn a_killed_app_leaves_a_whole_file_and_can_go_on_saving() {
        let folder = folder("project-killed");
        let target = folder.join("Album.foliq");
        let photos = Photos::default();
        for round in 0..12 {
            let mut child = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "project::tests::save_until_killed", "--ignored"])
                .env("FOLIQ_KILL_TEST", &folder)
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .unwrap();
            let started = std::time::Instant::now();
            while !(target.exists() && folder.join("session.json").exists()) {
                assert!(started.elapsed().as_secs() < 20, "nothing was saved");
                std::thread::sleep(std::time::Duration::from_millis(2));
            }
            std::thread::sleep(std::time::Duration::from_millis(60 + round * 7));
            child.kill().unwrap();
            // Killed, not ended by a refused save.
            assert_eq!(child.wait().unwrap().code(), None);

            let data = fs::read(&target).unwrap();
            assert!(linked::decode(&data, &target).is_ok());
            let session = ProjectSession::open(folder.join("session.json"));
            let revision = session.file("a").unwrap().revision + 1;
            let result = session.save(&linked(revision, DESIGN, &photos), Mode::Auto, no_dialog);
            assert!(matches!(result, Ok(Outcome::Saved { .. })), "{result:?}");
        }
        fs::remove_dir_all(folder).unwrap();
    }

    /// Needs a small disk: `FOLIQ_SMALL_DISK=/Volumes/... cargo test -- --ignored full_disk`.
    #[test]
    #[ignore]
    fn a_full_disk_keeps_the_last_saved_file() {
        let folder = PathBuf::from(std::env::var_os("FOLIQ_SMALL_DISK").unwrap());
        let target = folder.join("Album.foliq");
        let photos = Photos::default();
        let session = ProjectSession::default();
        session
            .save(&linked(1, DESIGN, &photos), Mode::Save, || Ok(Some(target.clone())))
            .unwrap();
        let before = fs::read(&target).unwrap();
        let filler = folder.join("filler");
        let mut file = File::create(&filler).unwrap();
        while io::Write::write_all(&mut file, &[1; 4096]).and_then(|()| file.sync_all()).is_ok() {}
        let large = format!(r#"{{"assets":[],"x":"{}"}}"#, "x".repeat(2_000_000));
        let auto = || session.save(&linked(2, large.as_bytes(), &photos), Mode::Auto, no_dialog);
        let error = auto().unwrap_err();
        assert!(error.message.contains("disk is full"), "{error:?}");
        assert_eq!(fs::read(&target).unwrap(), before);
        assert!(!names(&folder).iter().any(|name| name.ends_with(".part")));
        drop(file);
        fs::remove_file(filler).unwrap();
        assert!(auto().is_ok());
    }

    #[test]
    fn saved_and_opened_files_become_recent_and_can_be_opened_again() {
        let folder = folder("project-recent");
        let (saved, opened) = (folder.join("Saved.foliq"), folder.join("Opened.foliq"));
        fs::write(&opened, PORTABLE).unwrap();
        let photos = Photos::default();
        let session = ProjectSession::default();
        let id = |name: &str| {
            let hash = checksum(folder.join(name).as_os_str().as_encoded_bytes());
            hash[..24].to_string()
        };
        // Only looking at a file, or failing to save one, does not list it.
        session.read(opened.clone()).unwrap();
        let nowhere = folder.join("gone/Album.foliq");
        assert!(session
            .save(&document("a", 1, PORTABLE), Mode::Save, || Ok(Some(nowhere)))
            .is_err());
        assert_eq!(code_of(session.read_recent(&id("Opened.foliq"))), "missing");

        session.read(opened.clone()).unwrap();
        session.adopt("b".into(), 1, &photos).unwrap();
        session
            .save(&document("a", 1, PORTABLE), Mode::SaveAs, || Ok(Some(saved.clone())))
            .unwrap();
        assert_eq!(session.target("a"), Some(saved.clone()));
        assert_eq!(session.target("b"), None);

        // Opening from the list ends in the same place as the dialog.
        assert_eq!(session.read_recent(&id("Opened.foliq")).unwrap(), PORTABLE);
        assert_eq!(session.target("a"), Some(saved.clone()));
        session.adopt("b".into(), 1, &photos).unwrap();
        assert_eq!(session.target("b"), Some(opened));

        fs::remove_file(&saved).unwrap();
        assert_eq!(code_of(session.read_recent(&id("Saved.foliq"))), "missing");
        fs::remove_dir_all(folder).unwrap();
    }
    fn code_of(result: Result<Vec<u8>, SaveError>) -> &'static str {
        result.unwrap_err().code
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
        let file = SavedFile { name: "A.foliq".into(), revision: 2, linked: true };
        assert_eq!(
            serde_json::to_string(&file).unwrap(),
            r#"{"name":"A.foliq","revision":2,"linked":true}"#
        );
    }
}
