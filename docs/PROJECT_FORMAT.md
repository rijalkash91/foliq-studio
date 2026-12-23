# Foliq project files

Both kinds use the `.foliq` extension and are JSON. Foliq tells them apart by `format` and `version`, never by the extension.

| `format`                | `version` | Photographs                | Status                                                 |
| ----------------------- | --------- | -------------------------- | ------------------------------------------------------ |
| `foliq-studio-portable` | 1         | Inside the file, as base64 | In use                                                 |
| `foliq-studio-project`  | 1         | Linked                     | Written and tested in Rust, not used by the editor yet |

A file with a newer version is refused with its own error. A portable file is never read as a linked one, and saving must never replace one with the other format.

## Linked project, version 1

```json
{
  "format": "foliq-studio-project",
  "version": 1,
  "project": { "schemaVersion": 1, "assets": [], "spreads": [] },
  "photos": {
    "<asset version>": {
      "relative": "photos/DSC_0001.jpg",
      "absolute": "/Volumes/Weddings/Album/photos/DSC_0001.jpg",
      "fingerprint": "<SHA-256>",
      "bytes": 12345678,
      "modified": 1766448000000
    }
  }
}
```

- `project` is the same design as in a portable file. It is copied as text, so crops keep every digit.
- `photos` has one entry for each asset version in the design, except the bundled demo photographs.
- `relative` starts at the folder of the project file and uses `/`. It is left out when the photograph is on another drive.
- `modified` is in milliseconds since 1970 and only saves time: with the same date and size a photograph is not read again. With any other date its fingerprint is compared.

## Finding a photograph

`relative` is tried first, then `absolute`. A copied album folder therefore uses its own photographs, and a project file moved on its own still finds them.

| Result     | Meaning                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------- |
| Ready      | The exact photograph was found in one of the two places                                       |
| Missing    | Nothing is there, or the drive is disconnected                                                |
| Changed    | Something else is there, such as a retouched version or another photograph with the same name |
| Unreadable | It is there, but macOS or the drive does not allow reading it                                 |

Foliq never searches other folders and never accepts a photograph because of its name. Missing and Changed photographs keep their links when the project is saved.

## Privacy

A linked project contains folder names from the photographer's Mac. Do not send it to clients: it does not contain the photographs either.
