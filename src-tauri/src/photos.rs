//! Shows photographs straight from the photographer's own folders.
//!
//! Read-only: nothing here writes, moves or deletes a photograph. The webview
//! refers to a photograph by an ID and never learns or chooses its path. A file
//! that changed since it was linked is refused instead of shown silently.

use crate::save::write_atomic;
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    fs::{self, File},
    io::{self, Read, Seek},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex, MutexGuard, PoisonError,
    },
    time::UNIX_EPOCH,
};
use tauri::{
    http::{header, Method, Request, Response, StatusCode},
    ipc, AppHandle, Manager, Runtime, State, UriSchemeContext, UriSchemeResponder, WebviewWindow,
};
use tauri_plugin_dialog::DialogExt;

pub const SCHEME: &str = "foliq-photo";
/// Matches the import limit in `src/storage.ts`.
const SIZE_LIMIT: u64 = 100 * 1024 * 1024;
/// Photographs that are made smaller at the same time.
const REDUCING: usize = 3;
/// Bytes of small copies that are kept, a few thousand thumbnails.
const SMALL_LIMIT: usize = 96 * 1024 * 1024;

/// Small copies that were made before, the oldest first. Never on disk.
#[derive(Default)]
struct Small {
    copies: HashMap<(String, u32), Vec<u8>>,
    order: VecDeque<(String, u32)>,
    bytes: usize,
}
impl Small {
    fn keep(&mut self, key: (String, u32), data: Vec<u8>) {
        self.bytes += data.len();
        if let Some(old) = self.copies.insert(key.clone(), data) {
            self.bytes -= old.len();
        } else {
            self.order.push_back(key);
        }
        while self.bytes > SMALL_LIMIT {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            self.bytes -= self.copies.remove(&oldest).map_or(0, |data| data.len());
        }
    }
}

#[derive(Default)]
pub struct Photos {
    links: Mutex<HashMap<String, Link>>,
    /// One file is read at a time, so many thumbnails cannot fill the memory.
    reading: Mutex<()>,
    small: Mutex<Small>,
    /// The next of `REDUCING` places.
    reducing: [Mutex<()>; REDUCING],
    turn: AtomicUsize,
    /// Files the user just chose, until each is linked by its position.
    pub(crate) chosen: Mutex<Vec<PathBuf>>,
    /// What was last dropped on the window, until the webview asks for it.
    pub(crate) dropped: Mutex<Vec<PathBuf>>,
    /// Remembers the links between launches, for work that has no file yet.
    store: Option<PathBuf>,
}

/// Where a photograph is expected and how to recognise it.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct Link {
    /// Tried in order. The first is also what a relative path is made from.
    pub(crate) places: Vec<PathBuf>,
    pub(crate) fingerprint: String,
    pub(crate) bytes: u64,
    /// Milliseconds since 1970. A file with this time and size is trusted
    /// without reading it again; any other time means comparing fingerprints.
    pub(crate) modified: Option<u64>,
}

struct Found {
    file: File,
    path: PathBuf,
    kind: &'static str,
    bytes: u64,
    modified: u64,
}

/// What the webview may know about a linked photograph.
#[derive(Debug, PartialEq, Serialize)]
pub struct Linked {
    pub filename: String,
    pub bytes: u64,
    /// SHA-256, the same fingerprint that `importImage` calculates.
    pub fingerprint: String,
}

/// What the webview is told about a linked photograph on disk.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ready,
    Missing,
    Changed,
    /// Present, but macOS or the drive does not allow reading it.
    Unreadable,
}
impl From<Result<(), PhotoError>> for Status {
    fn from(result: Result<(), PhotoError>) -> Self {
        match result {
            Ok(()) => Self::Ready,
            Err(PhotoError::Missing) => Self::Missing,
            Err(PhotoError::Changed | PhotoError::Unsupported) => Self::Changed,
            Err(PhotoError::Unreadable(_)) => Self::Unreadable,
        }
    }
}

#[derive(Debug, PartialEq)]
pub enum PhotoError {
    /// The file is gone, or its drive is disconnected.
    Missing,
    /// The file is not the one that was linked.
    Changed,
    /// Not a JPEG, PNG or WebP photograph within the size limit.
    Unsupported,
    Unreadable(String),
}
impl From<io::Error> for PhotoError {
    fn from(error: io::Error) -> Self {
        match error.kind() {
            io::ErrorKind::NotFound | io::ErrorKind::NotADirectory => Self::Missing,
            _ => Self::Unreadable(error.to_string()),
        }
    }
}

impl PhotoError {
    fn describe(&self, path: &Path) -> String {
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        match self {
            Self::Missing => format!("{name}: the file is no longer there."),
            Self::Changed => format!("{name}: the file is still being written. Try again."),
            Self::Unsupported => format!("{name}: use a JPEG, PNG or WebP smaller than 100 MB."),
            Self::Unreadable(reason) => format!("{name}: the file could not be read. {reason}"),
        }
    }
}

/// Asks for photographs and returns their file names. Nothing is linked yet.
#[tauri::command]
pub async fn choose_photos(
    window: WebviewWindow,
    photos: State<'_, Photos>,
    multiple: bool,
) -> Result<Vec<String>, String> {
    let dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Photos", &["jpg", "jpeg", "png", "webp"]);
    let files = if multiple {
        dialog.blocking_pick_files().unwrap_or_default()
    } else {
        dialog.blocking_pick_file().into_iter().collect()
    };
    let paths = files
        .into_iter()
        .map(|file| file.into_path().map_err(|error| error.to_string()))
        .collect::<Result<Vec<_>, _>>()?;
    let names = paths.iter().map(|path| file_name(path)).collect();
    *lock(&photos.chosen) = paths;
    Ok(names)
}

/// Links one of the files from `choose_photos` or `take_dropped` as `id`.
#[tauri::command]
pub async fn link_photo(
    photos: State<'_, Photos>,
    index: usize,
    id: String,
) -> Result<Linked, String> {
    let path = lock(&photos.chosen).get(index).cloned();
    photos.link_new(&id, &path.ok_or("Choose the photo again.")?)
}

/// Links the file that is now in the place of the photograph `from` as `id`.
#[tauri::command]
pub async fn refresh_photo(
    photos: State<'_, Photos>,
    from: String,
    id: String,
) -> Result<Linked, String> {
    photos.refresh(&from, &id)
}

/// Stores the links, so that unsaved work still has its photographs after a
/// restart.
#[tauri::command]
pub async fn remember_photos(photos: State<'_, Photos>) -> Result<(), String> {
    photos
        .remember()
        .map_err(|error| format!("The photos could not be linked: {error}"))
}

/// Looks for photographs on disk. IDs that are not linked are left out.
/// `forget_others` drops links that no open work refers to.
#[tauri::command]
pub async fn check_photos(
    photos: State<'_, Photos>,
    ids: Vec<String>,
    forget_others: bool,
) -> Result<BTreeMap<String, Status>, String> {
    if forget_others {
        photos.keep_only(&ids);
    }
    Ok(photos.check(ids))
}

/// The bytes of a linked photograph, for a backup that contains originals, or
/// only the first `limit` bytes for what it says about itself.
#[tauri::command]
pub async fn read_photo(
    photos: State<'_, Photos>,
    id: String,
    limit: Option<u64>,
) -> Result<ipc::Response, String> {
    let data = match limit {
        Some(limit) => photos.start(&id, limit),
        None => photos.read(&id).map(|(data, _)| data),
    };
    match data {
        Ok(data) => Ok(ipc::Response::new(data)),
        Err(_) => Err("An original is missing or has changed. See Preflight.".into()),
    }
}

impl Photos {
    pub fn load(app: &AppHandle) -> Self {
        match app.path().app_data_dir() {
            Ok(folder) => Self::open(folder.join("photo-links.json")),
            Err(_) => Self::default(),
        }
    }

    /// Without a readable record the photographs are shown as missing.
    fn open(store: PathBuf) -> Self {
        let links = fs::read(&store)
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        Self {
            links: Mutex::new(links),
            store: Some(store),
            ..Self::default()
        }
    }

    fn remember(&self) -> io::Result<()> {
        let Some(store) = &self.store else {
            return Ok(());
        };
        if let Some(folder) = store.parent() {
            fs::create_dir_all(folder)?;
        }
        // Held while writing, so an older set never replaces a newer one.
        let links = lock(&self.links);
        write_atomic(store, &serde_json::to_vec(&*links)?)
    }

    /// Makes the photographs of the project that was just opened the only ones.
    pub(crate) fn replace(&self, links: Vec<(String, Link)>) {
        *lock(&self.links) = links.into_iter().collect();
        if self.remember().is_err() {
            // Links of the previous project must not be used for this one.
            if let Some(store) = &self.store {
                let _ = fs::remove_file(store);
            }
        }
    }

    fn keep_only(&self, ids: &[String]) {
        let ids: HashSet<_> = ids.iter().collect();
        lock(&self.links).retain(|id, _| ids.contains(id));
    }

    fn check(&self, ids: Vec<String>) -> BTreeMap<String, Status> {
        ids.into_iter()
            .filter_map(|id| {
                self.get(&id)?;
                let status = self.find(&id).map(|_| ()).into();
                Some((id, status))
            })
            .collect()
    }

    pub(crate) fn link_new(&self, id: &str, path: &Path) -> Result<Linked, String> {
        if id.is_empty() || self.get(id).is_some() {
            return Err("The photo could not be linked.".into());
        }
        self.link(id, path).map_err(|error| error.describe(path))
    }

    pub(crate) fn unlink(&self, id: &str) {
        lock(&self.links).remove(id);
    }

    fn refresh(&self, from: &str, id: &str) -> Result<Linked, String> {
        let link = self.get(from).ok_or("Choose the photo again.")?;
        let place = link.places.iter().find(|path| path.exists());
        self.link_new(id, place.ok_or("The photo is missing.")?)
    }

    /// Finds a linked photograph and remembers where.
    fn find(&self, id: &str) -> Result<Found, PhotoError> {
        let before = self.get(id).ok_or(PhotoError::Missing)?;
        let mut link = before.clone();
        let found = link.find()?;
        if link != before {
            // Unless it was linked anew meanwhile.
            if let Some(current) = lock(&self.links).get_mut(id).filter(|c| **c == before) {
                *current = link;
            }
        }
        Ok(found)
    }

    /// Links a file the user chose. `id` must be unique to this exact version.
    pub fn link(&self, id: &str, path: &Path) -> Result<Linked, PhotoError> {
        let mut found = open(path)?;
        let fingerprint = fingerprint(&mut found.file)?;
        // A file still being written would get a fingerprint of half its bytes.
        let after = open(path)?;
        if (after.bytes, after.modified) != (found.bytes, found.modified) {
            return Err(PhotoError::Changed);
        }
        let linked = Linked {
            filename: file_name(path),
            bytes: found.bytes,
            fingerprint: fingerprint.clone(),
        };
        let link = Link {
            places: vec![path.into()],
            fingerprint,
            bytes: found.bytes,
            modified: Some(found.modified),
        };
        lock(&self.links).insert(id.into(), link);
        Ok(linked)
    }

    pub(crate) fn get(&self, id: &str) -> Option<Link> {
        lock(&self.links).get(id).cloned()
    }

    fn start(&self, id: &str, limit: u64) -> Result<Vec<u8>, PhotoError> {
        let mut data = Vec::new();
        self.find(id)?.file.take(limit).read_to_end(&mut data)?;
        Ok(data)
    }

    /// The bytes and media type of a linked photograph.
    fn read(&self, id: &str) -> Result<(Vec<u8>, &'static str), PhotoError> {
        let _turn = lock(&self.reading);
        let mut found = self.find(id)?;
        let mut data = Vec::with_capacity(found.bytes as usize);
        found.file.read_to_end(&mut data)?;
        if data.len() as u64 != found.bytes {
            return Err(PhotoError::Changed);
        }
        Ok((data, found.kind))
    }

    /// Like `read`, but a JPEG has at most `longest` pixels along its longer
    /// side. Only for thumbnails. The photograph on disk is checked every time,
    /// so one that changed is refused here too.
    fn read_small(&self, id: &str, longest: u32) -> Result<(Vec<u8>, &'static str), PhotoError> {
        self.find(id)?;
        let key = (id.to_owned(), longest);
        if let Some(data) = lock(&self.small).copies.get(&key) {
            return Ok((data.clone(), "image/jpeg"));
        }
        let place = self.turn.fetch_add(1, Ordering::Relaxed) % REDUCING;
        let _turn = lock(&self.reducing[place]);
        let (data, kind) = self.read(id)?;
        if kind != "image/jpeg" {
            return Ok((data, kind));
        }
        #[cfg(target_os = "macos")]
        if let Some(small) = crate::reduce::reduce(&data, longest) {
            lock(&self.small).keep(key, small.clone());
            return Ok((small, kind));
        }
        Ok((data, kind))
    }
}

impl Link {
    /// Finds the exact photograph and remembers where. A different photograph
    /// in its place is never accepted, whatever its name.
    fn find(&mut self) -> Result<Found, PhotoError> {
        let mut problem = PhotoError::Missing;
        for path in &self.places {
            let result = open(path).and_then(|mut found| {
                let same = found.bytes == self.bytes
                    && (self.modified == Some(found.modified)
                        || fingerprint(&mut found.file)? == self.fingerprint);
                if same { Ok(found) } else { Err(PhotoError::Changed) }
            });
            match result {
                Ok(found) => {
                    self.places = vec![found.path.clone()];
                    self.modified = Some(found.modified);
                    return Ok(found);
                }
                Err(PhotoError::Missing) => {}
                // Something else is there now, so this is not the same photograph.
                Err(PhotoError::Unsupported) => problem = PhotoError::Changed,
                Err(error) if problem == PhotoError::Missing => problem = error,
                Err(_) => {}
            }
        }
        Err(problem)
    }

    pub(crate) fn check(&mut self) -> Result<(), PhotoError> {
        self.find().map(|_| ())
    }
}

/// SHA-256 of the whole file, which is left at its start.
fn fingerprint(file: &mut File) -> io::Result<String> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 1 << 20];
    loop {
        match file.read(&mut buffer)? {
            0 => break,
            count => hash.update(&buffer[..count]),
        }
    }
    file.rewind()?;
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

pub(crate) fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Opens a photograph, judged by its contents and not by its name.
fn open(path: &Path) -> Result<Found, PhotoError> {
    // Checked before opening: opening a pipe would wait forever.
    let found = fs::metadata(path)?;
    if !found.is_file() || found.len() > SIZE_LIMIT {
        return Err(PhotoError::Unsupported);
    }
    let mut file = File::open(path)?;
    let mut start = [0; 12];
    let kind = match file.read_exact(&mut start) {
        Ok(()) if start.starts_with(&[0xff, 0xd8, 0xff]) => "image/jpeg",
        Ok(()) if start.starts_with(b"\x89PNG\r\n\x1a\n") => "image/png",
        Ok(()) if start.starts_with(b"RIFF") && start.ends_with(b"WEBP") => "image/webp",
        Err(error) if error.kind() != io::ErrorKind::UnexpectedEof => return Err(error.into()),
        _ => return Err(PhotoError::Unsupported),
    };
    file.rewind()?;
    let modified = found
        .modified()?
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as u64);
    Ok(Found {
        file,
        path: path.into(),
        kind,
        bytes: found.len(),
        modified,
    })
}

/// Answers `foliq-photo://localhost/<id>`, with `?small` or `?medium` for a
/// thumbnail. Needs `Photos` as managed state.
pub fn respond<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        responder.respond(answer(&app.state::<Photos>(), &request));
    });
}

fn answer(photos: &Photos, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let id = request.uri().path().trim_start_matches('/');
    let id = percent_decode_str(id).decode_utf8_lossy();
    let result = if request.method() == Method::GET {
        match request.uri().query() {
            Some("small") => photos.read_small(&id, 640),
            Some("medium") => photos.read_small(&id, 1400),
            _ => photos.read(&id),
        }
    } else {
        Err(PhotoError::Unsupported)
    };
    let (status, kind, data) = match result {
        Ok((data, kind)) => (StatusCode::OK, kind, data),
        Err(PhotoError::Missing) => (StatusCode::NOT_FOUND, "text/plain", vec![]),
        Err(PhotoError::Changed) => (StatusCode::CONFLICT, "text/plain", vec![]),
        Err(_) => (StatusCode::UNPROCESSABLE_ENTITY, "text/plain", vec![]),
    };
    let mut response = Response::new(data);
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, header::HeaderValue::from_static(kind));
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    // Without this WebKit shows the photograph but refuses to export a canvas
    // that contains it. Only the app's own page is allowed.
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        header::HeaderValue::from_static(ORIGIN),
    );
    response
}
#[cfg(any(target_os = "windows", target_os = "android"))]
const ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(any(target_os = "windows", target_os = "android")))]
const ORIGIN: &str = "tauri://localhost";

#[cfg(test)]
mod tests {
    use super::*;
    use crate::save::tests::{folder, names};

    const JPEG: &[u8] = b"\xff\xd8\xff\xe0 a small photograph";

    fn get(photos: &Photos, path: &str) -> Response<Vec<u8>> {
        let uri = format!("{SCHEME}://localhost/{path}");
        answer(photos, &Request::get(uri).body(vec![]).unwrap())
    }

    #[test]
    fn serves_the_exact_bytes_and_leaves_the_folder_alone() {
        let folder = folder("photo-serve");
        let path = folder.join("Aisyah é.jpg");
        fs::write(&path, JPEG).unwrap();
        let photos = Photos::default();
        let linked = photos.link("v1", &path).unwrap();
        assert_eq!(linked.filename, "Aisyah é.jpg");
        assert_eq!(linked.bytes, JPEG.len() as u64);
        let expected: String = Sha256::digest(JPEG)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(linked.fingerprint, expected);
        let response = get(&photos, "v1");
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers()[header::CONTENT_TYPE], "image/jpeg");
        assert_eq!(response.body(), JPEG);
        assert_eq!(photos.start("v1", 3).unwrap(), JPEG[..3]);
        assert_eq!(photos.start("v1", 1 << 20).unwrap(), JPEG);
        assert_eq!(fs::read(&path).unwrap(), JPEG);
        assert_eq!(names(&folder), ["Aisyah é.jpg"]);
        fs::remove_dir_all(folder).unwrap();
    }

    /// Width and height as the first frame header of a JPEG states them.
    #[cfg(target_os = "macos")]
    fn pixels(jpeg: &[u8]) -> (usize, usize) {
        let number = |at: usize| usize::from(jpeg[at]) << 8 | usize::from(jpeg[at + 1]);
        let mut at = 2;
        while !matches!(jpeg[at + 1], 0xc0..=0xc2) {
            at += 2 + number(at + 2);
        }
        (number(at + 7), number(at + 5))
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn thumbnails_are_small_and_upright_and_the_photograph_stays_as_it_is() {
        let folder = folder("photo-small");
        let path = folder.join("a.jpg");
        let photo = include_bytes!("../../public/demo/the-table.jpg");
        // The same photograph, said to lie on its side.
        let exif = b"\xff\xe1\x00\x22Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0";
        let turned = [&photo[..2], exif, &photo[2..]].concat();
        let photos = Photos::default();
        fs::write(&path, photo).unwrap();
        photos.link("v1", &path).unwrap();
        let (width, height) = pixels(photo);
        assert_ne!(width, height);
        for (query, longest) in [("small", 640), ("medium", 1400)] {
            // Also from the copy that was kept.
            for _ in 0..2 {
                let response = get(&photos, &format!("v1?{query}"));
                assert_eq!(response.status(), StatusCode::OK);
                let (w, h) = pixels(response.body());
                assert_eq!(w.max(h), longest);
                assert!((w as f64 / h as f64 - width as f64 / height as f64).abs() < 0.01);
            }
        }
        assert_eq!(get(&photos, "v1").body(), photo);
        assert_eq!(photos.read("v1").unwrap().0, photo);

        fs::write(&path, &turned).unwrap();
        // Not even a copy that was made before.
        let response = get(&photos, "v1?small");
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert!(response.body().is_empty());
        photos.link("v2", &path).unwrap();
        let (w, h) = pixels(get(&photos, "v2?small").body());
        assert_eq!(w > h, height > width);
        assert_eq!(fs::read(&path).unwrap(), turned);

        // What macOS cannot make smaller is shown as it is.
        fs::write(&path, JPEG).unwrap();
        photos.link("v3", &path).unwrap();
        assert_eq!(get(&photos, "v3?small").body(), JPEG);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn small_copies_make_room_for_newer_ones() {
        let mut small = Small::default();
        let key = |n: usize| (n.to_string(), 640);
        for n in 0..5 {
            small.keep(key(n), vec![0; SMALL_LIMIT / 4]);
        }
        small.keep(key(4), vec![0; 10]);
        assert!(!small.copies.contains_key(&key(0)) && small.copies.contains_key(&key(1)));
        assert_eq!(small.bytes, SMALL_LIMIT / 4 * 3 + 10);
        assert_eq!(small.order.len(), 4);
    }

    #[test]
    fn a_missing_or_changed_photograph_is_refused_and_can_return() {
        let folder = folder("photo-missing");
        let (path, away) = (folder.join("a.jpg"), folder.join("away.jpg"));
        fs::write(&path, JPEG).unwrap();
        let photos = Photos::default();
        photos.link("v1", &path).unwrap();
        fs::rename(&path, &away).unwrap();
        assert_eq!(get(&photos, "v1").status(), StatusCode::NOT_FOUND);
        fs::rename(&away, &path).unwrap();
        assert_eq!(get(&photos, "v1").status(), StatusCode::OK);
        fs::write(&path, [JPEG, b" retouched"].concat()).unwrap();
        let response = get(&photos, "v1");
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert!(response.body().is_empty());
        photos.link("v2", &path).unwrap();
        assert_eq!(get(&photos, "v2").status(), StatusCode::OK);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_new_date_alone_is_not_a_change_but_new_contents_are() {
        let folder = folder("photo-date");
        let path = folder.join("a.jpg");
        fs::write(&path, JPEG).unwrap();
        let photos = Photos::default();
        photos.link("v1", &path).unwrap();
        let later = |seconds| std::time::SystemTime::now() + std::time::Duration::from_secs(seconds);
        let date = |seconds| {
            let file = File::options().write(true).open(&path).unwrap();
            file.set_modified(later(seconds)).unwrap();
        };
        date(60);
        assert_eq!(get(&photos, "v1").status(), StatusCode::OK);
        let mut other = JPEG.to_vec();
        *other.last_mut().unwrap() ^= 1;
        fs::write(&path, other).unwrap();
        date(120);
        assert_eq!(get(&photos, "v1").status(), StatusCode::CONFLICT);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn links_survive_a_restart_until_no_work_needs_them() {
        let folder = folder("photo-restart");
        let (path, store) = (folder.join("a.jpg"), folder.join("data/links.json"));
        fs::write(&path, JPEG).unwrap();
        let photos = Photos::open(store.clone());
        for id in ["v 1", "v2"] {
            photos.link_new(id, &path).unwrap();
        }
        // An ID in use never starts to mean another photograph.
        assert!(photos.link_new("v2", &path).is_err());
        photos.remember().unwrap();

        let photos = Photos::open(store.clone());
        assert_eq!(get(&photos, "v%201").body(), JPEG);
        photos.keep_only(&["v2".into()]);
        let found = photos.check(vec!["v 1".into(), "v2".into(), "unknown".into()]);
        assert_eq!(found, BTreeMap::from([("v2".into(), Status::Ready)]));
        photos.replace(vec![]);
        assert!(Photos::open(store.clone()).get("v2").is_none());
        fs::write(&store, "damaged").unwrap();
        assert!(Photos::open(store).get("v2").is_none());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn refreshing_links_the_new_file_and_keeps_the_old_version_apart() {
        let folder = folder("photo-refresh");
        let path = folder.join("a.jpg");
        fs::write(&path, JPEG).unwrap();
        let photos = Photos::default();
        photos.link("v1", &path).unwrap();
        fs::write(&path, [JPEG, b" retouched"].concat()).unwrap();
        photos.refresh("v1", "v2").unwrap();
        let found = photos.check(vec!["v1".into(), "v2".into()]);
        assert_eq!(found["v1"], Status::Changed);
        assert_eq!(found["v2"], Status::Ready);
        fs::remove_file(&path).unwrap();
        assert!(photos.refresh("v2", "v3").is_err());
        assert_eq!(photos.check(vec!["v2".into()])["v2"], Status::Missing);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_linked_photographs_can_be_requested() {
        let folder = folder("photo-refuse");
        let photo = folder.join("a.jpg");
        fs::write(&photo, JPEG).unwrap();
        let photos = Photos::default();
        let absolute = photo.to_string_lossy().into_owned();
        for path in ["", "v1", "..%2Fa.jpg", &absolute, "etc/passwd"] {
            assert_eq!(get(&photos, path).status(), StatusCode::NOT_FOUND);
        }
        photos.link("v1", &photo).unwrap();
        let post = Request::post(format!("{SCHEME}://localhost/v1"))
            .body(vec![])
            .unwrap();
        assert_ne!(answer(&photos, &post).status(), StatusCode::OK);

        let text = folder.join("secret.jpg");
        fs::write(&text, b"not a photograph at all").unwrap();
        let large = folder.join("large.jpg");
        let file = File::create(&large).unwrap();
        file.set_len(SIZE_LIMIT + 1).unwrap();
        for path in [text, large, folder.clone()] {
            assert_eq!(photos.link("bad", &path), Err(PhotoError::Unsupported));
        }
        assert_eq!(
            photos.link("bad", &folder.join("gone.jpg")),
            Err(PhotoError::Missing)
        );
        assert_eq!(get(&photos, "bad").status(), StatusCode::NOT_FOUND);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn photographs_with_the_same_name_stay_separate() {
        let folder = folder("photo-names");
        let photos = Photos::default();
        for (id, data) in [("a", b"one"), ("b", b"two")] {
            let path = folder.join(id).join("DSC_0001.jpg");
            fs::create_dir(folder.join(id)).unwrap();
            fs::write(&path, [JPEG, data].concat()).unwrap();
            photos.link(id, &path).unwrap();
        }
        assert!(get(&photos, "a").body().ends_with(b"one"));
        assert!(get(&photos, "b").body().ends_with(b"two"));
        fs::remove_dir_all(folder).unwrap();
    }
}
