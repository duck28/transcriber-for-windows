// Native controls for the single main window. Settings and other panels are rendered inside it.

import { isTauri } from "./backend";

type Unlisten = () => void;

export interface AppWindow {
  hide(): Promise<void>;
  minimize(): void;
  toggleMaximize(): void;
  isMaximized(): Promise<boolean>;
  onResized(handler: () => void): Promise<Unlisten>;
  /** Asks to close; the main window may veto it in `onCloseRequested`. */
  close(): void;
  /** Closes without asking. */
  destroy(): void;
  onCloseRequested(handler: () => Promise<boolean>): Promise<Unlisten>;
}

async function makeTauriWindow(): Promise<AppWindow> {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const current = getCurrentWindow();
  return {
    hide: () => current.hide(),
    minimize: () => void current.minimize(),
    toggleMaximize: () => void current.toggleMaximize(),
    isMaximized: () => current.isMaximized(),
    onResized: (handler) => current.onResized(handler),
    close: () => void current.close(),
    destroy: () => void current.destroy(),
    onCloseRequested: (handler) =>
      current.onCloseRequested(async (event) => {
        event.preventDefault();
        if (await handler()) await current.destroy();
      }),
  };
}

function makePreviewWindow(): AppWindow {
  return {
    hide: async () => {},
    minimize: () => {},
    toggleMaximize: () => {},
    isMaximized: async () => false,
    onResized: async () => () => {},
    close: () => window.close(),
    destroy: () => window.close(),
    onCloseRequested: async () => () => {},
  };
}

export const appWindow: AppWindow = isTauri ? await makeTauriWindow() : makePreviewWindow();
