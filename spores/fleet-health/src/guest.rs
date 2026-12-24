//! The wasm guest: capability adapter for the fleet-health policy in `lib.rs`.

use std::cell::RefCell;

use serde_json::{json, Value};
use soil::http::http as http_abi;
use soil::metrics::metrics as metrics_abi;
use soil::notify::publisher;
use soil::notify::types::Priority as NotifyPriority;
use soil::records::records::{self, Entry, Key};
use soil::time::time;
use soil::unibus::bus;

use crate::{
    HttpResponse, Metric, MetricKind, Notification, Priority, STATE_COLLECTION, STATE_SCHEMA,
};

wit_bindgen::generate!({ path: "wit", world: "fleet-health", generate_all });

const MAX_HTTP_BODY: u32 = 4096;

thread_local! {
    static SNAPSHOT: RefCell<Value> = const { RefCell::new(Value::Null) };
}

struct Component;

export!(Component);

impl Guest for Component {
    fn run(args: Vec<String>) -> Result<(), String> {
        match crate::execute(&args, &mut Capabilities) {
            Ok(outcome) => {
                SNAPSHOT.with(|slot| *slot.borrow_mut() = outcome.snapshot);
                println!("{}", outcome.output);
                Ok(())
            }
            Err(error) => {
                SNAPSHOT.with(|slot| *slot.borrow_mut() = json!({"ok": false, "error": error}));
                Err(error)
            }
        }
    }

    fn snapshot() -> Result<Vec<u8>, String> {
        SNAPSHOT.with(|slot| {
            serde_json::to_vec(&*slot.borrow()).map_err(|error| format!("snapshot JSON: {error}"))
        })
    }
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

    fn notify_publish(&mut self, notification: &Notification) -> Result<String, String> {
        publisher::publish(&to_wit_notification(notification))
            .map_err(|error| format!("notify publish: {error:?}"))
    }

    fn notify_update(&mut self, id: &str, notification: &Notification) -> Result<(), String> {
        publisher::update(id, &to_wit_notification(notification))
            .map_err(|error| format!("notify update: {error:?}"))
    }
}

fn to_wit_notification(notification: &Notification) -> publisher::Notification {
    publisher::Notification {
        title: notification.title.clone(),
        body: notification.body.clone(),
        category: notification.category.clone(),
        thread: notification.thread.clone(),
        group_key: notification.group_key.clone(),
        expires_at_ms: None,
        priority_hint: Some(match notification.priority {
            Priority::Passive => NotifyPriority::Passive,
            Priority::Active => NotifyPriority::Active,
            Priority::Urgent => NotifyPriority::Urgent,
        }),
        sensitive: false,
        actions: Vec::new(),
        context: None,
    }
}
