//! Turns a project that contains its originals into a linked one.
//!
//! The originals are written to a new folder beside the new project file. The
//! old project file is never touched, and nothing that already exists on disk
//! is replaced. Until the new project is saved, cancelling removes exactly the
//! copies made here.

use crate::{
    photos::{Linked, Photos},
    project::{check_format, safe_name, SaveError},
    save::choose_target,
};
use percent_encoding::percent_decode_str;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};
use tauri::{
    ipc::{InvokeBody, Request},
    State, WebviewWindow,
};

#[derive(Default)]
pub struct Conversion(Mutex<Option<Job>>);

struct Job {
    target: PathBuf,
    folder: PathBuf,
    /// The copies made so far, with the IDs they are linked as.
    copies: Vec<(String, PathBuf)>,
}

/// Asks where to save the linked project and creates the folder for its
/// photographs. Returns the folder's name, or nothing if cancelled.
#[tauri::command]
pub async fn begin_conversion(
    window: WebviewWindow,
    conversion: State<'_, Conversion>,
    photos: State<'_, Photos>,
    name: String,
) -> Result<Option<String>, SaveError> {
    let target = choose_target(&window, &safe_name(&name))
        .map_err(|message| SaveError::new("failed", message))?;
    let Some(target) = target else {
        return Ok(None);
    };
    conversion.begin(target, &photos).map(Some)
}

/// Copies one original into the folder and links it.
#[tauri::command]
pub async fn convert_photo(
    conversion: State<'_, Conversion>,
    photos: State<'_, Photos>,
    request: Request<'_>,
) -> Result<Linked, SaveError> {
    let header = |name: &str| {
        let value = request.headers().get(name)?.to_str().ok()?;
        Some(percent_decode_str(value).decode_utf8().ok()?.into_owned())
    };
    let (InvokeBody::Raw(data), Some(id), Some(name)) =
        (request.body(), header("x-photo-id"), header("x-file-name"))
    else {
        return Err(SaveError::new("invalid", "The photo was not received correctly."));
    };
    conversion.copy(&id, &name, data, &photos)
}

/// Removes the copies of a conversion that was not completed.
#[tauri::command]
pub async fn cancel_conversion(
    conversion: State<'_, Conversion>,
    photos: State<'_, Photos>,
) -> Result<(), SaveError> {
    conversion.cancel(&photos);
    Ok(())
}

impl Conversion {
    fn lock(&self) -> MutexGuard<'_, Option<Job>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Where the linked project will be saved.
    pub(crate) fn target(&self) -> Option<PathBuf> {
        self.lock().as_ref().map(|job| job.target.clone())
    }

    /// The project is saved, so its photographs are no longer removed.
    pub(crate) fn finish(&self) {
        *self.lock() = None;
    }

    fn begin(&self, target: PathBuf, photos: &Photos) -> Result<String, SaveError> {
        self.cancel(photos);
        // Before copying anything, not only when the project is written.
        check_format(&target, true)?;
        let parent = target.parent().unwrap_or(Path::new("/"));
        let stem = target.file_stem().unwrap_or_default().to_string_lossy();
        let folder = unused(parent, &format!("{stem} Photos"), "", |path| fs::create_dir(path))
            .map(|(path, ())| path)
            .map_err(|error| SaveError::io(&error))?;
        let name = folder.file_name().unwrap_or_default().to_string_lossy().into();
        *self.lock() = Some(Job {
            target,
            folder,
            copies: Vec::new(),
        });
        Ok(name)
    }

    fn copy(&self, id: &str, name: &str, data: &[u8], photos: &Photos) -> Result<Linked, SaveError> {
        let mut job = self.lock();
        let job = job
            .as_mut()
            .ok_or_else(|| SaveError::new("invalid", "Choose where to save the project first."))?;
        let name = safe_name(name);
        let (stem, extension) = match name.rsplit_once('.') {
            Some((stem, extension)) if !stem.is_empty() => (stem, format!(".{extension}")),
            _ => (name.as_str(), String::new()),
        };
        let (path, mut file) = unused(&job.folder, stem, &extension, |path| {
            OpenOptions::new().write(true).create_new(true).open(path)
        })
        .map_err(|error| SaveError::io(&error))?;
        job.copies.push((id.into(), path.clone()));
        file.write_all(data)
            .and_then(|()| file.sync_all())
            .map_err(|error| SaveError::io(&error))?;
        drop(file);
        // Reads the copy back, so a bad write is noticed while the original
        // is still at hand.
        let linked = photos
            .link_new(id, &path)
            .map_err(|message| SaveError::new("failed", message))?;
        let sent: String = Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect();
        if linked.fingerprint != sent {
            return Err(SaveError::new(
                "failed",
                format!("{name} could not be copied correctly. Check the drive."),
            ));
        }
        Ok(linked)
    }

    fn cancel(&self, photos: &Photos) {
        let Some(job) = self.lock().take() else {
            return;
        };
        for (id, path) in job.copies {
            photos.unlink(&id);
            let _ = fs::remove_file(path);
        }
        // Fails, as it should, if anything else was put in the folder.
        let _ = fs::remove_dir(job.folder);
    }
}

/// Creates `stem` + `extension` in `folder`, or `stem 2` and so on when taken.
/// The file system decides what counts as the same name.
pub(crate) fn unused<T>(
    folder: &Path,
    stem: &str,
    extension: &str,
    create: impl Fn(&Path) -> io::Result<T>,
) -> io::Result<(PathBuf, T)> {
    // Leaves room for a number within the usual limit of 255 bytes.
    let extension = if extension.len() > 20 { "" } else { extension };
    let end = (0..=stem.len().min(200))
        .rev()
        .find(|end| stem.is_char_boundary(*end))
        .unwrap_or(0);
    let stem = &stem[..end];
    for number in 1..100_000 {
        let name = match number {
            1 => format!("{stem}{extension}"),
            _ => format!("{stem} {number}{extension}"),
        };
        let path = folder.join(name);
        match create(&path) {
            Ok(created) => {
                if let Ok(folder) = File::open(folder) {
                    let _ = folder.sync_all();
                }
                return Ok((path, created));
            }
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    Err(io::ErrorKind::AlreadyExists.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        linked::{decode, encode, kind, Kind},
        photos::Status,
        save::tests::{folder, names},
    };

    const OLD: &[u8] = include_bytes!("../../tests/fixtures/portable-v1.foliq");
    const JPEG: &[u8] = b"\xff\xd8\xff\xe0 a small photograph";

    fn sorted(folder: &Path) -> Vec<String> {
        let mut names = names(folder);
        names.sort();
        names
    }

    #[test]
    fn copies_beside_the_project_and_never_replaces_a_name() {
        let folder = folder("convert-copy");
        fs::create_dir(folder.join("Album Photos")).unwrap();
        fs::write(folder.join("Album Photos/mine.txt"), "mine").unwrap();
        let (conversion, photos) = (Conversion::default(), Photos::default());
        let target = folder.join("Album.foliq");
        assert_eq!(conversion.begin(target.clone(), &photos).unwrap(), "Album Photos 2");
        let mut assets = Vec::new();
        for (index, name) in ["DSC_1.jpg", "dsc_1.JPG", "../../é/x.jpg", ".hidden.jpg", "none"]
            .into_iter()
            .enumerate()
        {
            let (id, data) = (format!("v{index}"), [JPEG, name.as_bytes()].concat());
            let linked = conversion.copy(&id, name, &data, &photos).unwrap();
            assert_eq!(linked.bytes, data.len() as u64);
            assets.push(format!(
                r#"{{"version":"{id}","filename":"a","fingerprint":"{}"}}"#,
                linked.fingerprint
            ));
        }
        let made = sorted(&folder.join("Album Photos 2"));
        assert_eq!(made.len(), 5);
        assert!(made.iter().all(|name| !name.starts_with('.')), "{made:?}");
        assert_eq!(sorted(&folder), ["Album Photos", "Album Photos 2"]);

        let design = format!(r#"{{"assets":[{}]}}"#, assets.join(","));
        let data = encode(&design, &photos, &target).unwrap();
        conversion.finish();
        // Once saved, a late cancel removes nothing.
        conversion.cancel(&photos);
        assert_eq!(sorted(&folder.join("Album Photos 2")), made);
        // The whole album can move, because the links are relative.
        let moved = folder.join("Moved");
        fs::create_dir(&moved).unwrap();
        fs::rename(folder.join("Album Photos 2"), moved.join("Album Photos 2")).unwrap();
        let opened = decode(&data, &moved.join("Album.foliq")).unwrap();
        assert!(opened.photos.values().all(|status| *status == Status::Ready));
        assert_eq!(opened.photos.len(), 5);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn cancelling_removes_only_the_copies() {
        let folder = folder("convert-cancel");
        let (conversion, photos) = (Conversion::default(), Photos::default());
        let begin = || conversion.begin(folder.join("Album.foliq"), &photos).unwrap();
        begin();
        conversion.copy("v1", "a.jpg", JPEG, &photos).unwrap();
        assert!(conversion.copy("v2", "b.jpg", b"not a photo", &photos).is_err());
        conversion.cancel(&photos);
        assert!(sorted(&folder).is_empty());
        assert!(photos.get("v1").is_none());
        assert!(conversion.copy("v3", "c.jpg", JPEG, &photos).is_err());

        begin();
        conversion.copy("v1", "a.jpg", JPEG, &photos).unwrap();
        fs::write(folder.join("Album Photos/mine.jpg"), JPEG).unwrap();
        conversion.cancel(&photos);
        assert_eq!(names(&folder.join("Album Photos")), ["mine.jpg"]);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_old_project_file_is_refused_as_a_destination() {
        let folder = folder("convert-old");
        let old = folder.join("Old.foliq");
        fs::write(&old, OLD).unwrap();
        let (conversion, photos) = (Conversion::default(), Photos::default());
        assert!(conversion.begin(old.clone(), &photos).is_err());
        assert_eq!(names(&folder), ["Old.foliq"]);
        assert_eq!(kind(&fs::read(&old).unwrap()), Kind::Portable);
        assert_eq!(fs::read(&old).unwrap(), OLD);
        fs::remove_dir_all(folder).unwrap();
    }
}
