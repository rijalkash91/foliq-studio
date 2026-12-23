//! Checks in the real macOS WebKit that a photograph served from disk can be
//! shown and exported under the app's own page and security policy. Playwright
//! cannot check this, because custom protocols exist only inside the app.
//!
//! Run `npm run build`, then in `src-tauri`:
//! `cargo run --features tauri/custom-protocol --example photo_check -- ../public/demo/celebration.jpg [more photos]`
//!
//! The first photograph must be that demo file: it is compared with the bundled
//! copy. Photographs are only read. No project or recovery data is opened.

use foliq_studio_lib::photos::{self, Photos};
use std::path::PathBuf;
use tauri::{WebviewUrl, WebviewWindowBuilder};

const CHECK: &str = r#"
addEventListener("load", async () => {
  const load = (src, cors) => new Promise((done, fail) => {
    const image = new Image();
    if (cors) image.crossOrigin = "anonymous";
    image.onload = () => done(image);
    image.onerror = () => fail(new Error("blocked"));
    image.src = src;
  });
  const draw = (image, width) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round(width * image.naturalHeight / image.naturalWidth);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  };
  const jpeg = (canvas) => new Promise((done, fail) => {
    try { canvas.toBlob((blob) => blob ? done(blob.size) : fail(new Error("no data")), "image/jpeg", 0.92); }
    catch (error) { fail(error); }
  });
  const attempt = (work) => work().catch((error) => `${error.name}: ${error.message}`);
  const url = (id) => `foliq-photo://localhost/${id}`;
  const report = { origin: location.origin };
  report.plainShown = await attempt(async () => (await load(url(0))).naturalWidth);
  report.plainExport = await attempt(async () => jpeg(draw(await load(url(0)), 800)));
  report.photos = [];
  for (let id = 0; id < COUNT; id++) report.photos.push(await attempt(async () => {
    const start = performance.now();
    const image = await load(url(id), true);
    const loaded = performance.now();
    const bytes = await jpeg(draw(image, 3600));
    return { size: [image.naturalWidth, image.naturalHeight], jpeg: bytes,
      loadMs: Math.round(loaded - start), exportMs: Math.round(performance.now() - loaded) };
  }));
  report.samePixels = await attempt(async () => {
    const pixels = async (src, cors) => {
      const canvas = draw(await load(src, cors), 1600);
      return canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const [a, b] = [await pixels(url(0), true), await pixels("/demo/celebration.jpg")];
    return a.length === b.length && a.every((value, i) => value === b[i]);
  });
  report.unknown = await attempt(async () => (await load(url("unknown"), true)).naturalWidth);
  report.fetch = await attempt(async () => (await fetch(url(0))).status);
  document.title = "RESULT " + JSON.stringify(report, null, 1);
});
"#;

fn main() {
    let files: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    assert!(!files.is_empty(), "Name at least one photograph");
    let photos = Photos::default();
    for (id, file) in files.iter().enumerate() {
        let linked = photos.link(&id.to_string(), file).expect("a readable photograph");
        println!("{id}: {} bytes", linked.bytes);
    }
    let mut context = tauri::generate_context!();
    context.config_mut().identifier = "studio.foliq.photo-check".into();
    context.config_mut().app.windows.clear();
    let script = CHECK.replace("COUNT", &files.len().to_string());
    tauri::Builder::default()
        .manage(photos)
        .register_asynchronous_uri_scheme_protocol(photos::SCHEME, photos::respond)
        .setup(move |app| {
            let handle = app.handle().clone();
            WebviewWindowBuilder::new(app, "check", WebviewUrl::default())
                .incognito(true)
                .focused(false)
                .initialization_script(script)
                .on_document_title_changed(move |_, title| {
                    if let Some(result) = title.strip_prefix("RESULT ") {
                        println!("{result}");
                        handle.exit(0);
                    }
                })
                .build()?;
            Ok(())
        })
        .run(context)
        .expect("Unable to run the check");
}
