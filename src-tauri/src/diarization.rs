//! Optional offline speaker analysis. The Python worker never downloads models or contacts a service.
use serde::Deserialize;
use serde_json::Value;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncReadExt;

static ACTIVE: Mutex<Option<(String, Arc<AtomicBool>)>> = Mutex::new(None);
static PENDING_CANCEL: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiarizationOptions {
    request_id: String,
    audio_path: String,
    python_path: String,
    model_folder: String,
    speakers: u32,
}

struct Job {
    cancel: Arc<AtomicBool>,
    folder: PathBuf,
}

impl Drop for Job {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.folder);
        let mut active = ACTIVE.lock().unwrap();
        if active.as_ref().is_some_and(|(_, value)| Arc::ptr_eq(value, &self.cancel)) { *active = None; }
    }
}

#[tauri::command]
pub fn cancel_diarization(request_id: Option<String>) {
    let active = ACTIVE.lock().unwrap();
    if let Some((id, cancel)) = active.as_ref() {
        if request_id.as_ref().is_none_or(|requested| requested == id) {
            cancel.store(true, Ordering::SeqCst);
            return;
        }
    }
    drop(active);
    if let Some(id) = request_id.filter(|id| !id.is_empty() && id.len() <= 100) {
        let mut pending = PENDING_CANCEL.lock().unwrap();
        if pending.len() >= 128 { pending.remove(0); }
        if !pending.contains(&id) { pending.push(id); }
    }
}

#[tauri::command]
pub async fn diarize_audio(options: DiarizationOptions) -> Result<Value, String> {
    if options.request_id.is_empty() || options.request_id.len() > 100 { return Err("Invalid speaker request identifier.".into()); }
    {
        let mut pending = PENDING_CANCEL.lock().unwrap();
        if let Some(index) = pending.iter().position(|id| id == &options.request_id) {
            pending.remove(index);
            return Err("Speaker analysis cancelled.".into());
        }
    }
    if options.speakers > 32 { return Err("Choose 0–32 speakers (0 detects the count automatically).".into()); }
    if !std::path::Path::new(&options.audio_path).is_file() { return Err("Choose the audio file that produced this transcript.".into()); }
    let models = PathBuf::from(&options.model_folder);
    if !models.join("segmentation.onnx").is_file() || !models.join("embedding.onnx").is_file() {
        return Err("The speaker model folder must contain segmentation.onnx and embedding.onnx. See README for setup.".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = ACTIVE.lock().unwrap();
        if active.is_some() { return Err("Speaker analysis is already running. Cancel it before starting again.".into()); }
        *active = Some((options.request_id.clone(), cancel.clone()));
    }
    {
        // Close the race where cancellation arrived between validation and registering the active job.
        let mut pending = PENDING_CANCEL.lock().unwrap();
        if let Some(index) = pending.iter().position(|id| id == &options.request_id) {
            pending.remove(index);
            cancel.store(true, Ordering::SeqCst);
        }
    }
    let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let job = Job { cancel, folder: std::env::temp_dir().join(format!("transcriber-speakers-{}-{nonce}", std::process::id())) };
    if job.cancel.load(Ordering::SeqCst) { return Err("Speaker analysis cancelled.".into()); }
    std::fs::create_dir(&job.folder).map_err(|e| e.to_string())?;
    let script = job.folder.join("transcriber_diarize.py");
    let output = job.folder.join("speakers.json");
    std::fs::write(&script, include_str!("../../scripts/transcriber_diarize.py")).map_err(|e| e.to_string())?;
    let python = if options.python_path.trim().is_empty() { "python" } else { options.python_path.trim() };
    let mut command = tokio::process::Command::new(python);
    command.arg(&script).arg("--audio").arg(&options.audio_path)
        .arg("--model-dir").arg(&options.model_folder).arg("--output").arg(&output)
        .arg("--speakers").arg(options.speakers.to_string())
        .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let mut child = command.spawn().map_err(|e| format!("Python couldn't start: {e}. Set the Python executable and install sherpa-onnx, numpy and soundfile."))?;
    let mut stderr = child.stderr.take().unwrap();
    // Drain the pipe while retaining a bounded diagnostic tail.
    let diagnostic = tokio::spawn(async move {
        let mut tail = Vec::new();
        let mut block = [0u8; 2048];
        while let Ok(count) = stderr.read(&mut block).await {
            if count == 0 { break; }
            tail.extend_from_slice(&block[..count]);
            if tail.len() > 8192 { tail.drain(..tail.len() - 8192); }
        }
        String::from_utf8_lossy(&tail).into_owned()
    });
    let started = Instant::now();
    let status = loop {
        if job.cancel.load(Ordering::SeqCst) || started.elapsed() > Duration::from_secs(1800) {
            stop_process_tree(&mut child).await;
            let _ = diagnostic.await;
            return Err(if job.cancel.load(Ordering::SeqCst) { "Speaker analysis cancelled." } else { "Speaker analysis exceeded 30 minutes. Try a shorter recording." }.into());
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? { break status; }
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    let detail = diagnostic.await.unwrap_or_default();
    if !status.success() { return Err(format!("Speaker analysis failed. {}", detail.trim())); }
    if std::fs::metadata(&output).map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
        return Err("Speaker result is too large.".into());
    }
    let value: Value = serde_json::from_slice(&std::fs::read(&output).map_err(|e| e.to_string())?).map_err(|e| format!("Invalid speaker result: {e}"))?;
    validate_result(&value)?;
    Ok(value)
}

async fn stop_process_tree(child: &mut tokio::process::Child) {
    // TerminateProcess cannot run Python's SIGTERM cleanup; explicitly stop FFmpeg descendants too.
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let mut command = tokio::process::Command::new("taskkill.exe");
        command.args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x0800_0000).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
        let _ = tokio::time::timeout(Duration::from_secs(5), command.status()).await;
    }
    let _ = child.kill().await;
}

fn validate_result(value: &Value) -> Result<(), String> {
    let segments = value.get("segments").and_then(Value::as_array).ok_or("Speaker result has no segments.")?;
    let mut previous = 0.0;
    for segment in segments {
        let start = segment.get("start").and_then(Value::as_f64).ok_or("Invalid speaker start.")?;
        let end = segment.get("end").and_then(Value::as_f64).ok_or("Invalid speaker end.")?;
        let speaker = segment.get("speaker").and_then(Value::as_str).ok_or("Invalid speaker label.")?;
        if !start.is_finite() || !end.is_finite() || start < previous || end <= start || speaker.is_empty() || speaker.len() > 80 {
            return Err("Speaker result contains invalid times or labels.".into());
        }
        previous = start;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn cancellation_before_launch_is_scoped_to_its_request() {
        let cancelled_id = "speaker-cancel-before-launch".to_string();
        cancel_diarization(Some(cancelled_id.clone()));
        let options = |request_id| DiarizationOptions {
            request_id, audio_path: String::new(), python_path: String::new(), model_folder: String::new(), speakers: 0,
        };
        assert!(diarize_audio(options("different-speaker-request".into())).await.unwrap_err().contains("Choose the audio"));
        assert_eq!(diarize_audio(options(cancelled_id)).await.unwrap_err(), "Speaker analysis cancelled.");
    }

    #[test]
    fn validates_overlapping_turns_and_rejects_invalid_results() {
        assert!(validate_result(&json!({"segments":[{"start":0.0,"end":2.0,"speaker":"Speaker 1"},{"start":1.5,"end":3.0,"speaker":"Speaker 2"}]})).is_ok());
        for value in [json!({}), json!({"segments":[{"start":-1,"end":2,"speaker":"Speaker 1"}]}), json!({"segments":[{"start":2,"end":1,"speaker":"Speaker 1"}]}), json!({"segments":[{"start":0,"end":1,"speaker":""}]})] {
            assert!(validate_result(&value).is_err());
        }
    }
}
