//! Writes the pages of a print export into a new folder.
//!
//! The folder is called “… (unfinished)” until every page is on disk and was
//! read back. Then it gets its own name in one step, so a folder without that
//! note is always complete. Nothing that already exists is ever replaced.

use crate::{
    convert::unused,
    project::safe_name,
    save::describe,
};
use percent_encoding::percent_decode_str;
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
use tauri_plugin_dialog::DialogExt;

const UNFINISHED: &str = " (unfinished)";

#[derive(Default)]
pub struct Export(Mutex<Option<Job>>);

struct Job {
    name: String,
    folder: PathBuf,
    /// What was written so far, with its size.
    files: Vec<(PathBuf, u64)>,
}

/// Asks in which folder the export goes. Returns `false` when cancelled.
#[tauri::command]
pub async fn begin_export(
    window: WebviewWindow,
    export: State<'_, Export>,
    name: String,
) -> Result<bool, String> {
    let Some(parent) = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Choose where the export folder goes")
        .blocking_pick_folder()
    else {
        return Ok(false);
    };
    let parent = parent.into_path().map_err(|error| error.to_string())?;
    export.begin(&parent, &name).map_err(|error| describe(&error))?;
    Ok(true)
}

/// Writes one file of the export and reads it back.
#[tauri::command]
pub async fn export_page(export: State<'_, Export>, request: Request<'_>) -> Result<(), String> {
    let name = request
        .headers()
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| percent_decode_str(value).decode_utf8().ok());
    let (InvokeBody::Raw(data), Some(name)) = (request.body(), name) else {
        return Err("A page was not received correctly. Nothing was saved.".into());
    };
    export.write(&name, data).map_err(|error| describe(&error))
}

/// Gives the complete folder its name, and returns that.
#[tauri::command]
pub async fn finish_export(export: State<'_, Export>, files: usize) -> Result<String, String> {
    export.finish(files).map_err(|error| describe(&error))
}

/// Removes exactly the files that were written for an unfinished export.
#[tauri::command]
pub async fn cancel_export(export: State<'_, Export>) -> Result<(), String> {
    export.cancel();
    Ok(())
}

impl Export {
    fn lock(&self) -> MutexGuard<'_, Option<Job>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn begin(&self, parent: &Path, name: &str) -> io::Result<()> {
        self.cancel();
        let name = safe_name(name);
        let (folder, ()) = unused(parent, &format!("{name}{UNFINISHED}"), "", |path| {
            fs::create_dir(path)
        })?;
        *self.lock() = Some(Job {
            name,
            folder,
            files: Vec::new(),
        });
        Ok(())
    }

    fn write(&self, name: &str, data: &[u8]) -> io::Result<()> {
        let mut job = self.lock();
        let job = job.as_mut().ok_or(io::ErrorKind::NotFound)?;
        let path = job.folder.join(safe_name(name));
        let mut file = OpenOptions::new().write(true).create_new(true).open(&path)?;
        job.files.push((path.clone(), data.len() as u64));
        file.write_all(data)?;
        file.sync_all()?;
        drop(file);
        if fs::read(&path)? != data {
            return Err(io::Error::other("a page was not written correctly. Check the drive."));
        }
        Ok(())
    }

    fn finish(&self, files: usize) -> io::Result<String> {
        let mut slot = self.lock();
        let job = slot.as_ref().ok_or(io::ErrorKind::NotFound)?;
        let complete = job.files.len() == files
            && job
                .files
                .iter()
                .all(|(path, size)| fs::metadata(path).is_ok_and(|found| found.len() == *size));
        if !complete {
            return Err(io::Error::other("some pages are no longer there."));
        }
        let parent = job.folder.parent().ok_or(io::ErrorKind::InvalidInput)?;
        // An empty folder takes the name first; renaming over it is one step.
        let (target, ()) = unused(parent, &job.name, "", |path| fs::create_dir(path))?;
        if let Err(error) = fs::rename(&job.folder, &target) {
            let _ = fs::remove_dir(&target);
            return Err(error);
        }
        if let Ok(parent) = File::open(parent) {
            let _ = parent.sync_all();
        }
        *slot = None;
        Ok(target.file_name().unwrap_or_default().to_string_lossy().into())
    }

    fn cancel(&self) {
        let Some(job) = self.lock().take() else {
            return;
        };
        for (path, _) in job.files {
            let _ = fs::remove_file(path);
        }
        // Fails, as it should, if anything else was put in the folder.
        let _ = fs::remove_dir(job.folder);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::save::tests::{folder, names};

    #[test]
    fn only_a_complete_export_gets_its_name() {
        let parent = folder("export-complete");
        let export = Export::default();
        export.begin(&parent, "Album R3").unwrap();
        assert_eq!(names(&parent), ["Album R3 (unfinished)"]);
        export.write("001.jpg", b"one").unwrap();
        export.write("002.jpg", b"two").unwrap();
        // Two are there and three were made.
        assert!(export.finish(3).is_err());
        assert_eq!(names(&parent), ["Album R3 (unfinished)"]);
        assert_eq!(export.finish(2).unwrap(), "Album R3");
        assert_eq!(names(&parent), ["Album R3"]);
        assert_eq!(fs::read(parent.join("Album R3/002.jpg")).unwrap(), b"two");
        // It is done: cancelling now removes nothing.
        export.cancel();
        assert_eq!(names(&parent.join("Album R3")).len(), 2);
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn an_earlier_export_is_never_replaced() {
        let parent = folder("export-again");
        // Even an empty folder of that name is left alone.
        fs::create_dir(parent.join("Album")).unwrap();
        let export = Export::default();
        export.begin(&parent, "Album").unwrap();
        export.write("001.jpg", b"new").unwrap();
        assert!(export.write("001.jpg", b"again").is_err());
        assert_eq!(export.finish(1).unwrap(), "Album 2");
        assert!(names(&parent.join("Album")).is_empty());
        assert_eq!(fs::read(parent.join("Album 2/001.jpg")).unwrap(), b"new");
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn cancelling_removes_only_what_was_written() {
        let parent = folder("export-cancel");
        let export = Export::default();
        export.begin(&parent, "Album").unwrap();
        export.write("001.jpg", b"one").unwrap();
        export.cancel();
        assert!(names(&parent).is_empty());
        assert!(export.write("002.jpg", b"two").is_err());

        export.begin(&parent, "Album").unwrap();
        export.write("001.jpg", b"one").unwrap();
        let unfinished = parent.join("Album (unfinished)");
        fs::write(unfinished.join("mine.txt"), b"mine").unwrap();
        export.cancel();
        assert_eq!(names(&unfinished), ["mine.txt"]);
        fs::remove_dir_all(parent).unwrap();
    }

    #[test]
    fn a_lost_page_or_drive_is_not_a_finished_export() {
        let parent = folder("export-lost");
        let export = Export::default();
        export.begin(&parent, "../Album/x").unwrap();
        // The name cannot lead out of the chosen folder.
        assert_eq!(names(&parent).len(), 1);
        export.write("001.jpg", b"one").unwrap();
        let unfinished = parent.join(names(&parent).remove(0));
        fs::remove_file(unfinished.join("001.jpg")).unwrap();
        assert!(export.finish(1).is_err());
        fs::remove_dir_all(&unfinished).unwrap();
        assert!(export.write("002.jpg", b"two").is_err());
        fs::remove_dir_all(parent).unwrap();
    }

    /// Needs a small disk: `FOLIQ_SMALL_DISK=/Volumes/... cargo test -- --ignored full_disk`.
    #[test]
    #[ignore]
    fn a_full_disk_leaves_no_export_behind() {
        let parent = PathBuf::from(std::env::var_os("FOLIQ_SMALL_DISK").unwrap()).join("export");
        fs::create_dir(&parent).unwrap();
        let export = Export::default();
        export.begin(&parent, "Album").unwrap();
        let page = vec![7; 1 << 20];
        let error = (0..500)
            .find_map(|i| export.write(&format!("{i}.jpg"), &page).err())
            .unwrap();
        assert!(describe(&error).contains("disk is full"), "{error:?}");
        export.cancel();
        assert!(names(&parent).is_empty());
        fs::remove_dir(parent).unwrap();
    }
}
