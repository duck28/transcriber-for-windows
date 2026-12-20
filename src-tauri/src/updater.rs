//! Stable GitHub release checks. Installation stays with the user, like Koban.
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const RELEASES_URL: &str = "https://github.com/duck28/transcriber-for-windows/releases";
const RELEASES_API: &str = "https://api.github.com/repos/duck28/transcriber-for-windows/releases/latest";
const MAX_RESPONSE_BYTES: usize = 256 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    current_version: String,
    latest_version: String,
    update_available: bool,
    release_url: String,
    published_at: Option<String>,
    release_found: bool,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    published_at: Option<String>,
}

fn parse_version(value: &str) -> Option<([u64; 3], bool)> {
    let expression = Regex::new(r"^[vV]?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$").ok()?;
    let matched = expression.captures(value.trim())?;
    if let Some(prerelease) = matched.get(4) {
        if prerelease.as_str().split('.').any(|part| part.len() > 1 && part.starts_with('0') && part.bytes().all(|c| c.is_ascii_digit())) {
            return None;
        }
    }
    Some(([matched[1].parse().ok()?, matched[2].parse().ok()?, matched[3].parse().ok()?], matched.get(4).is_some()))
}

fn no_release(current: &str) -> UpdateCheckResult {
    UpdateCheckResult {
        current_version: current.into(), latest_version: current.into(), update_available: false,
        release_url: RELEASES_URL.into(), published_at: None, release_found: false,
    }
}

fn encode_tag(tag: &str) -> String {
    let mut encoded = String::with_capacity(tag.len());
    for byte in tag.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{:02X}", byte));
        }
    }
    encoded
}

fn release_result(current: &str, release: GitHubRelease) -> Result<UpdateCheckResult, String> {
    if release.draft || release.prerelease {
        return Ok(no_release(current));
    }
    let (latest_numbers, latest_prerelease) = parse_version(&release.tag_name)
        .ok_or("GitHub returned an invalid release version.")?;
    if latest_prerelease {
        return Ok(no_release(current));
    }
    let (current_numbers, current_prerelease) = parse_version(current)
        .ok_or("The installed application has an invalid version.")?;
    let tag = release.tag_name.trim();
    Ok(UpdateCheckResult {
        current_version: current.into(),
        latest_version: tag.trim_start_matches(['v', 'V']).into(),
        update_available: latest_numbers > current_numbers || (latest_numbers == current_numbers && current_prerelease),
        // Construct a trusted repository URL instead of opening arbitrary release metadata.
        // This page offers both CPU and GPU installers, avoiding a change of build variant.
        release_url: format!("{RELEASES_URL}/tag/{}", encode_tag(tag)),
        published_at: release.published_at.map(|value| value.chars().take(128).collect()),
        release_found: true,
    })
}

#[tauri::command]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    let current = env!("CARGO_PKG_VERSION");
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(20))
        .user_agent(format!("Transcriber-Windows/{current}"))
        .build().map_err(|error| format!("Could not prepare the update check: {error}"))?;
    let mut response = client.get(RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2026-03-10")
        .send().await.map_err(|error| format!("Could not reach GitHub to check for updates: {error}"))?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(no_release(current));
    }
    if response.status() == reqwest::StatusCode::FORBIDDEN || response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err("GitHub is limiting update checks. Try again later.".into());
    }
    if !response.status().is_success() {
        return Err(format!("GitHub Releases returned HTTP {}.", response.status().as_u16()));
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| format!("Could not read the release: {error}"))? {
        if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("GitHub returned too much release data.".into());
        }
        body.extend_from_slice(&chunk);
    }
    let release = serde_json::from_slice(&body).map_err(|error| format!("GitHub returned invalid release data: {error}"))?;
    release_result(current, release)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str) -> GitHubRelease {
        GitHubRelease { tag_name: tag.into(), draft: false, prerelease: false, published_at: None }
    }

    #[test]
    fn compares_numeric_versions_and_prerelease_installations() {
        assert!(release_result("1.9.9", release("v1.10.0")).unwrap().update_available);
        assert!(release_result("1.3.0-rc.1", release("v1.3.0")).unwrap().update_available);
        assert!(!release_result("1.3.0+build.1", release("v1.3.0+build.2")).unwrap().update_available);
        assert!(!release_result("2.0.0", release("v1.99.0")).unwrap().update_available);
    }

    #[test]
    fn ignores_draft_and_prerelease_releases() {
        let mut draft = release("v2.0.0");
        draft.draft = true;
        let mut prerelease = release("v2.0.0");
        prerelease.prerelease = true;
        for candidate in [draft, prerelease, release("v2.0.0-rc.1")] {
            let result = release_result("1.3.0", candidate).unwrap();
            assert!(!result.update_available);
            assert!(!result.release_found);
        }
    }

    #[test]
    fn rejects_invalid_versions_and_constructs_repository_release_url() {
        for tag in ["1.3", "01.3.0", "1.3.0.0", "v1.3.0/path", "v1.3.0-01", "https://example.com"] {
            assert!(parse_version(tag).is_none(), "accepted {tag}");
        }
        let result = release_result("1.3.0", release("v1.4.0")).unwrap();
        assert_eq!(result.release_url, "https://github.com/duck28/transcriber-for-windows/releases/tag/v1.4.0");
        assert_eq!(result.latest_version, "1.4.0");
        let build_meta = release_result("1.3.0", release("v1.4.0+build.1")).unwrap();
        assert_eq!(build_meta.release_url, "https://github.com/duck28/transcriber-for-windows/releases/tag/v1.4.0%2Bbuild.1");
    }
}
