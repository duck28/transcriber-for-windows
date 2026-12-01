import { useSyncExternalStore } from "react";
import { backend, isTauri } from "./backend";
import packageJSON from "../../package.json?raw";

export const APP_VERSION: string = (JSON.parse(packageJSON) as { version: string }).version;
export const RELEASES_URL = "https://github.com/duck28/transcriber-for-windows/releases";
export const RELEASES_API = "https://api.github.com/repos/duck28/transcriber-for-windows/releases/latest";
const AUTO_CHECK_KEY = "checkForUpdatesOnStartup";

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  publishedAt: string | null;
  releaseFound: boolean;
}

function parseVersion(value: string): { numbers: bigint[]; prerelease: boolean } | null {
  const match = value.trim().match(/^[vV]?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/);
  if (!match || match[4]?.split(".").some((part) => /^0\d+$/.test(part))) return null;
  return { numbers: match.slice(1, 4).map((part) => BigInt(part)), prerelease: Boolean(match[4]) };
}

function noRelease(currentVersion: string): UpdateCheckResult {
  return { currentVersion, latestVersion: currentVersion, updateAvailable: false,
    releaseUrl: RELEASES_URL, publishedAt: null, releaseFound: false };
}

/** Shared validation for browser preview and tests; the native command applies the same release rules. */
export function releaseResult(data: unknown, currentVersion = APP_VERSION): UpdateCheckResult {
  if (!data || typeof data !== "object") throw new Error("GitHub returned invalid release data.");
  const release = data as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; published_at?: unknown };
  if (release.draft === true || release.prerelease === true) return noRelease(currentVersion);
  if (typeof release.tag_name !== "string") throw new Error("GitHub returned an invalid release version.");
  const latest = parseVersion(release.tag_name);
  const current = parseVersion(currentVersion);
  if (!latest || !current) throw new Error("GitHub returned an invalid release version.");
  if (latest.prerelease) return noRelease(currentVersion);
  let updateAvailable = current.prerelease;
  for (let i = 0; i < 3; i++) {
    if (latest.numbers[i] !== current.numbers[i]) {
      updateAvailable = latest.numbers[i] > current.numbers[i];
      break;
    }
  }
  const tag = release.tag_name.trim();
  return { currentVersion, latestVersion: tag.replace(/^[vV]/, ""), updateAvailable,
    releaseUrl: `${RELEASES_URL}/tag/${encodeURIComponent(tag)}`,
    publishedAt: typeof release.published_at === "string" ? release.published_at.slice(0, 128) : null,
    releaseFound: true };
}

export async function checkForAppUpdates(): Promise<UpdateCheckResult> {
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<UpdateCheckResult>("check_for_updates");
  }
  const response = await fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return noRelease(APP_VERSION);
  if (response.status === 403 || response.status === 429) throw new Error("GitHub is limiting update checks. Try again later.");
  if (!response.ok) throw new Error(`GitHub Releases returned HTTP ${response.status}.`);
  const text = await response.text();
  if (text.length > 256 * 1024) throw new Error("GitHub returned too much release data.");
  return releaseResult(JSON.parse(text));
}

function autoCheckEnabled(): boolean {
  try { return localStorage.getItem(AUTO_CHECK_KEY) !== "false"; } catch { return true; }
}

interface UpdateState {
  autoCheck: boolean;
  checking: boolean;
  result: UpdateCheckResult | null;
  error: string | null;
  dismissed: boolean;
}

let state: UpdateState = { autoCheck: autoCheckEnabled(), checking: false, result: null, error: null, dismissed: false };
const listeners = new Set<() => void>();
let pending: Promise<void> | null = null;
let startupStarted = false;
const publish = (patch: Partial<UpdateState>) => {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
};

window.addEventListener("storage", (event) => {
  if (event.key === AUTO_CHECK_KEY) publish({ autoCheck: autoCheckEnabled() });
});
void backend.listen<UpdateCheckResult>("app-update-result", (result) => publish({ result, dismissed: false }));

export function useUpdateState(): UpdateState {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => state);
}

export function setAutoCheckUpdates(enabled: boolean) {
  try { localStorage.setItem(AUTO_CHECK_KEY, JSON.stringify(enabled)); } catch { /* Keep the setting for this session. */ }
  publish({ autoCheck: enabled });
}

export function checkUpdates(silent = false): Promise<void> {
  if (pending) return pending;
  publish({ checking: true, error: null });
  pending = (async () => {
    try {
      const result = await checkForAppUpdates();
      publish({ result, dismissed: false });
      void backend.broadcast("app-update-result", result);
    } catch (error) {
      if (!silent) publish({ error: String(error instanceof Error ? error.message : error) });
    } finally {
      publish({ checking: false });
      pending = null;
    }
  })();
  return pending;
}

/** One check per app launch, with no notifications for offline or up-to-date results. */
export function checkUpdatesOnStartup() {
  if (startupStarted) return;
  startupStarted = true;
  // Preview does not contact external services until Check Now is chosen.
  if (isTauri && state.autoCheck) void checkUpdates(true);
}

export function dismissUpdateNotice() { publish({ dismissed: true }); }

export async function openUpdateRelease(result: UpdateCheckResult): Promise<void> {
  const url = new URL(result.releaseUrl);
  if (url.origin !== "https://github.com" || !url.pathname.startsWith("/duck28/transcriber-for-windows/releases/")) {
    throw new Error("The update link is not a Transcriber release.");
  }
  if (isTauri) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url.href);
  } else {
    window.open(url.href, "_blank", "noopener,noreferrer");
  }
}
