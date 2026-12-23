import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/**
 * Desktop only. While unsaved work is reported, closing the window or quitting
 * calls the `onCloseRequested` handler instead of closing the app.
 */
export const reportUnsaved = (unsaved: boolean): Promise<void> =>
  invoke("set_unsaved", { unsaved });

export const onCloseRequested = (handler: () => void): Promise<() => void> =>
  listen("close-requested", handler);

/** Closes the app without asking again. */
export const quitApp = (): Promise<void> => invoke("quit_app");
