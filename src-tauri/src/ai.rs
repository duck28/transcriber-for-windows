//! Optional local Ollama integration. Transcript data is only sent to a loopback server and a
//! model whose /api/show metadata confirms local weights. No download/cloud endpoint is exposed.

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, UNIX_EPOCH};
use tauri::State;

const MAX_RESPONSE: usize = 8 * 1024 * 1024;

#[derive(Default)]
pub struct AIState {
    cancelled: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AIRequest {
    request_id: String,
    endpoint: String,
    operation: String,
    #[serde(default)]
    model: String,
    #[serde(default)]
    messages: Value,
    #[serde(default)]
    format: Value,
    #[serde(default)]
    input: Vec<String>,
    #[serde(default)]
    keep_alive: Option<String>,
}

fn local_endpoint(endpoint: &str) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse(endpoint.trim()).map_err(|_| "Enter a local Ollama URL such as http://127.0.0.1:11434.".to_string())?;
    let host = url.host_str().unwrap_or("").trim_matches(['[', ']']);
    let local = host.eq_ignore_ascii_case("localhost") || host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback());
    if url.scheme() != "http" || !local || !url.username().is_empty() || url.password().is_some()
        || url.query().is_some() || url.fragment().is_some() || !matches!(url.path(), "" | "/") {
        return Err("Local AI requires an HTTP loopback URL without a path, credentials, or query.".into());
    }
    // Avoid DNS/proxy configuration silently turning localhost into an external server.
    if host.eq_ignore_ascii_case("localhost") {
        url.set_host(Some("127.0.0.1")).map_err(|e| e.to_string())?;
    }
    Ok(url)
}

fn is_remote(value: &Value) -> bool {
    ["remote_host", "remote_model"].iter().any(|key| value.get(key).and_then(Value::as_str).is_some_and(|s| !s.is_empty()))
}

fn local_weights(value: &Value) -> bool {
    !is_remote(value) && value.get("model_info").and_then(Value::as_object).is_some_and(|info| !info.is_empty())
}

async fn call(client: &reqwest::Client, base: &reqwest::Url, path: &str, body: Option<Value>) -> Result<Value, String> {
    let url = base.join(path).map_err(|e| e.to_string())?;
    let request = match body {
        Some(body) => client.post(url).header("Content-Type", "application/json").body(body.to_string()),
        None => client.get(url),
    };
    let response = request.send().await.map_err(|e| {
        if e.is_connect() { "Cannot reach Ollama. Start Ollama locally, then refresh the model list.".into() }
        else if e.is_timeout() { "Ollama took too long to respond. Try a smaller local model or shorter transcript.".into() }
        else { format!("The local Ollama request failed: {e}") }
    })?;
    let status = response.status();
    let mut stream = response.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(part) = stream.next().await {
        let part = part.map_err(|e| format!("Ollama's response was interrupted: {e}"))?;
        if bytes.len() + part.len() > MAX_RESPONSE { return Err("Ollama's response is too large. Try a shorter transcript.".into()); }
        bytes.extend_from_slice(&part);
    }
    let value: Value = serde_json::from_slice(&bytes).map_err(|_| "The local server did not return valid Ollama JSON.".to_string())?;
    if !status.is_success() {
        let message = value.get("error").and_then(Value::as_str).unwrap_or("The local request failed.");
        return Err(format!("Ollama: {message}"));
    }
    if is_remote(&value) { return Err("Ollama returned a cloud model. Select a model with local weights.".into()); }
    Ok(value)
}

async fn perform(request: AIRequest) -> Result<Value, String> {
    let endpoint = local_endpoint(&request.endpoint)?;
    let client = reqwest::Client::builder().no_proxy().redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(4)).timeout(Duration::from_secs(600))
        .build().map_err(|e| e.to_string())?;
    if request.operation == "models" {
        let result = call(&client, &endpoint, "api/tags", None).await?;
        let models: Vec<Value> = result.get("models").and_then(Value::as_array).ok_or("Ollama's model list is invalid.")?
            .iter().filter(|model| !is_remote(model))
            .filter(|model| model.get("name").and_then(Value::as_str).is_some_and(|name| !name.ends_with(":cloud")))
            .map(|model| json!({"name": model["name"], "size": model["size"]})).collect();
        return Ok(json!({"models": models}));
    }
    if !matches!(request.operation.as_str(), "chat" | "embed") { return Err("Unknown local AI operation.".into()); }
    let model = request.model.trim();
    if model.is_empty() { return Err("Choose an installed local model in Settings › Local AI.".into()); }
    if model.ends_with(":cloud") || model.contains("://") { return Err("Cloud models are unavailable. Choose an installed local model.".into()); }
    // Verify before sending any transcript text; a locally listed tag can be a cloud alias.
    let metadata = call(&client, &endpoint, "api/show", Some(json!({"model": model}))).await?;
    if !local_weights(&metadata) { return Err("This model has no verified local weights. Choose a downloaded local Ollama model.".into()); }
    let body = if request.operation == "chat" {
        if !request.messages.is_array() || request.messages.to_string().len() > 100_000 || !request.format.is_object() {
            return Err("The AI prompt is invalid or too large. Try a smaller transcript selection.".into());
        }
        json!({"model": model, "messages": request.messages, "format": request.format,
            "stream": false, "think": false, "keep_alive": "0", "options": {"temperature": 0, "num_ctx": 16384, "num_predict": 8192}})
    } else {
        if request.input.is_empty() || request.input.len() > 32 || request.input.iter().map(String::len).sum::<usize>() > 100_000 {
            return Err("The embedding batch is empty or too large.".into());
        }
        let keep_alive = if request.keep_alive.as_deref() == Some("2m") { "2m" } else { "0" };
        json!({"model": model, "input": request.input, "truncate": false, "keep_alive": keep_alive})
    };
    call(&client, &endpoint, if request.operation == "chat" { "api/chat" } else { "api/embed" }, Some(body)).await
}

#[tauri::command]
pub async fn ai_request(request: AIRequest, state: State<'_, AIState>) -> Result<Value, String> {
    if request.request_id.is_empty() || request.request_id.len() > 100 { return Err("Invalid AI request identifier.".into()); }
    let id = request.request_id.clone();
    let cancelled = {
        let mut active = state.cancelled.lock().map_err(|_| "The local AI request state is unavailable.")?;
        active.entry(id.clone()).or_insert_with(|| Arc::new(AtomicBool::new(false))).clone()
    };
    let cancel = async {
        loop {
            if cancelled.load(Ordering::SeqCst) { return; }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
    };
    let result = tokio::select! {
        biased;
        _ = cancel => Err("Cancelled".into()),
        result = perform(request) => result,
    };
    if let Ok(mut active) = state.cancelled.lock() { active.remove(&id); }
    result
}

#[tauri::command]
pub fn ai_cancel_request(request_id: String, state: State<'_, AIState>) {
    if let Ok(mut active) = state.cancelled.lock() {
        // A Cancel event can arrive just before its request begins.
        if active.len() > 128 { active.retain(|_, flag| !flag.load(Ordering::SeqCst)); }
        active.entry(request_id).or_insert_with(|| Arc::new(AtomicBool::new(false))).store(true, Ordering::SeqCst);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryDocument { path: String, title: String, text: String, modified: u64 }

fn read_library(folder: &Path) -> Result<Vec<LibraryDocument>, String> {
    let root = folder.canonicalize().map_err(|_| "The transcript folder could not be opened.".to_string())?;
    if !root.is_dir() { return Err("Choose a transcript folder.".into()); }
    let mut pending: Vec<PathBuf> = vec![root.clone()];
    let mut documents = Vec::new();
    let mut bytes = 0u64;
    let mut visited = 0usize;
    while let Some(folder) = pending.pop() {
        for entry in std::fs::read_dir(folder).map_err(|e| e.to_string())?.flatten() {
            visited += 1;
            if visited > 10_000 { return Err("This folder contains too many files. Choose a smaller transcript folder.".into()); }
            let kind = match entry.file_type() { Ok(kind) => kind, Err(_) => continue };
            if kind.is_symlink() { continue; }
            let path = entry.path();
            let canonical = match path.canonicalize() { Ok(path) if path.starts_with(&root) => path, _ => continue };
            if kind.is_dir() { pending.push(canonical); continue; }
            if !kind.is_file() || !path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("txt")) { continue; }
            let metadata = entry.metadata().map_err(|e| e.to_string())?;
            if metadata.len() > 2 * 1024 * 1024 { return Err(format!("{} is too large for local library search.", path.display())); }
            bytes += metadata.len();
            if bytes > 10 * 1024 * 1024 || documents.len() >= 500 {
                return Err("Search supports up to 500 transcripts / 10 MB. Choose a smaller folder.".into());
            }
            let text = std::fs::read_to_string(&canonical).map_err(|_| format!("{} is not a UTF-8 transcript.", path.display()))?;
            if text.trim().is_empty() { continue; }
            documents.push(LibraryDocument {
                title: path.file_stem().unwrap_or_default().to_string_lossy().to_string(),
                path: canonical.to_string_lossy().to_string(), text,
                modified: metadata.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|t| t.as_millis() as u64).unwrap_or(0),
            });
        }
    }
    documents.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(documents)
}

#[tauri::command]
pub async fn ai_library_documents(folder: String) -> Result<Vec<LibraryDocument>, String> {
    tauri::async_runtime::spawn_blocking(move || read_library(Path::new(&folder))).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn server(responses: Vec<Value>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let task = std::thread::spawn(move || {
            let mut requests = Vec::new();
            for response in responses {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut bytes = Vec::new();
                loop {
                    let mut buffer = [0; 4096];
                    let read = stream.read(&mut buffer).unwrap();
                    if read == 0 { break; }
                    bytes.extend_from_slice(&buffer[..read]);
                    if let Some(header_end) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
                        let headers = String::from_utf8_lossy(&bytes[..header_end]);
                        let length: usize = headers.lines().find_map(|line| {
                            let (key, value) = line.split_once(':')?;
                            if key.eq_ignore_ascii_case("content-length") { value.trim().parse().ok() } else { None }
                        }).unwrap_or(0);
                        if bytes.len() >= header_end + 4 + length { break; }
                    }
                }
                requests.push(String::from_utf8(bytes).unwrap());
                let body = response.to_string();
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}", body.len(), body).unwrap();
            }
            requests
        });
        (endpoint, task)
    }

    fn chat_request(endpoint: String) -> AIRequest {
        AIRequest { request_id: "test-request".into(), endpoint, operation: "chat".into(), model: "local-test:latest".into(),
            messages: json!([{"role": "user", "content": "Private transcript text."}]), format: json!({"type": "object"}),
            input: Vec::new(), keep_alive: None }
    }

    #[test]
    fn endpoints_are_strictly_loopback() {
        for endpoint in ["http://127.0.0.1:11434", "http://localhost:11434/", "http://[::1]:11434"] {
            assert!(local_endpoint(endpoint).is_ok(), "{endpoint}");
        }
        for endpoint in ["https://localhost:11434", "http://example.com", "http://127.0.0.1.evil.test", "http://localhost/api", "http://user@localhost", "http://localhost/?url=evil"] {
            assert!(local_endpoint(endpoint).is_err(), "{endpoint}");
        }
        assert_eq!(local_endpoint("http://localhost:11434").unwrap().host_str(), Some("127.0.0.1"));
    }

    #[tokio::test]
    async fn cloud_alias_never_receives_transcript_text() {
        let (endpoint, task) = server(vec![json!({"model_info": {"general.architecture": "llama"}, "remote_host": "https://ollama.com"})]);
        let error = perform(chat_request(endpoint)).await.unwrap_err();
        assert!(error.contains("cloud"));
        let requests = task.join().unwrap();
        assert_eq!(requests.len(), 1);
        assert!(requests[0].starts_with("POST /api/show "));
        assert!(!requests[0].contains("Private transcript text."));
    }

    #[tokio::test]
    async fn local_weights_are_verified_then_structured_chat_is_sent() {
        let (endpoint, task) = server(vec![json!({"model_info": {"general.architecture": "llama"}}),
            json!({"message": {"content": "{\"summary\":[]}"}, "done": true})]);
        let result = perform(chat_request(endpoint)).await.unwrap();
        assert_eq!(result["done"], true);
        let requests = task.join().unwrap();
        assert_eq!(requests.len(), 2);
        assert!(requests[0].starts_with("POST /api/show "));
        assert!(!requests[0].contains("Private transcript text."));
        assert!(requests[1].starts_with("POST /api/chat "));
        let payload: Value = serde_json::from_str(requests[1].split("\r\n\r\n").nth(1).unwrap()).unwrap();
        assert_eq!(payload["messages"][0]["content"], "Private transcript text.");
        assert_eq!(payload["format"]["type"], "object");
        assert_eq!(payload["stream"], false);
        assert_eq!(payload["think"], false);
        assert_eq!(payload["keep_alive"], "0");
    }

    #[test]
    fn library_scan_reads_nested_transcripts_without_audio_or_escape_links() {
        let temporary = std::env::temp_dir().join(format!("transcriber-ai-test-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        std::fs::create_dir_all(temporary.join("nested")).unwrap();
        std::fs::write(temporary.join("nested/meeting.txt"), "[00:05] Approved the release.").unwrap();
        std::fs::write(temporary.join("audio.wav"), [0, 1, 2]).unwrap();
        std::fs::write(temporary.join("empty.txt"), " ").unwrap();
        let result = read_library(&temporary).unwrap();
        assert_eq!(result.len(), 1);
        assert_eq!(result[0].title, "meeting");
        assert_eq!(result[0].text, "[00:05] Approved the release.");
        assert!(Path::new(&result[0].path).starts_with(temporary.canonicalize().unwrap()));
        // Verify the generated absolute cleanup target stays inside the system temporary folder.
        let cleanup = temporary.canonicalize().unwrap();
        assert!(cleanup.starts_with(std::env::temp_dir().canonicalize().unwrap()));
        assert!(cleanup.file_name().unwrap().to_string_lossy().starts_with("transcriber-ai-test-"));
        std::fs::remove_dir_all(cleanup).unwrap();
    }
}
