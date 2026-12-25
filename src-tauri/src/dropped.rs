//! Photographs and folders dragged from Finder onto the window.
//!
//! The webview is only told that something hovers or was dropped. Which files
//! those are stays here, as with the ones chosen in a dialog.

use crate::photos::{file_name, lock, Photos};
use serde::Serialize;
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use tauri::{DragDropEvent, Emitter, Manager, Runtime, State, Window, WindowEvent};

/// With `true` while files are held over the window.
const HOVER: &str = "files-over";
const DROPPED: &str = "files-dropped";
/// More is a mistake, such as a whole drive.
const MOST: usize = 5000;
const DEEPEST: usize = 8;

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    let WindowEvent::DragDrop(event) = event else {
        return;
    };
    let _ = match event {
        DragDropEvent::Enter { paths, .. } if !paths.is_empty() => window.emit(HOVER, true),
        DragDropEvent::Leave => window.emit(HOVER, false),
        DragDropEvent::Drop { paths, .. } if !paths.is_empty() => {
            *lock(&window.state::<Photos>().dropped) = paths.clone();
            window.emit(DROPPED, ())
        }
        _ => Ok(()),
    };
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Dropped {
    /// File names, for `link_photo` by their position.
    names: Vec<String>,
    /// Dropped files that are no photographs, and folders that cannot be read.
    refused: Vec<String>,
}

/// Looks for photographs in what was dropped. Nothing is linked yet.
#[tauri::command]
pub async fn take_dropped(photos: State<'_, Photos>) -> Result<Dropped, String> {
    let paths = std::mem::take(&mut *lock(&photos.dropped));
    let (files, refused) = find(paths, MOST)?;
    let names = files.iter().map(|path| file_name(path)).collect();
    *lock(&photos.chosen) = files;
    Ok(Dropped { names, refused })
}

fn is_photo(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            ["jpg", "jpeg", "png", "webp"].contains(&extension.to_ascii_lowercase().as_str())
        })
}

/// Libraries and apps look like one file in Finder, so they are not searched.
fn is_package(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            let extension = extension.to_ascii_lowercase();
            ["app", "bundle", "library"].contains(&extension.as_str())
                || extension.ends_with("library")
                || extension.ends_with("lrdata")
        })
}

/// The photographs, folder by folder, and the names of what was refused.
fn find(mut paths: Vec<PathBuf>, most: usize) -> Result<(Vec<PathBuf>, Vec<String>), String> {
    paths.sort();
    let (mut files, mut refused) = (vec![], vec![]);
    for path in paths {
        if path.is_dir() && !is_package(&path) {
            if search(&path, DEEPEST, most, &mut files, &mut refused).is_err() {
                refused.push(file_name(&path));
            }
        } else if is_photo(&path) {
            files.push(path);
        } else {
            refused.push(file_name(&path));
        }
        if files.len() > most {
            return Err(format!(
                "There are more than {most} photos in there. Drop a smaller folder."
            ));
        }
    }
    // A folder can be dropped together with a photograph in it.
    let mut seen = std::collections::HashSet::new();
    files.retain(|path| seen.insert(path.clone()));
    Ok((files, refused))
}

/// Other files in a folder are passed over; the user did not pick them.
fn search(
    folder: &Path,
    depth: usize,
    most: usize,
    files: &mut Vec<PathBuf>,
    refused: &mut Vec<String>,
) -> io::Result<()> {
    let mut entries = fs::read_dir(folder)?.collect::<io::Result<Vec<_>>>()?;
    entries.sort_by_key(|entry| entry.file_name());
    let mut folders = vec![];
    for entry in entries {
        let path = entry.path();
        // Hidden, such as the `._` files on other drives.
        if entry.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        // Links are not followed; they can lead anywhere, also in circles.
        let kind = entry.file_type()?;
        if kind.is_dir() && !is_package(&path) {
            folders.push(path);
        } else if kind.is_file() && is_photo(&path) {
            files.push(path);
        }
    }
    for path in folders {
        if files.len() > most {
            break;
        }
        if depth == 0 || search(&path, depth - 1, most, files, refused).is_err() {
            refused.push(file_name(&path));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::save::tests::folder;

    #[test]
    fn folders_give_their_photographs_and_nothing_else() {
        let root = folder("dropped");
        for name in ["b/Edited", "b/.hidden", "b/Old.photoslibrary", "c"] {
            fs::create_dir_all(root.join(name)).unwrap();
        }
        for name in [
            "a.JPG",
            "notes.txt",
            "b/2.jpeg",
            "b/1.png",
            "b/raw.cr3",
            "b/._1.png",
            "b/Edited/3.webp",
            "b/.hidden/4.jpg",
            "b/Old.photoslibrary/5.jpg",
        ] {
            fs::write(root.join(name), name).unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&root, root.join("b/circle")).unwrap();
        let paths = ["notes.txt", "b", "a.JPG", "b/1.png", "c"].map(|name| root.join(name));
        let (files, refused) = find(paths.to_vec(), 10).unwrap();
        let expected = ["a.JPG", "b/1.png", "b/2.jpeg", "b/Edited/3.webp"];
        assert_eq!(files, expected.map(|name| root.join(name)));
        assert_eq!(refused, ["notes.txt"]);
        assert_eq!(fs::read(root.join("a.JPG")).unwrap(), b"a.JPG");
        assert!(find(vec![root.clone()], 3).unwrap_err().contains("more than 3"));
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_that_cannot_be_read_is_named() {
        use std::os::unix::fs::PermissionsExt;
        let root = folder("dropped-closed");
        let closed = root.join("Closed");
        fs::create_dir(&closed).unwrap();
        fs::write(root.join("1.jpg"), "1").unwrap();
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o000)).unwrap();
        let found = find(vec![root.clone()], 10).unwrap();
        fs::set_permissions(&closed, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(found, (vec![root.join("1.jpg")], vec!["Closed".into()]));
        fs::remove_dir_all(root).unwrap();
    }
}
