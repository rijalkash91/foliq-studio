//! The project file that links to photographs instead of containing them.
//! The format is described in `docs/PROJECT_FORMAT.md`.

use crate::photos::{Link, PhotoError, Photos};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use std::{
    collections::{BTreeMap, HashSet},
    path::{Component, Path, PathBuf},
};

const FORMAT: &str = "foliq-studio-project";
const VERSION: u32 = 1;
const PORTABLE: &str = "foliq-studio-portable";

/// Told apart by contents, because both kinds use the `.foliq` extension.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    /// Contains its photographs. Read by `parsePortable` in `src/storage.ts`.
    Portable,
    Linked,
    /// Made by a later version of Foliq.
    Newer,
    Unknown,
}

#[derive(Debug, PartialEq)]
pub enum FormatError {
    /// Damaged, or not a linked project.
    Invalid,
    Newer,
    /// A photograph in the design was never linked. Holds its file name.
    Unlinked(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ready,
    Missing,
    Changed,
    /// Present, but macOS or the drive does not allow reading it.
    Unreadable,
}

pub struct Opened {
    /// The design exactly as written. Validated by `validateProject`.
    pub project: Box<RawValue>,
    pub photos: BTreeMap<String, Status>,
    /// Hand these to `Photos::restore`. They contain paths, so they stay in Rust.
    pub links: Vec<(String, Link)>,
}

#[derive(Deserialize)]
struct Head {
    format: String,
    version: u32,
}

/// The design is copied as text: parsing and writing its numbers again could
/// move a crop by a rounding error.
#[derive(Serialize, Deserialize)]
struct Contents {
    format: String,
    version: u32,
    project: Box<RawValue>,
    photos: BTreeMap<String, Entry>,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    /// From the folder of the project file, with `/` on every system.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    relative: Option<String>,
    absolute: String,
    fingerprint: String,
    bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    modified: Option<u64>,
}

/// The part of the design that decides which links are needed.
#[derive(Deserialize)]
struct Design {
    assets: Vec<Asset>,
}
#[derive(Deserialize)]
struct Asset {
    version: String,
    filename: String,
    fingerprint: String,
    /// Set for the bundled demo photographs, which need no link.
    source: Option<String>,
}

pub fn kind(data: &[u8]) -> Kind {
    match serde_json::from_slice::<Head>(data) {
        Ok(head) if head.format == PORTABLE => Kind::Portable,
        Ok(head) if head.format == FORMAT && head.version == VERSION => Kind::Linked,
        Ok(head) if head.format == FORMAT && head.version > VERSION => Kind::Newer,
        _ => Kind::Unknown,
    }
}

/// The project file for `target`. Photographs that are missing keep their
/// links, so a project can be saved while a drive is disconnected.
pub fn encode(project: &str, photos: &Photos, target: &Path) -> Result<Vec<u8>, FormatError> {
    let design = design(project)?;
    let folder = target.parent().ok_or(FormatError::Invalid)?;
    let mut entries = BTreeMap::new();
    for asset in design.assets.into_iter().filter(|a| a.source.is_none()) {
        let unlinked = || FormatError::Unlinked(asset.filename.clone());
        let link = photos.get(&asset.version).ok_or_else(unlinked)?;
        if link.fingerprint != asset.fingerprint {
            return Err(unlinked());
        }
        let (first, last) = link.places.first().zip(link.places.last()).ok_or_else(unlinked)?;
        let entry = Entry {
            relative: relative(folder, first),
            absolute: last.to_str().ok_or_else(unlinked)?.into(),
            fingerprint: link.fingerprint,
            bytes: link.bytes,
            modified: link.modified,
        };
        entries.insert(asset.version, entry);
    }
    let contents = Contents {
        format: FORMAT.into(),
        version: VERSION,
        project: RawValue::from_string(project.into()).map_err(|_| FormatError::Invalid)?,
        photos: entries,
    };
    serde_json::to_vec(&contents).map_err(|_| FormatError::Invalid)
}

/// Reads a project file at `source` and looks for its photographs. Changes
/// nothing: the caller decides whether to use the result.
pub fn decode(data: &[u8], source: &Path) -> Result<Opened, FormatError> {
    match kind(data) {
        Kind::Linked => {}
        Kind::Newer => return Err(FormatError::Newer),
        _ => return Err(FormatError::Invalid),
    }
    let mut contents: Contents =
        serde_json::from_slice(data).map_err(|_| FormatError::Invalid)?;
    let design = design(contents.project.get())?;
    let folder = source.parent().ok_or(FormatError::Invalid)?;
    let (mut photos, mut links) = (BTreeMap::new(), Vec::new());
    for asset in design.assets.into_iter().filter(|a| a.source.is_none()) {
        let entry = contents
            .photos
            .remove(&asset.version)
            .filter(|entry| entry.fingerprint == asset.fingerprint)
            .ok_or(FormatError::Invalid)?;
        let mut link = entry.link(folder)?;
        let status = match link.check() {
            Ok(()) => Status::Ready,
            Err(PhotoError::Missing) => Status::Missing,
            Err(PhotoError::Changed | PhotoError::Unsupported) => Status::Changed,
            Err(PhotoError::Unreadable(_)) => Status::Unreadable,
        };
        photos.insert(asset.version.clone(), status);
        links.push((asset.version, link));
    }
    Ok(Opened {
        project: contents.project,
        photos,
        links,
    })
}

fn design(project: &str) -> Result<Design, FormatError> {
    let design: Design = serde_json::from_str(project).map_err(|_| FormatError::Invalid)?;
    let mut versions = HashSet::new();
    if design.assets.iter().all(|asset| versions.insert(&asset.version)) {
        Ok(design)
    } else {
        Err(FormatError::Invalid)
    }
}

impl Entry {
    fn link(self, folder: &Path) -> Result<Link, FormatError> {
        let absolute = PathBuf::from(&self.absolute);
        let fingerprint = self.fingerprint.as_bytes();
        if !absolute.is_absolute()
            || fingerprint.len() != 64
            || !fingerprint.iter().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        {
            return Err(FormatError::Invalid);
        }
        // Beside the project first: after copying a whole folder, the copy
        // must use its own photographs and not those of the original.
        let mut places = Vec::new();
        if let Some(relative) = &self.relative {
            places.push(resolve(folder, relative).ok_or(FormatError::Invalid)?);
        }
        if !places.contains(&absolute) {
            places.push(absolute);
        }
        Ok(Link {
            places,
            fingerprint: self.fingerprint,
            bytes: self.bytes,
            modified: self.modified,
        })
    }
}

/// The way from `folder` to `path`, or none when they are on different drives.
fn relative(folder: &Path, path: &Path) -> Option<String> {
    let (from, to): (Vec<_>, Vec<_>) = (folder.components().collect(), path.components().collect());
    let shared = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    // `/` and `/Volumes` are shared by every drive.
    let drive = if to.get(1) == Some(&Component::Normal("Volumes".as_ref())) { 3 } else { 2 };
    if shared < drive {
        return None;
    }
    let up = std::iter::repeat_n(Some(".."), from.len() - shared);
    let down = to[shared..].iter().map(|part| part.as_os_str().to_str());
    Some(up.chain(down).collect::<Option<Vec<_>>>()?.join("/"))
}

fn resolve(folder: &Path, relative: &str) -> Option<PathBuf> {
    let mut path = folder.to_path_buf();
    for part in Path::new(relative).components() {
        match part {
            Component::Normal(name) => path.push(name),
            // A project moved nearer to the root cannot go up any further.
            Component::ParentDir => {
                path.pop();
            }
            Component::CurDir => {}
            _ => return None,
        }
    }
    Some(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::save::tests::folder;
    use std::fs;

    const LINKED: &[u8] = include_bytes!("../../tests/fixtures/linked-v1/Album.foliq");
    const PORTABLE_V1: &[u8] = include_bytes!("../../tests/fixtures/portable-v1.foliq");
    const FIRST: &str = "photo-1-v1";
    const SECOND: &str = "photo-2-v1";

    /// A copy of the fixture album, so that no test touches the original.
    fn album(name: &str) -> PathBuf {
        let folder = folder(name);
        let from = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/linked-v1");
        copy(&from, &folder.join("Album"));
        folder
    }
    fn copy(from: &Path, to: &Path) {
        fs::create_dir_all(to).unwrap();
        for entry in fs::read_dir(from).unwrap() {
            let entry = entry.unwrap();
            let target = to.join(entry.file_name());
            if entry.file_type().unwrap().is_dir() {
                copy(&entry.path(), &target);
            } else {
                fs::copy(entry.path(), target).unwrap();
            }
        }
    }
    fn open(file: &Path) -> Opened {
        decode(&fs::read(file).unwrap(), file).unwrap()
    }
    fn statuses(opened: &Opened) -> Vec<Status> {
        opened.photos.values().copied().collect()
    }
    fn place(opened: &Opened, version: &str) -> PathBuf {
        let (_, link) = opened.links.iter().find(|(id, _)| id == version).unwrap();
        link.places[0].clone()
    }
    /// Saves an opened project to `target`, as the editor will do.
    fn save(opened: Opened, target: &Path) -> String {
        let photos = Photos::default();
        photos.restore(opened.links);
        let data = encode(opened.project.get(), &photos, target).unwrap();
        fs::write(target, &data).unwrap();
        String::from_utf8(data).unwrap()
    }
    fn changed(from: &str, to: &str) -> Result<Opened, FormatError> {
        let text = std::str::from_utf8(LINKED).unwrap();
        assert!(text.contains(from), "{from}");
        decode(text.replacen(from, to, 1).as_bytes(), Path::new("/nowhere/Album.foliq"))
    }
    const READY: [Status; 3] = [Status::Ready; 3];

    #[test]
    fn kinds_are_told_apart_by_contents() {
        assert_eq!(kind(PORTABLE_V1), Kind::Portable);
        assert_eq!(kind(LINKED), Kind::Linked);
        let newer = br#"{"format":"foliq-studio-project","version":2,"anything":[]}"#;
        assert_eq!(kind(newer), Kind::Newer);
        let file = Path::new("/nowhere/Album.foliq");
        assert!(matches!(decode(newer, file), Err(FormatError::Newer)));
        for data in [
            b"".as_slice(),
            b"null",
            b"{ not json",
            br#"{"format":"foliq-v6","version":6}"#,
            br#"{"format":"foliq-studio-project","version":0}"#,
            &LINKED[..LINKED.len() / 2],
        ] {
            assert_eq!(kind(data), Kind::Unknown);
            assert!(matches!(decode(data, file), Err(FormatError::Invalid)));
        }
        // An old file is never read as a linked one.
        assert!(matches!(decode(PORTABLE_V1, file), Err(FormatError::Invalid)));
    }

    #[test]
    fn opening_and_saving_keeps_the_design_exactly() {
        let folder = album("linked-exact");
        let file = folder.join("Album/Album.foliq");
        let opened = open(&file);
        assert_eq!(statuses(&opened), READY);
        let design = opened.project.get().to_owned();
        assert!(design.contains("0.12345678901234568") && design.contains("0.30000000000000004"));
        let text = save(opened, &file);
        assert!(text.contains(&design));
        assert!(!text.contains("base64"));
        assert_eq!(open(&file).project.get(), design);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn photographs_with_the_same_name_are_never_swapped() {
        let folder = album("linked-names");
        let file = folder.join("Album/Album.foliq");
        let (a, b) = (
            folder.join("Album/photos/Camera A/DSC_0001.jpg"),
            folder.join("Album/photos/Camera B/DSC_0001.jpg"),
        );
        let opened = open(&file);
        assert_eq!((place(&opened, FIRST), place(&opened, SECOND)), (a.clone(), b.clone()));
        // The other photograph takes its place under the same name.
        fs::copy(&b, &a).unwrap();
        assert_eq!(
            statuses(&open(&file)),
            [Status::Changed, Status::Ready, Status::Ready]
        );
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn missing_and_changed_photographs_keep_their_links() {
        let folder = album("linked-missing");
        let file = folder.join("Album/Album.foliq");
        let (a, b) = (
            folder.join("Album/photos/Camera A/DSC_0001.jpg"),
            folder.join("Album/photos/Camera B/DSC_0001.jpg"),
        );
        let (away, before) = (folder.join("away.jpg"), fs::read(&b).unwrap());
        fs::rename(&a, &away).unwrap();
        fs::write(&b, [&before[..], b"retouched"].concat()).unwrap();
        let problems = [Status::Missing, Status::Changed, Status::Ready];
        let opened = open(&file);
        assert_eq!(statuses(&opened), problems);
        save(opened, &file);
        assert_eq!(statuses(&open(&file)), problems);
        fs::rename(&away, &a).unwrap();
        fs::write(&b, &before).unwrap();
        assert_eq!(statuses(&open(&file)), READY);
        // Not a photograph any more, but something is there.
        fs::write(&b, b"plain text instead").unwrap();
        assert_eq!(open(&file).photos[SECOND], Status::Changed);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_moved_or_copied_album_uses_its_own_photographs() {
        let folder = album("linked-moved");
        let file = folder.join("Album/Album.foliq");
        // Writes absolute paths that really exist, unlike those in the fixture.
        save(open(&file), &file);
        copy(&folder.join("Album"), &folder.join("Copy"));
        let copied = open(&folder.join("Copy/Album.foliq"));
        assert_eq!(statuses(&copied), READY);
        assert!(place(&copied, FIRST).starts_with(folder.join("Copy")));
        fs::create_dir(folder.join("Archive")).unwrap();
        fs::rename(folder.join("Album"), folder.join("Archive/Album")).unwrap();
        fs::remove_dir_all(folder.join("Copy")).unwrap();
        assert_eq!(statuses(&open(&folder.join("Archive/Album/Album.foliq"))), READY);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_project_file_can_move_without_its_photographs() {
        let folder = album("linked-save-as");
        let file = folder.join("Album/Album.foliq");
        save(open(&file), &file);
        // Moved by the user: only the absolute paths still work.
        let desktop = folder.join("Desktop/deep");
        fs::create_dir_all(&desktop).unwrap();
        fs::copy(&file, desktop.join("Moved.foliq")).unwrap();
        assert_eq!(statuses(&open(&desktop.join("Moved.foliq"))), READY);
        // Saved elsewhere by Foliq: the relative paths are corrected too.
        let text = save(open(&file), &desktop.join("Saved as.foliq"));
        assert!(text.contains(r#""relative":"../../Album/photos/Camera A/DSC_0001.jpg""#));
        assert_eq!(statuses(&open(&desktop.join("Saved as.foliq"))), READY);
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn unsafe_or_inconsistent_links_are_refused() {
        let invalid = |from, to| matches!(changed(from, to), Err(FormatError::Invalid));
        assert!(changed("Fixture album", "Another name").is_ok());
        assert!(invalid(r#""relative":"photos/"#, r#""relative":"/etc/"#));
        assert!(invalid(r#""absolute":"/Volumes/"#, r#""absolute":"Volumes/"#));
        assert!(invalid(r#""photos":{"photo-1-v1""#, r#""photos":{"other""#));
        // The design and the links must agree on which photograph it is.
        assert!(invalid(r#""fingerprint":""#, r#""fingerprint":"0"#));
        assert!(invalid(r#""version":"photo-2-v1""#, r#""version":"photo-1-v1""#));
        // Too many steps up stop at the root instead of failing.
        let up = changed(r#""relative":"photos/"#, r#""relative":"../../../../photos/"#).unwrap();
        assert_eq!(place(&up, FIRST), Path::new("/photos/Camera A/DSC_0001.jpg"));
    }

    #[test]
    fn a_project_with_an_unlinked_photograph_is_not_written() {
        let folder = album("linked-unlinked");
        let file = folder.join("Album/Album.foliq");
        let design = open(&file).project.get().to_owned();
        let photos = Photos::default();
        let unlinked = |name: &str| Err(FormatError::Unlinked(name.into()));
        assert_eq!(encode(&design, &photos, &file), unlinked("DSC_0001.jpg"));
        // Linked under the right ID, but to a different photograph.
        photos.restore(open(&file).links);
        photos
            .link("photo-3-v1", &folder.join("Album/photos/Camera A/DSC_0001.jpg"))
            .unwrap();
        assert_eq!(encode(&design, &photos, &file), unlinked("Majlis é.jpg"));
        // Demo photographs are part of the app and need no link.
        let demo = r#"{"assets":[{"version":"d","filename":"a.jpg","fingerprint":"b","source":"/demo/a.jpg"}]}"#;
        let data = encode(demo, &Photos::default(), &file).unwrap();
        assert!(decode(&data, &file).unwrap().photos.is_empty());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn relative_paths_stay_on_one_drive() {
        for (folder, path, expected) in [
            ("/Users/a/Album", "/Users/a/Album/x.jpg", Some("x.jpg")),
            ("/Users/a/Album", "/Users/a/Raw/x.jpg", Some("../Raw/x.jpg")),
            ("/Volumes/A/Album", "/Volumes/A/x.jpg", Some("../x.jpg")),
            ("/Volumes/A/Album", "/Volumes/B/x.jpg", None),
            ("/Users/a", "/Volumes/B/x.jpg", None),
        ] {
            let found = relative(Path::new(folder), Path::new(path));
            assert_eq!(found.as_deref(), expected, "{folder} {path}");
        }
    }
}
