import "@fontsource-variable/inter";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { appWindow } from "./model/appWindow";
import { backend } from "./model/backend";

// All views, including Settings, stay inside the main native window.
const root = createRoot(document.getElementById("root")!);

const { ContentView } = await import("./ui/ContentView");
const { model } = await import("./model/TranscriptionModel");
// Ask before closing while work is running or the transcript isn't saved.
let quittingFromTray = false;
void appWindow.onCloseRequested(async () => {
  if (model.settings.showsTray && !quittingFromTray) {
    try {
      await appWindow.hide();
      return false;
    } catch {
      // If hiding fails, use the normal close and save flow.
    }
  }
  quittingFromTray = false;
  return model.shouldClose();
});
void backend.listen<string>("tray-action", (action) => {
  if (action === "start" && model.isIdle) void model.start();
  else if (action === "stop" && model.isRunning) void model.stop();
  else if (action === "open" && model.isIdle) void model.chooseTextTranscript();
  else if (action === "quit") {
    quittingFromTray = true;
    appWindow.close();
  }
});
void model.launch();
if (location.hash === "#settings") model.openSettings();
root.render(<StrictMode><ContentView /></StrictMode>);

// No browser context menu (Reload, Inspect…) except where the app offers its own.
document.addEventListener("contextmenu", (e) => {
  if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) e.preventDefault();
});
