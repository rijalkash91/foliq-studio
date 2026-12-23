//! Keeps the app open while the current project has unsaved work.
//!
//! The webview reports whether there is unsaved work. Only then is a close
//! request held back and handed to the webview, which asks the user and calls
//! `quit_app`. Without a report the app always closes, so a webview that failed
//! to start can never trap the user.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Window, WindowEvent};

const REQUESTED: &str = "close-requested";

#[derive(Default)]
pub struct CloseGuard {
    unsaved: AtomicBool,
}

impl CloseGuard {
    fn set(&self, unsaved: bool) {
        self.unsaved.store(unsaved, Ordering::SeqCst);
    }

    fn holds(&self) -> bool {
        self.unsaved.load(Ordering::SeqCst)
    }
}

#[tauri::command]
pub fn set_unsaved(guard: State<'_, CloseGuard>, unsaved: bool) {
    guard.set(unsaved);
}

/// Closes the app without asking again. Call only once the user has decided.
#[tauri::command]
pub fn quit_app(app: AppHandle, guard: State<'_, CloseGuard>) {
    guard.set(false);
    app.exit(0);
}

/// Returns true when closing must wait for the user.
fn ask<R: Runtime>(app: &AppHandle<R>) -> bool {
    // If the webview cannot be told, nobody would ask: let the app close.
    app.state::<CloseGuard>().holds() && app.emit(REQUESTED, ()).is_ok()
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if ask(window.app_handle()) {
            api.prevent_close();
        }
    }
}

/// ⌘Q, Quit in the Dock and logging out end the process without any Tauri
/// event, so AppKit has to be answered directly.
#[cfg(target_os = "macos")]
pub mod macos {
    use objc2::{
        class, ffi, msg_send,
        runtime::{AnyObject, Imp, Sel},
        sel,
    };
    use std::sync::OnceLock;
    use tauri::{AppHandle, Manager};

    static APP: OnceLock<AppHandle> = OnceLock::new();
    const TERMINATE_CANCEL: usize = 0;
    const TERMINATE_NOW: usize = 1;

    unsafe extern "C-unwind" fn should_terminate(
        _delegate: *mut AnyObject,
        _command: Sel,
        _application: *mut AnyObject,
    ) -> usize {
        let Some(app) = APP.get() else {
            return TERMINATE_NOW;
        };
        if !super::ask(app) {
            return TERMINATE_NOW;
        }
        // The question must be visible when Quit came from the Dock.
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        TERMINATE_CANCEL
    }

    /// Returns false if the answer could not be installed. Call on the main thread.
    pub fn install(app: &AppHandle) -> bool {
        let _ = APP.set(app.clone());
        // SAFETY: runs on the main thread after launch. The method has the
        // signature AppKit documents for `applicationShouldTerminate:`, and
        // `class_addMethod` never replaces an existing implementation.
        unsafe {
            let application: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let delegate: *mut AnyObject = msg_send![application, delegate];
            let Some(object) = delegate.as_ref() else {
                return false;
            };
            let method: unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize =
                should_terminate;
            ffi::class_addMethod(
                object.class() as *const _ as *mut _,
                sel!(applicationShouldTerminate:),
                std::mem::transmute::<
                    unsafe extern "C-unwind" fn(*mut AnyObject, Sel, *mut AnyObject) -> usize,
                    Imp,
                >(method),
                c"Q@:@".as_ptr(),
            )
            .as_bool()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closing_waits_only_while_unsaved_work_is_reported() {
        let guard = CloseGuard::default();
        assert!(!guard.holds());
        guard.set(true);
        assert!(guard.holds());
        guard.set(false);
        assert!(!guard.holds());
    }
}
