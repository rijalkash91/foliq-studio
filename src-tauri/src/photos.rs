//! Shows photographs straight from the photographer's own folders.
//!
//! Read-only: nothing here writes, moves or deletes a photograph. The webview
//! refers to a photograph by an ID and never learns or chooses its path. A file
//! that changed since it was linked is refused instead of shown silently.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::File,
    io::{self, Read, Seek},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::UNIX_EPOCH,
};
use tauri::{
    http::{header, Method, Request, Response, StatusCode},
    Manager, Runtime, UriSchemeContext, UriSchemeResponder,
};

pub const SCHEME: &str = "foliq-photo";
/// Matches the import limit in `src/storage.ts`.
const SIZE_LIMIT: u64 = 100 * 1024 * 1024;

#[derive(Default)]
pub struct Photos {
    links: Mutex<HashMap<String, Link>>,
    /// One file is read at a time, so many thumbnails cannot fill the memory.
    reading: Mutex<()>,
}

/// Where a photograph is expected and how to recognise it.
#[derive(Clone, Debug, PartialEq)]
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

impl Photos {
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
            filename: path
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default(),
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

    /// Takes over links from an opened project, found or not.
    pub fn restore(&self, links: impl IntoIterator<Item = (String, Link)>) {
        lock(&self.links).extend(links);
    }

    pub(crate) fn get(&self, id: &str) -> Option<Link> {
        lock(&self.links).get(id).cloned()
    }

    /// The bytes and media type of a linked photograph.
    fn read(&self, id: &str) -> Result<(Vec<u8>, &'static str), PhotoError> {
        let mut link = self.get(id).ok_or(PhotoError::Missing)?;
        let _turn = lock(&self.reading);
        let before = link.clone();
        let mut found = link.find()?;
        let mut data = Vec::with_capacity(found.bytes as usize);
        found.file.read_to_end(&mut data)?;
        if data.len() as u64 != link.bytes {
            return Err(PhotoError::Changed);
        }
        if link != before {
            // Remember where it was found, unless it was linked anew meanwhile.
            if let Some(current) = lock(&self.links).get_mut(id).filter(|c| **c == before) {
                *current = link;
            }
        }
        Ok((data, found.kind))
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

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Opens a photograph, judged by its contents and not by its name.
fn open(path: &Path) -> Result<Found, PhotoError> {
    // Checked before opening: opening a pipe would wait forever.
    let found = std::fs::metadata(path)?;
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

/// Answers `foliq-photo://localhost/<id>`. Needs `Photos` as managed state.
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
    let result = if request.method() == Method::GET {
        photos.read(id)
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
    use std::fs;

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
        assert_eq!(fs::read(&path).unwrap(), JPEG);
        assert_eq!(names(&folder), ["Aisyah é.jpg"]);
        fs::remove_dir_all(folder).unwrap();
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
