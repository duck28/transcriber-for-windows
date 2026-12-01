import { ArrowUpCircle } from "lucide-react";
import { useEffect, useState } from "react";
import {
  APP_VERSION, checkUpdates, checkUpdatesOnStartup, dismissUpdateNotice, openUpdateRelease,
  setAutoCheckUpdates, useUpdateState,
} from "../model/updater";
import { NoticeCard } from "./Pieces";

/** Placed in the main window's existing notice stack. */
export function UpdateNotice() {
  const { result, dismissed } = useUpdateState();
  const [error, setError] = useState<string | null>(null);
  useEffect(checkUpdatesOnStartup, []);
  if (!result?.updateAvailable || dismissed) return null;
  const open = () => { void openUpdateRelease(result).catch((failure) => setError(String(failure))); };
  return <NoticeCard text={error ?? `Transcriber ${result.latestVersion} is available.`}
                     icon={<ArrowUpCircle size={18} />} tint="var(--blue)" onClose={dismissUpdateNotice}
                     action={{ title: "View Update", perform: open }} />;
}

export function UpdateSettings() {
  const { autoCheck, checking, result, error } = useUpdateState();
  const [openError, setOpenError] = useState<string | null>(null);
  const message = checking ? "Checking for updates…" : error ?? openError ??
    (result ? result.updateAvailable ? `Transcriber ${result.latestVersion} is available.`
      : result.releaseFound ? `You're up to date (version ${result.currentVersion}).`
      : "No published stable release is available yet." : `Installed version ${APP_VERSION}`);
  return (
    <section className="form-section" aria-label="Updates">
      <h3>Updates</h3>
      <div className="form-box">
        <div className="form-row">
          <span>Check automatically on startup</span>
          <button role="switch" aria-label="Check automatically on startup" aria-checked={autoCheck}
                  className={`switch${autoCheck ? " on" : ""}`} onClick={() => setAutoCheckUpdates(!autoCheck)} />
        </div>
        <div className="form-row">
          <span role="status" className="secondary">{message}</span>
          <span className="value">
            {result?.updateAvailable && <button className="plain-button" onClick={() => {
              void openUpdateRelease(result).catch((failure) => setOpenError(String(failure)));
            }}>View Update</button>}
            <button className="plain-button" disabled={checking} onClick={() => {
              setOpenError(null); void checkUpdates();
            }}>{checking ? "Checking…" : "Check Now"}</button>
          </span>
        </div>
        <div className="form-row footnote caption">
          Checks published Transcriber releases on GitHub. View Update opens the release page with the CPU and GPU installers.
        </div>
      </div>
    </section>
  );
}
