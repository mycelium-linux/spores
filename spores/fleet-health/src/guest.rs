//! The wasm guest: HTTP trigger + capability adapter for the fleet-health
//! policy in `lib.rs`.

use serde_json::json;
use soil::http::http as http_abi;
use soil::metrics::metrics as metrics_abi;
use soil::records::records::{self, Entry, Key};
use soil::time::time;
use soil::unibus::bus;
use wasi::http::types::{
    Fields, IncomingRequest, Method, OutgoingBody, OutgoingResponse, ResponseOutparam,
};

use crate::{HttpResponse, Metric, MetricKind, Notification, STATE_COLLECTION, STATE_SCHEMA};

wit_bindgen::generate!({ path: "wit", world: "fleet-health", generate_all });

const MAX_HTTP_BODY: u32 = 256 * 1024;
const DEFAULT_HTTP_INTERVAL_MS: &str = "60000";

struct Component;

export!(Component);

impl exports::wasi::http::incoming_handler::Guest for Component {
    fn handle(request: IncomingRequest, response_out: ResponseOutparam) {
        let method = request.method();
        let target = request.path_with_query().unwrap_or_else(|| "/".to_string());
        let (path, query) = target.split_once('?').unwrap_or((target.as_str(), ""));
        if !matches!(method, Method::Get) {
            answer(
                response_out,
                405,
                "text/plain; charset=utf-8",
                b"method not allowed\n",
            );
            return;
        }
        if path != "/check" {
            answer(
                response_out,
                404,
                "text/plain; charset=utf-8",
                b"not found\n",
            );
            return;
        }
        let args = match check_args(query) {
            Ok(args) => args,
            Err(error) => {
                let body = serde_json::to_vec(&json!({"ok": false, "error": error}))
                    .unwrap_or_else(|_| b"{\"ok\":false}".to_vec());
                answer(response_out, 400, "application/json; charset=utf-8", &body);
                return;
            }
        };
        match crate::execute(&args, &mut Capabilities) {
            Ok(outcome) => {
                let body = serde_json::to_vec(&outcome.snapshot)
                    .unwrap_or_else(|_| b"{\"ok\":false}".to_vec());
                answer(response_out, 200, "application/json; charset=utf-8", &body);
            }
            Err(error) => {
                let body = serde_json::to_vec(&json!({"ok": false, "error": error}))
                    .unwrap_or_else(|_| b"{\"ok\":false}".to_vec());
                answer(response_out, 500, "application/json; charset=utf-8", &body);
            }
        }
    }
}

fn check_args(query: &str) -> Result<Vec<String>, String> {
    let mut args = vec!["once".to_string()];
    let host = crate::query_value(query, "host").unwrap_or_else(|| "local".to_string());
    if host.trim().is_empty() {
        return Err("host must not be empty".to_string());
    }
    args.push("--host".into());
    args.push(host);
    let interval = crate::query_value(query, "min_interval_ms")
        .unwrap_or_else(|| DEFAULT_HTTP_INTERVAL_MS.to_string());
    args.push("--min-interval-ms".into());
    args.push(interval);
    for probe in crate::query_values(query, "probe") {
        args.push("--probe".into());
        args.push(probe);
    }
    for (name, flag) in [
        ("fail_threshold", "--fail-threshold"),
        ("recover_threshold", "--recover-threshold"),
        ("timeout_ms", "--timeout-ms"),
        ("now", "--now"),
    ] {
        if let Some(value) = crate::query_value(query, name) {
            args.push(flag.into());
            args.push(value);
        }
    }
    if crate::query_value(query, "no_notify")
        .is_some_and(|value| matches!(value.as_str(), "" | "1" | "true" | "yes"))
    {
        args.push("--no-notify".into());
    }
    Ok(args)
}

fn answer(response_out: ResponseOutparam, status: u16, content_type: &str, body: &[u8]) {
    let fields =
        Fields::from_list(&[("content-type".to_string(), content_type.as_bytes().to_vec())])
            .unwrap_or_else(|_| Fields::new());
    let _ = fields.set("cache-control", &[b"no-store".to_vec()]);
    let response = OutgoingResponse::new(fields);
    if response.set_status_code(status).is_err() {
        return;
    }
    let Ok(outgoing) = response.body() else {
        return;
    };
    ResponseOutparam::set(response_out, Ok(response));
    let Ok(stream) = outgoing.write() else {
        return;
    };
    for chunk in body.chunks(4096) {
        if stream.blocking_write_and_flush(chunk).is_err() {
            break;
        }
    }
    drop(stream);
    let _ = OutgoingBody::finish(outgoing, None);
}

struct Capabilities;

impl crate::Host for Capabilities {
    fn wall_clock_ms(&mut self) -> Result<u64, String> {
        time::wall_clock()
            .map(|value| value.unix_ms)
            .map_err(|error| format!("time wall-clock: {error:?}"))
    }

    fn monotonic_ms(&mut self) -> Result<u64, String> {
        time::monotonic_ms().map_err(|error| format!("time monotonic: {error:?}"))
    }

    fn http_get(&mut self, url: &str, timeout_ms: u32) -> Result<HttpResponse, String> {
        let response = http_abi::fetch(&http_abi::Request {
            url: url.to_string(),
            method: http_abi::Method::Get,
            headers: Vec::new(),
            body: None,
            credential: None,
            max_bytes: MAX_HTTP_BODY,
            timeout_ms,
        })
        .map_err(|error| match error {
            http_abi::Error::Denied => {
                "denied: host origin allowlist does not include this URL".to_string()
            }
            other => format!("http: {other:?}"),
        })?;
        Ok(HttpResponse {
            status: response.status,
        })
    }

    fn metric(&mut self, sample: Metric) -> Result<(), String> {
        let kind = match sample.kind {
            MetricKind::Counter => metrics_abi::Kind::Counter,
            MetricKind::Gauge => metrics_abi::Kind::Gauge,
        };
        metrics_abi::emit(&[metrics_abi::Sample {
            name: sample.name,
            kind,
            value: sample.value,
            help: sample.help,
            labels: sample.labels,
        }])
        .map_err(|error| format!("metrics: {error:?}"))
    }

    fn state_get(&mut self, id: &str) -> Result<Option<Vec<u8>>, String> {
        let key = Key {
            collection: STATE_COLLECTION.to_string(),
            id: id.to_string(),
        };
        match records::get(&key) {
            Ok(entry) if !entry.deleted => Ok(Some(entry.body)),
            Ok(_) => Ok(None),
            Err(records::Error::NotFound) => Ok(None),
            Err(error) => Err(format!("records get {id}: {error:?}")),
        }
    }

    fn state_put(&mut self, id: &str, body: &[u8]) -> Result<(), String> {
        records::upsert(&Entry {
            key: Key {
                collection: STATE_COLLECTION.to_string(),
                id: id.to_string(),
            },
            schema: STATE_SCHEMA.to_string(),
            revision: 0,
            updated_at_ms: 0,
            origin: String::new(),
            deleted: false,
            body: body.to_vec(),
        })
        .map_err(|error| format!("records upsert {id}: {error:?}"))?;
        Ok(())
    }

    fn bus_publish(&mut self, kind: &str, body: &[u8], ttl_ms: u64) -> Result<(), String> {
        bus::publish(kind, body, None, ttl_ms)
            .map_err(|error| format!("unibus {kind}: {error:?}"))?;
        Ok(())
    }

    fn notify_publish(&mut self, _notification: &Notification) -> Result<String, String> {
        Err("soil:notify host is not wired into this soil runner".to_string())
    }

    fn notify_update(&mut self, _id: &str, _notification: &Notification) -> Result<(), String> {
        Err("soil:notify host is not wired into this soil runner".to_string())
    }
}
