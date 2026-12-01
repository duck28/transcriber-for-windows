import "@fontsource-variable/inter";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { appWindow } from "./model/appWindow";

// All views, including Settings, stay inside the main native window.
const root = createRoot(document.getElementById("root")!);

const { ContentView } = await import("./ui/ContentView");
const { model } = await import("./model/TranscriptionModel");
// Ask before closing while work is running or the transcript isn't saved.
void appWindow.onCloseRequested(model.shouldClose);
void model.launch();
if (location.hash === "#settings") model.openSettings();
root.render(<StrictMode><ContentView /></StrictMode>);

// No browser context menu (Reload, Inspect…) except where the app offers its own.
document.addEventListener("contextmenu", (e) => {
  if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
});
