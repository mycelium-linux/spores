//! End-to-end HTTP proof for the Docs + Sheets slice.
//!
//! The browser test and this test exercise the same routes. It covers the
//! acceptance path, the stable VFS workbook reference, and the Desktop scope
//! guard without requiring a production service or a second engine.
use std::{
    collections::BTreeMap,
    io::{Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    sync::{Arc, Mutex},
    thread,
};

use serde_json::{json, Value};
use sheets_spore::{
    docs::{DocStore, StoreError},
    server::serve,
};

fn start() -> (tempfile::TempDir, SocketAddr) {
    let temp = tempfile::tempdir().unwrap();
    let cas = temp.path().join("cas");
    let store = DocStore::open_with_cas(temp.path().join("vfs"), Some(&cas)).unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    thread::spawn(move || {
        serve(
            listener,
            Arc::new(Mutex::new(store)),
            Some("personal".into()),
        )
        .unwrap();
    });
    (temp, address)
}

fn request(
    address: SocketAddr,
    method: &str,
    path: &str,
    body: Option<&Value>,
    desktop: Option<&str>,
) -> (u16, Value) {
    let mut stream = TcpStream::connect(address).unwrap();
    let body = body
        .map(|body| serde_json::to_vec(body).unwrap())
        .unwrap_or_default();
    let mut request = format!(
        "{method} {path} HTTP/1.1\r\nHost: docs.test\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    if let Some(desktop) = desktop {
        request.push_str(&format!("X-Fungos-Desktop: {desktop}\r\n"));
    }
    request.push_str("\r\n");
    stream.write_all(request.as_bytes()).unwrap();
    stream.write_all(&body).unwrap();
    let mut response = Vec::new();
    stream.read_to_end(&mut response).unwrap();
    let text = String::from_utf8(response).unwrap();
    let (head, body) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
    let status = head
        .split_whitespace()
        .nth(1)
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    let value = serde_json::from_str(body).unwrap_or_else(|_| json!({"raw": body}));
    (status, value)
}

#[test]
fn browser_contract_recalculates_and_reopens_from_vfs() {
    let (temp, address) = start();
    let (status, sample) = request(address, "POST", "/api/sample", None, Some("personal"));
    assert_eq!(status, 201, "{sample}");
    let id = sample["id"].as_str().unwrap().to_string();
    let sheet_ref = sample["blocks"]
        .as_array()
        .unwrap()
        .iter()
        .find_map(|block| {
            (block["type"] == "sheet").then(|| block["sheet_ref"].as_str().unwrap().to_string())
        })
        .expect("sample has a sheet block");
    assert_eq!(sample["sheets"][&sheet_ref]["values"]["A3"], json!(5.0));

    let sheet = &sample["sheets"][&sheet_ref];
    let cells = BTreeMap::from([
        ("A1".to_string(), "2".to_string()),
        ("A2".to_string(), "8".to_string()),
        ("A3".to_string(), "=SUM(A1:A2)".to_string()),
    ]);
    let (status, recalculated) = request(
        address,
        "POST",
        &format!("/api/docs/{id}/sheet"),
        Some(&json!({
            "sheet_ref": sheet_ref,
            "base_content_id": sheet["content_id"],
            "cells": cells,
        })),
        Some("personal"),
    );
    assert_eq!(status, 200, "{recalculated}");
    assert_eq!(recalculated["values"]["A3"], json!(10.0));

    let (status, reopened) = request(
        address,
        "GET",
        &format!("/api/docs/{id}"),
        None,
        Some("personal"),
    );
    assert_eq!(status, 200, "{reopened}");
    assert_eq!(reopened["sheets"][&sheet_ref]["cells"]["A2"], json!("8"));
    assert_eq!(
        reopened["sheets"][&sheet_ref]["cells"]["A3"],
        json!("=SUM(A1:A2)")
    );
    assert_eq!(reopened["sheets"][&sheet_ref]["values"]["A3"], json!(10.0));

    // The document and workbook are both VFS objects. The sheet block holds a
    // stable reference, not a copy of the workbook.
    let cas = temp.path().join("cas");
    let mut store = DocStore::open_with_cas(temp.path().join("vfs"), Some(&cas)).unwrap();
    let doc = String::from_utf8(store.read_bytes(&format!("docs/{id}.json")).unwrap()).unwrap();
    let workbook = String::from_utf8(store.read_bytes(&sheet_ref).unwrap()).unwrap();
    assert!(doc.contains(&sheet_ref));
    assert!(workbook.contains("=SUM(A1:A2)"));
    assert!(workbook.contains("\"A3\": 10.0"));

    // A Desktop header is a scope guard, not an SSO claim. Both a foreign
    // Desktop and a missing scope fail closed on this surface.
    let (status, _) = request(
        address,
        "GET",
        &format!("/api/docs/{id}"),
        None,
        Some("fpl"),
    );
    assert_eq!(status, 403);
    let (status, _) = request(address, "GET", &format!("/api/docs/{id}"), None, None);
    assert_eq!(status, 403);

    // A stale writer loses to the VFS fence instead of silently replacing the
    // newer document.
    let doc = store.load(&id).unwrap();
    let stale = doc.content_id.clone();
    let as_doc = |title: &str, view: &sheets_spore::docs::DocView| sheets_spore::docs::Doc {
        schema: "fungos.doc/browser@1".into(),
        id: view.id.clone(),
        title: title.into(),
        blocks: view.blocks.clone(),
        updated_at_ms: view.updated_at_ms,
    };
    store
        .save_doc(&id, as_doc("newer", &doc), Some(&stale))
        .unwrap();
    let error = store
        .save_doc(&id, as_doc("stale", &doc), Some(&stale))
        .unwrap_err();
    assert!(matches!(error, StoreError::Conflict(_)));
}
