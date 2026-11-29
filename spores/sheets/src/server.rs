//! A bounded browser surface for the document store.
//!
//! This is a host for the existing Sheets/IronCalc model and the existing VFS,
//! not a new storage layer. It deliberately stays single-editor: there is no
//! document CRDT WIT yet, and a UI that claimed live collaboration over
//! last-writer-wins would be lying.
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::{Arc, Mutex},
};

use serde_json::{json, Value};

use crate::docs::{Doc, DocStore, StoreError};

const INDEX: &str = include_str!("../web/index.html");
const APP_JS: &str = include_str!("../web/app.js");
const STYLE_CSS: &str = include_str!("../web/style.css");
const MAX_BODY: usize = 2 * 1024 * 1024;

#[derive(Debug)]
struct Request {
    method: String,
    target: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

/// Serve until the listener is closed. `desktop` is a scope guard used by the
/// existing web/frontdoor surface; it is not a substitute for SSO.
pub fn serve(
    listener: TcpListener,
    store: Arc<Mutex<DocStore>>,
    desktop: Option<String>,
) -> Result<(), String> {
    for stream in listener.incoming() {
        let stream = stream.map_err(|error| format!("accept: {error}"))?;
        let store = Arc::clone(&store);
        let desktop = desktop.clone();
        std::thread::spawn(move || {
            if let Err(error) = handle(stream, &store, desktop.as_deref()) {
                eprintln!("docs-serve: {error}");
            }
        });
    }
    Ok(())
}

fn handle(
    mut stream: TcpStream,
    store: &Arc<Mutex<DocStore>>,
    desktop: Option<&str>,
) -> Result<(), String> {
    let Some(request) = read_request(&mut stream)? else {
        return Ok(());
    };
    let (path, _query) = request
        .target
        .split_once('?')
        .unwrap_or((&request.target, ""));
    let origin = request.headers.get("origin").map(String::as_str);

    // Static assets are how a browser enters. API calls are scoped.
    if request.method == "GET" && (path == "/" || path == "/index.html") {
        return respond(
            &mut stream,
            200,
            "text/html; charset=utf-8",
            INDEX.as_bytes(),
            origin,
        );
    }
    if request.method == "GET" && path == "/app.js" {
        return respond(
            &mut stream,
            200,
            "text/javascript; charset=utf-8",
            APP_JS.as_bytes(),
            origin,
        );
    }
    if request.method == "GET" && path == "/style.css" {
        return respond(
            &mut stream,
            200,
            "text/css; charset=utf-8",
            STYLE_CSS.as_bytes(),
            origin,
        );
    }
    if request.method == "GET" && path == "/api/health" {
        return json_response(&mut stream, 200, &json!({"ok": true}), origin);
    }
    if request.method == "GET" && path == "/api/config" {
        return json_response(
            &mut stream,
            200,
            &json!({"desktop": desktop, "surface": "docs"}),
            origin,
        );
    }

    if let Some(required) = desktop {
        let supplied = request
            .headers
            .get("x-fungos-desktop")
            .map(String::as_str)
            .unwrap_or_default();
        if supplied != required {
            return json_response(
                &mut stream,
                403,
                &json!({"error": "unauthorized Desktop"}),
                origin,
            );
        }
    }

    match (request.method.as_str(), path) {
        ("GET", "/api/docs") => {
            let mut store = store.lock().map_err(|_| "store lock".to_string())?;
            match store.list() {
                Ok(docs) => json_response(&mut stream, 200, &json!({"documents": docs}), origin),
                Err(error) => store_error(&mut stream, error, origin),
            }
        }
        ("POST", "/api/docs") => {
            let body = parse_body(&request)?;
            let title = body
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Untitled document");
            let mut store = store.lock().map_err(|_| "store lock".to_string())?;
            match store.create(title) {
                Ok(doc) => json_response(&mut stream, 201, &doc, origin),
                Err(error) => store_error(&mut stream, error, origin),
            }
        }
        ("POST", "/api/sample") => {
            let mut store = store.lock().map_err(|_| "store lock".to_string())?;
            match store.create_sample() {
                Ok(doc) => json_response(&mut stream, 201, &doc, origin),
                Err(error) => store_error(&mut stream, error, origin),
            }
        }
        ("GET", path) if path.starts_with("/api/docs/") => {
            let id = path.trim_start_matches("/api/docs/");
            if id.is_empty() || id.contains('/') {
                return json_response(&mut stream, 404, &json!({"error": "not found"}), origin);
            }
            let mut store = store.lock().map_err(|_| "store lock".to_string())?;
            match store.load(id) {
                Ok(doc) => json_response(&mut stream, 200, &doc, origin),
                Err(error) => store_error(&mut stream, error, origin),
            }
        }
        ("PUT", path) if path.starts_with("/api/docs/") => {
            let id = path.trim_start_matches("/api/docs/");
            if id.is_empty() || id.contains('/') {
                return json_response(&mut stream, 404, &json!({"error": "not found"}), origin);
            }
            let body = parse_body(&request)?;
            let base = body
                .get("base_content_id")
                .and_then(Value::as_str)
                .map(str::to_owned);
            let doc_value = body.get("doc").cloned().unwrap_or(body);
            let doc: Doc = serde_json::from_value(doc_value)
                .map_err(|error| format!("document JSON: {error}"))?;
            let mut store = store.lock().map_err(|_| "store lock".to_string())?;
            match store.save_doc(id, doc, base.as_deref()) {
                Ok(doc) => json_response(&mut stream, 200, &doc, origin),
                Err(error) => store_error(&mut stream, error, origin),
            }
        }
        ("POST", path) if path.starts_with("/api/docs/") && path.ends_with("/sheet") => {
            let id = path
                .trim_start_matches("/api/docs/")
                .trim_end_matches("/sheet")
                .trim_end_matches('/');
            if id.is_empty() || id.contains('/') {
                return json_response(&mut stream, 404, &json!({"error": "not found"}), origin);
            }
            let body = parse_body(&request)?;
            let sheet_ref = body
                .get("sheet_ref")
                .and_then(Value::as_str)
                .ok_or("sheet_ref is required")?;
            let base = body.get("base_content_id").and_then(Value::as_str);
            let cells = body
                .get("cells")
                .and_then(Value::as_object)
                .ok_or("cells is required")?
                .iter()
                .map(|(address, value)| {
                    let value = value
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| value.to_string());
                    (address.clone(), value)
                })
                .collect();
            let mut store = store.lock().map_err(|_| "store lock".to_string())?;
            match store.save_sheet(id, sheet_ref, cells, base) {
                Ok(sheet) => json_response(&mut stream, 200, &sheet, origin),
                Err(error) => store_error(&mut stream, error, origin),
            }
        }
        _ => json_response(&mut stream, 404, &json!({"error": "not found"}), origin),
    }
}

fn parse_body(request: &Request) -> Result<Value, String> {
    serde_json::from_slice(&request.body).map_err(|error| format!("request JSON: {error}"))
}

fn store_error(
    stream: &mut TcpStream,
    error: StoreError,
    origin: Option<&str>,
) -> Result<(), String> {
    let status = match error {
        StoreError::NotFound(_) => 404,
        StoreError::Conflict(_) => 409,
        StoreError::Invalid(_) => 400,
        StoreError::Io(_) => 500,
    };
    json_response(stream, status, &json!({"error": error.to_string()}), origin)
}

fn read_request(stream: &mut TcpStream) -> Result<Option<Request>, String> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|error| error.to_string())?);
    let mut line = String::new();
    if reader
        .read_line(&mut line)
        .map_err(|error| error.to_string())?
        == 0
    {
        return Ok(None);
    }
    let mut parts = line.split_whitespace();
    let method = parts.next().ok_or("missing method")?.to_string();
    let target = parts.next().ok_or("missing target")?.to_string();
    let mut headers = HashMap::new();
    loop {
        line.clear();
        if reader
            .read_line(&mut line)
            .map_err(|error| error.to_string())?
            == 0
        {
            break;
        }
        let line = line.trim_end_matches(['\r', '\n']);
        if line.is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            headers.insert(name.trim().to_ascii_lowercase(), value.trim().to_string());
        }
    }
    let length = headers
        .get("content-length")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(0);
    if length > MAX_BODY {
        return Err("request body is too large".into());
    }
    let mut body = vec![0u8; length];
    reader
        .read_exact(&mut body)
        .map_err(|error| error.to_string())?;
    Ok(Some(Request {
        method,
        target,
        headers,
        body,
    }))
}

fn json_response<T: serde::Serialize>(
    stream: &mut TcpStream,
    status: u16,
    value: &T,
    origin: Option<&str>,
) -> Result<(), String> {
    let body = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    respond(
        stream,
        status,
        "application/json; charset=utf-8",
        &body,
        origin,
    )
}

fn respond(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
    origin: Option<&str>,
) -> Result<(), String> {
    let reason = match status {
        200 => "OK",
        201 => "Created",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        409 => "Conflict",
        413 => "Payload Too Large",
        _ => "Internal Server Error",
    };
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n",
        body.len()
    );
    if let Some(origin) = origin {
        head.push_str(&format!("Access-Control-Allow-Origin: {origin}\r\n"));
    }
    head.push_str("\r\n");
    stream
        .write_all(head.as_bytes())
        .map_err(|error| error.to_string())?;
    stream.write_all(body).map_err(|error| error.to_string())?;
    stream.flush().map_err(|error| error.to_string())
}

/// Convenience for tests and small local demos: create the sample if the
/// workspace has no document yet.
pub fn seed_sample(store: &mut DocStore) -> Result<(), String> {
    if store.list().map_err(|error| error.to_string())?.is_empty() {
        store.create_sample().map_err(|error| error.to_string())?;
    }
    Ok(())
}
