//! Fleet health: bounded HTTP checks -> `soil:metrics`, change-only Unibus
//! health and alert frames, and durable tray notifications.
//!
//! This is the Spore successor to the `fpl-node-health` shell script. The
//! policy lives here and is host-testable; `guest.rs` is the wasm capability
//! adapter. Missing/stale state is never called healthy: every run records what
//! it observed, and only real transitions leave the host.

#[cfg(target_arch = "wasm32")]
mod guest;

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[cfg(not(target_arch = "wasm32"))]
use wit_bindgen as _;

pub const SOURCE: &str = "dev.fungos.fleet-health";
pub const HEALTH_KIND: &str = "fpl.node.health.v1";
pub const ALERT_KIND: &str = "soil.metrics.alert.v1";
pub const ALERT_SCHEMA: &str = "soil.metrics.alert.v1";
pub const STATE_COLLECTION: &str = "fleet/health.state@1";
pub const STATE_SCHEMA: &str = "fleet.health.state.v1";

/// The public endpoints checked when no `--probe` is supplied. The host still
/// decides whether an origin is allowed; a denied origin is a failed check,
/// not a silent pass.
pub const DEFAULT_PROBES: &[(&str, &str)] = &[
    ("fpl.dev", "https://fpl.dev/"),
    ("sso.fpl.dev", "https://sso.fpl.dev/login"),
    ("ai.fpl.dev", "https://ai.fpl.dev/health"),
    ("edge-canary.fpl.dev", "https://edge-canary.fpl.dev/"),
    ("mcp.fpl.dev", "https://mcp.fpl.dev/health"),
];

const MAX_DETAIL: usize = 240;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Probe {
    pub name: String,
    pub url: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MetricKind {
    Counter,
    Gauge,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Metric {
    pub name: String,
    pub kind: MetricKind,
    pub value: f64,
    pub help: Option<String>,
    pub labels: Vec<(String, String)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HttpResponse {
    pub status: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Priority {
    Passive,
    Active,
    Urgent,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Notification {
    pub title: String,
    pub body: String,
    pub category: String,
    pub thread: Option<String>,
    pub group_key: Option<String>,
    pub priority: Priority,
}

/// Host capabilities the Spore needs. Keeping them behind a trait lets the
/// policy tests exercise transitions, dedupe and alerting without wasm.
pub trait Host {
    fn wall_clock_ms(&mut self) -> Result<u64, String>;
    fn monotonic_ms(&mut self) -> Result<u64, String>;
    fn http_get(&mut self, url: &str, timeout_ms: u32) -> Result<HttpResponse, String>;
    /// A metric is a fact about work already done; callers may ignore refusal.
    fn metric(&mut self, sample: Metric) -> Result<(), String>;
    fn state_get(&mut self, id: &str) -> Result<Option<Vec<u8>>, String>;
    fn state_put(&mut self, id: &str, body: &[u8]) -> Result<(), String>;
    fn bus_publish(&mut self, kind: &str, body: &[u8], ttl_ms: u64) -> Result<(), String>;
    fn notify_publish(&mut self, notification: &Notification) -> Result<String, String>;
    fn notify_update(&mut self, id: &str, notification: &Notification) -> Result<(), String>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outcome {
    pub output: String,
    pub snapshot: Value,
}

#[derive(Debug, Clone)]
struct Args {
    command: String,
    host: String,
    probes: Vec<Probe>,
    fail_threshold: u32,
    recover_threshold: u32,
    timeout_ms: u32,
    min_interval_ms: u64,
    notify: bool,
    now: Option<u64>,
    help: bool,
}

impl Default for Args {
    fn default() -> Self {
        Self {
            command: "once".to_string(),
            host: "local".to_string(),
            probes: Vec::new(),
            fail_threshold: 2,
            recover_threshold: 2,
            timeout_ms: 10_000,
            min_interval_ms: 0,
            notify: true,
            now: None,
            help: false,
        }
    }
}

impl Args {
    fn parse(raw: &[String]) -> Result<Self, String> {
        let mut args = Self::default();
        let mut index = 0;
        if let Some(first) = raw.first() {
            if !first.starts_with('-') {
                args.command = first.clone();
                index = 1;
            }
        }
        let mut probes: Vec<Probe> = Vec::new();
        let mut probe_names: BTreeSet<String> = BTreeSet::new();
        while index < raw.len() {
            let flag = raw[index].as_str();
            if flag == "--help" || flag == "-h" {
                args.help = true;
                index += 1;
                continue;
            }
            if flag == "--no-notify" {
                args.notify = false;
                index += 1;
                continue;
            }
            let value = || {
                raw.get(index + 1)
                    .cloned()
                    .ok_or_else(|| format!("{flag} needs a value"))
            };
            match flag {
                "--host" => args.host = value()?,
                "--probe" => {
                    let entry = value()?;
                    let (name, url) = entry
                        .split_once('=')
                        .ok_or_else(|| "--probe expects NAME=URL".to_string())?;
                    if name.is_empty()
                        || !name
                            .chars()
                            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
                    {
                        return Err(format!("--probe name {name:?} is invalid"));
                    }
                    if !(url.starts_with("https://") || url.starts_with("http://")) {
                        return Err(format!("--probe URL for {name} must use http or https"));
                    }
                    if !probe_names.insert(name.to_string()) {
                        return Err(format!("duplicate --probe name {name:?}"));
                    }
                    probes.push(Probe {
                        name: name.to_string(),
                        url: url.to_string(),
                    });
                }
                "--fail-threshold" => {
                    args.fail_threshold = value()?
                        .parse()
                        .map_err(|_| "--fail-threshold must be a positive integer".to_string())?
                }
                "--recover-threshold" => {
                    args.recover_threshold = value()?
                        .parse()
                        .map_err(|_| "--recover-threshold must be a positive integer".to_string())?
                }
                "--timeout-ms" => {
                    args.timeout_ms = value()?
                        .parse()
                        .map_err(|_| "--timeout-ms must be a positive integer".to_string())?
                }
                "--min-interval-ms" => {
                    args.min_interval_ms = value()?.parse().map_err(|_| {
                        "--min-interval-ms must be a non-negative integer".to_string()
                    })?
                }
                "--now" => {
                    args.now = Some(
                        value()?
                            .parse()
                            .map_err(|_| "--now must be a Unix millisecond value".to_string())?,
                    )
                }
                other => return Err(format!("unknown argument {other:?}")),
            }
            index += 2;
        }
        if args.fail_threshold == 0 || args.recover_threshold == 0 || args.timeout_ms == 0 {
            return Err("thresholds and timeout must be positive".to_string());
        }
        if args.host.is_empty()
            || !args
                .host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        {
            return Err(format!("--host {:?} is invalid", args.host));
        }
        if probes.is_empty() {
            args.probes = DEFAULT_PROBES
                .iter()
                .map(|(name, url)| Probe {
                    name: (*name).to_string(),
                    url: (*url).to_string(),
                })
                .collect();
        } else {
            args.probes = probes;
        }
        match args.command.as_str() {
            "once" => Ok(args),
            other => Err(format!("unknown command {other:?}; expected once")),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct ProbeState {
    #[serde(default)]
    state: String,
    #[serde(default)]
    consecutive_failures: u32,
    #[serde(default)]
    consecutive_ok: u32,
    #[serde(default)]
    alert_state: String,
    #[serde(default)]
    alert_opened_at_ms: Option<u64>,
    #[serde(default)]
    alert_id: Option<String>,
    #[serde(default)]
    notification_id: Option<String>,
    #[serde(default)]
    last_detail: String,
    #[serde(default)]
    updated_at_ms: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct FleetState {
    #[serde(default)]
    state: String,
    #[serde(default)]
    detail: String,
    #[serde(default)]
    updated_at_ms: u64,
}

#[derive(Debug, Clone, Default)]
struct TargetHostRollup {
    probes: u32,
    failing: u32,
    max_latency_ms: u64,
}

pub fn usage() -> &'static str {
    "fleet-health once [--host NAME] [--probe NAME=URL ...] [--fail-threshold N] [--recover-threshold N] [--timeout-ms N] [--min-interval-ms N] [--now MS] [--no-notify]"
}

pub fn execute(raw_args: &[String], host: &mut dyn Host) -> Result<Outcome, String> {
    let args = Args::parse(raw_args)?;
    if args.help {
        return Ok(Outcome {
            output: usage().to_string(),
            snapshot: json!({"ok": true, "help": true, "usage": usage()}),
        });
    }
    let now = match args.now {
        Some(now) => now,
        None => host.wall_clock_ms()?,
    };
    let fleet_state_id = fleet_state_id(&args.host);
    if args.min_interval_ms > 0 {
        if let Some(fleet) = load_json::<FleetState>(host, &fleet_state_id)? {
            let next_due = fleet.updated_at_ms.saturating_add(args.min_interval_ms);
            if fleet.updated_at_ms > 0 && now < next_due {
                return Ok(Outcome {
                    output: format!(
                        "fleet-health {}: skipped (next check at {next_due})",
                        args.host
                    ),
                    snapshot: json!({
                        "ok": true,
                        "source": SOURCE,
                        "command": "once",
                        "host": args.host,
                        "observed_at_unix_ms": now,
                        "skipped": true,
                        "next_due_at_unix_ms": next_due,
                        "fleet": {"state": fleet.state, "detail": fleet.detail},
                        "alerts_fired": 0,
                        "alerts_resolved": 0,
                        "probes": [],
                    }),
                });
            }
        }
    }

    let mut results = Vec::new();
    let mut failed = Vec::new();
    let mut target_rollups: BTreeMap<String, TargetHostRollup> = BTreeMap::new();
    let mut alerts_fired = 0u32;
    let mut alerts_resolved = 0u32;

    for probe in &args.probes {
        let started = host.monotonic_ms().unwrap_or(0);
        let fetched = host.http_get(&probe.url, args.timeout_ms);
        let finished = host.monotonic_ms().unwrap_or(started);
        let latency_ms = finished.saturating_sub(started);
        let (ok, status, detail) = match fetched {
            Ok(response) => {
                let ok = probe_ok(response.status);
                (
                    ok,
                    Some(response.status),
                    format!("http {}", response.status),
                )
            }
            Err(error) => (false, None, clip(&error)),
        };
        let state_now = if ok { "ok" } else { "fail" };
        if !ok {
            failed.push(probe.name.clone());
        }

        // Metrics are emitted every run; a refused write must not break the check.
        // `host` is the observer; `target_host` is the probed authority, so one
        // observer can report per-host rollups for every target it watches.
        let target_host = target_host(&probe.url, &probe.name);
        let host_label = args.host.as_str();
        let labels = vec![
            ("probe".to_string(), probe.name.clone()),
            ("host".to_string(), host_label.to_string()),
            ("target_host".to_string(), target_host.clone()),
        ];
        let rollup = target_rollups.entry(target_host.clone()).or_default();
        rollup.probes = rollup.probes.saturating_add(1);
        if !ok {
            rollup.failing = rollup.failing.saturating_add(1);
        }
        rollup.max_latency_ms = rollup.max_latency_ms.max(latency_ms);
        emit_metric(
            host,
            Metric {
                name: "fleet_health_probe_checks_total".into(),
                kind: MetricKind::Counter,
                value: 1.0,
                help: Some("Health probe checks performed".into()),
                labels: labels.clone(),
            },
        );
        emit_metric(
            host,
            Metric {
                name: "fleet_health_probe_up".into(),
                kind: MetricKind::Gauge,
                value: if ok { 1.0 } else { 0.0 },
                help: Some("1 when the probe answered with a healthy status".into()),
                labels: labels.clone(),
            },
        );
        emit_metric(
            host,
            Metric {
                name: "fleet_health_probe_latency_ms".into(),
                kind: MetricKind::Gauge,
                value: latency_ms as f64,
                help: Some("Probe request latency in milliseconds".into()),
                labels: labels.clone(),
            },
        );
        if !ok {
            emit_metric(
                host,
                Metric {
                    name: "fleet_health_probe_failures_total".into(),
                    kind: MetricKind::Counter,
                    value: 1.0,
                    help: Some("Failed health probe checks".into()),
                    labels: labels.clone(),
                },
            );
        }

        let probe_state_id = probe_state_id(&args.host, &probe.name);
        let mut state = load_json::<ProbeState>(host, &probe_state_id)?.unwrap_or_default();
        let previous_observed = state.state.clone();
        if ok {
            state.consecutive_ok = state.consecutive_ok.saturating_add(1);
            state.consecutive_failures = 0;
        } else {
            state.consecutive_failures = state.consecutive_failures.saturating_add(1);
            state.consecutive_ok = 0;
        }
        let observed_changed = previous_observed != state_now;
        state.state = state_now.to_string();
        state.last_detail = detail.clone();
        state.updated_at_ms = now;

        let mut bus_frames: Vec<(String, Value, u64)> = Vec::new();
        if observed_changed {
            bus_frames.push((
                HEALTH_KIND.to_string(),
                health_event(&args.host, "probe", &probe.name, state_now, &detail, now),
                60_000,
            ));
        }

        let was_firing = state.alert_state == "firing";
        let mut transition = None;
        if !was_firing && state.consecutive_failures >= args.fail_threshold {
            let alert_id = format!("{}:{}:{}", args.host, probe.name, now);
            state.alert_state = "firing".to_string();
            state.alert_opened_at_ms = Some(now);
            state.alert_id = Some(alert_id);
            transition = Some("firing");
        } else if was_firing && ok && state.consecutive_ok >= args.recover_threshold {
            state.alert_state = "resolved".to_string();
            transition = Some("resolved");
        }

        emit_metric(
            host,
            Metric {
                name: "fleet_health_alert_active".into(),
                kind: MetricKind::Gauge,
                value: if state.alert_state == "firing" {
                    1.0
                } else {
                    0.0
                },
                help: Some("1 while this probe has an active alert".into()),
                labels: labels.clone(),
            },
        );

        let mut notification_id = state.notification_id.clone();
        if let Some(transition) = transition {
            let alert_id = state
                .alert_id
                .clone()
                .unwrap_or_else(|| format!("{}:{}:{}", args.host, probe.name, now));
            bus_frames.push((
                ALERT_KIND.to_string(),
                alert_event(&args.host, &probe.name, &alert_id, transition, &detail, now),
                300_000,
            ));
            if args.notify {
                let notification =
                    make_notification(&args.host, &probe.name, transition, &detail, now);
                if transition == "firing" {
                    if let Ok(id) = host.notify_publish(&notification) {
                        notification_id = Some(id);
                    }
                    alerts_fired += 1;
                } else {
                    let updated = notification_id
                        .as_deref()
                        .map(|id| host.notify_update(id, &notification));
                    if !matches!(updated, Some(Ok(()))) {
                        if let Ok(id) = host.notify_publish(&notification) {
                            notification_id = Some(id);
                        }
                    }
                    alerts_resolved += 1;
                }
            } else if transition == "firing" {
                alerts_fired += 1;
            } else {
                alerts_resolved += 1;
            }
        }
        state.notification_id = notification_id;

        for (kind, body, ttl) in bus_frames {
            host.bus_publish(&kind, &serde_json::to_vec(&body).map_err(json_err)?, ttl)?;
        }
        save_json(host, &probe_state_id, &state)?;

        results.push(json!({
            "probe": probe.name,
            "url": probe.url,
            "target_host": target_host,
            "ok": ok,
            "status": status,
            "latency_ms": latency_ms,
            "state": state.state,
            "detail": detail,
            "consecutive_failures": state.consecutive_failures,
            "consecutive_ok": state.consecutive_ok,
            "alert_state": state.alert_state,
            "alert_id": state.alert_id,
            "notification_id": state.notification_id,
        }));
    }

    for (target_host, rollup) in &target_rollups {
        let labels = vec![
            ("host".to_string(), args.host.clone()),
            ("target_host".to_string(), target_host.clone()),
        ];
        emit_metric(
            host,
            Metric {
                name: "fleet_health_host_probes_total".into(),
                kind: MetricKind::Gauge,
                value: f64::from(rollup.probes),
                help: Some("Configured probes for one target host".into()),
                labels: labels.clone(),
            },
        );
        emit_metric(
            host,
            Metric {
                name: "fleet_health_host_probes_failing".into(),
                kind: MetricKind::Gauge,
                value: f64::from(rollup.failing),
                help: Some("Failing probes for one target host".into()),
                labels: labels.clone(),
            },
        );
        emit_metric(
            host,
            Metric {
                name: "fleet_health_host_up".into(),
                kind: MetricKind::Gauge,
                value: if rollup.failing == 0 { 1.0 } else { 0.0 },
                help: Some("1 when every probe for this target host is healthy".into()),
                labels: labels.clone(),
            },
        );
        emit_metric(
            host,
            Metric {
                name: "fleet_health_host_latency_ms".into(),
                kind: MetricKind::Gauge,
                value: rollup.max_latency_ms as f64,
                help: Some("Slowest probe latency for one target host in milliseconds".into()),
                labels,
            },
        );
    }

    let fleet_state = if failed.is_empty() { "ok" } else { "fail" };
    let fleet_detail = if failed.is_empty() {
        format!("{} probes passed", args.probes.len())
    } else {
        format!("failing probes: {}", failed.join(", "))
    };
    let mut fleet = load_json::<FleetState>(host, &fleet_state_id)?.unwrap_or_default();
    let fleet_changed = fleet.state != fleet_state;
    if fleet_changed {
        let body = health_event(
            &args.host,
            "fleet",
            "status",
            fleet_state,
            &fleet_detail,
            now,
        );
        host.bus_publish(
            HEALTH_KIND,
            &serde_json::to_vec(&body).map_err(json_err)?,
            60_000,
        )?;
    }
    fleet.state = fleet_state.to_string();
    fleet.detail = fleet_detail.clone();
    fleet.updated_at_ms = now;
    save_json(host, &fleet_state_id, &fleet)?;

    emit_metric(
        host,
        Metric {
            name: "fleet_health_probes_total".into(),
            kind: MetricKind::Gauge,
            value: args.probes.len() as f64,
            help: Some("Configured probes in this check".into()),
            labels: vec![("host".into(), args.host.clone())],
        },
    );
    emit_metric(
        host,
        Metric {
            name: "fleet_health_probes_failing".into(),
            kind: MetricKind::Gauge,
            value: failed.len() as f64,
            help: Some("Probes failing in this check".into()),
            labels: vec![("host".into(), args.host.clone())],
        },
    );
    emit_metric(
        host,
        Metric {
            name: "fleet_health_fleet_up".into(),
            kind: MetricKind::Gauge,
            value: if failed.is_empty() { 1.0 } else { 0.0 },
            help: Some("1 when every configured probe is healthy".into()),
            labels: vec![("host".into(), args.host.clone())],
        },
    );

    let failed_labels: Vec<String> = failed.clone();
    let output = if failed.is_empty() {
        format!(
            "fleet-health {}: ok ({} probes)",
            args.host,
            args.probes.len()
        )
    } else {
        format!(
            "fleet-health {}: fail ({} / {} probes failing: {})",
            args.host,
            failed.len(),
            args.probes.len(),
            failed_labels.join(", ")
        )
    };
    Ok(Outcome {
        output,
        snapshot: json!({
            "ok": true,
            "source": SOURCE,
            "command": "once",
            "host": args.host,
            "observed_at_unix_ms": now,
            "fleet": {"state": fleet_state, "detail": fleet_detail},
            "alerts_fired": alerts_fired,
            "alerts_resolved": alerts_resolved,
            "probes": results,
        }),
    })
}

fn emit_metric(host: &mut dyn Host, sample: Metric) {
    let _ = host.metric(sample);
}

fn probe_ok(status: u16) -> bool {
    (200..=399).contains(&status) || status == 401
}

fn target_host(url: &str, fallback: &str) -> String {
    let authority = url
        .split_once("://")
        .map_or(url, |(_, rest)| rest)
        .split(['/', '?', '#'])
        .next()
        .unwrap_or_default();
    let authority = authority.rsplit('@').next().unwrap_or(authority);
    let host = if let Some(rest) = authority.strip_prefix('[') {
        rest.split(']').next().unwrap_or_default()
    } else {
        authority.split(':').next().unwrap_or_default()
    };
    let host = host.trim().to_ascii_lowercase();
    if host.is_empty() {
        fallback.to_string()
    } else {
        host
    }
}

fn probe_state_id(observer: &str, probe: &str) -> String {
    format!("{observer}/probe/{probe}")
}

fn fleet_state_id(observer: &str) -> String {
    format!("{observer}/fleet")
}

fn clip(value: &str) -> String {
    let cleaned = value.replace(['\n', '\r'], " ");
    let trimmed = cleaned.trim();
    if trimmed.chars().count() <= MAX_DETAIL {
        trimmed.to_string()
    } else {
        let mut out: String = trimmed.chars().take(MAX_DETAIL).collect();
        out.push('…');
        out
    }
}

fn health_event(
    observer: &str,
    stream: &str,
    subject: &str,
    state: &str,
    detail: &str,
    now: u64,
) -> Value {
    json!({
        "host": observer,
        "stream": stream,
        "subject": subject,
        "state": state,
        "detail": clip(detail),
        "observer": observer,
        "observed_at_unix_ms": now,
        "idempotency_key": stable_key(observer, subject, state),
    })
}

fn alert_event(
    host: &str,
    subject: &str,
    alert_id: &str,
    state: &str,
    detail: &str,
    now: u64,
) -> Value {
    json!({
        "schema": ALERT_SCHEMA,
        "alert_id": alert_id,
        "state": state,
        "rule": "probe_unreachable",
        "host": host,
        "subject": subject,
        "severity": "warning",
        "observed_at_unix_ms": now,
        "detail": clip(detail),
    })
}

fn make_notification(
    host: &str,
    probe: &str,
    transition: &str,
    detail: &str,
    _now: u64,
) -> Notification {
    let thread = format!("fleet-health:{host}:{probe}");
    if transition == "firing" {
        Notification {
            title: format!("{probe} is down on {host}"),
            body: format!("Health check failing: {}", clip(detail)),
            category: "sre".to_string(),
            thread: Some(thread.clone()),
            group_key: Some(thread),
            priority: Priority::Active,
        }
    } else {
        Notification {
            title: format!("{probe} recovered on {host}"),
            body: format!("Health check passing: {}", clip(detail)),
            category: "sre".to_string(),
            thread: Some(thread.clone()),
            group_key: Some(thread),
            priority: Priority::Passive,
        }
    }
}

pub fn query_value(query: &str, key: &str) -> Option<String> {
    query_values(query, key).into_iter().next()
}

pub fn query_values(query: &str, key: &str) -> Vec<String> {
    query
        .split('&')
        .filter_map(|pair| {
            let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
            (percent_decode(name) == key).then(|| percent_decode(value))
        })
        .collect()
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'+' => {
                out.push(b' ');
                index += 1;
            }
            b'%' if index + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[index + 1..index + 3]).ok();
                if let Some(byte) = hex.and_then(|hex| u8::from_str_radix(hex, 16).ok()) {
                    out.push(byte);
                    index += 3;
                } else {
                    out.push(bytes[index]);
                    index += 1;
                }
            }
            byte => {
                out.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn stable_key(observer: &str, subject: &str, state: &str) -> String {
    let input = format!("{observer}|{subject}|{state}");
    let mut a: u64 = 0xcbf2_9ce4_8422_2325;
    let mut b: u64 = 0x8422_2325_cbf2_9ce4;
    for byte in input.bytes() {
        a ^= u64::from(byte);
        a = a.wrapping_mul(0x0000_0100_0000_01b3);
        b = b.rotate_left(7) ^ u64::from(byte);
        b = b.wrapping_mul(0x9e37_79b9_7f4a_7c15);
    }
    format!("{a:016x}{b:016x}")
}

fn load_json<T: serde::de::DeserializeOwned>(
    host: &mut dyn Host,
    id: &str,
) -> Result<Option<T>, String> {
    match host.state_get(id)? {
        Some(bytes) => match serde_json::from_slice(&bytes) {
            Ok(value) => Ok(Some(value)),
            Err(_) => Ok(None),
        },
        None => Ok(None),
    }
}

fn save_json<T: Serialize>(host: &mut dyn Host, id: &str, value: &T) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(json_err)?;
    host.state_put(id, &bytes)
}

fn json_err(error: serde_json::Error) -> String {
    format!("json: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[derive(Default)]
    struct FakeHost {
        now: u64,
        mono: u64,
        responses: BTreeMap<String, Result<HttpResponse, String>>,
        state: BTreeMap<String, Vec<u8>>,
        metrics: Vec<Metric>,
        bus: Vec<(String, Value, u64)>,
        notifications: Vec<(String, Notification)>,
        updates: Vec<(String, Notification)>,
        failures: BTreeMap<String, String>,
        fail_notify: bool,
    }

    impl FakeHost {
        fn with_ok(mut self, url: &str) -> Self {
            self.responses
                .insert(url.to_string(), Ok(HttpResponse { status: 200 }));
            self
        }

        fn with_status(mut self, url: &str, status: u16) -> Self {
            self.responses
                .insert(url.to_string(), Ok(HttpResponse { status }));
            self
        }

        fn with_err(mut self, url: &str, error: &str) -> Self {
            self.responses
                .insert(url.to_string(), Err(error.to_string()));
            self
        }
    }

    impl Host for FakeHost {
        fn wall_clock_ms(&mut self) -> Result<u64, String> {
            Ok(self.now)
        }

        fn monotonic_ms(&mut self) -> Result<u64, String> {
            self.mono += 5;
            Ok(self.mono)
        }

        fn http_get(&mut self, url: &str, _timeout_ms: u32) -> Result<HttpResponse, String> {
            self.responses
                .get(url)
                .cloned()
                .unwrap_or_else(|| Err("connection refused".to_string()))
        }

        fn metric(&mut self, sample: Metric) -> Result<(), String> {
            self.metrics.push(sample);
            Ok(())
        }

        fn state_get(&mut self, id: &str) -> Result<Option<Vec<u8>>, String> {
            Ok(self.state.get(id).cloned())
        }

        fn state_put(&mut self, id: &str, body: &[u8]) -> Result<(), String> {
            if let Some(error) = self.failures.get(id) {
                return Err(error.clone());
            }
            self.state.insert(id.to_string(), body.to_vec());
            Ok(())
        }

        fn bus_publish(&mut self, kind: &str, body: &[u8], ttl_ms: u64) -> Result<(), String> {
            let value: Value = serde_json::from_slice(body).map_err(json_err)?;
            self.bus.push((kind.to_string(), value, ttl_ms));
            Ok(())
        }

        fn notify_publish(&mut self, notification: &Notification) -> Result<String, String> {
            if self.fail_notify {
                return Err("notify unavailable".to_string());
            }
            let id = format!("notify-{}", self.notifications.len() + 1);
            self.notifications.push((id.clone(), notification.clone()));
            Ok(id)
        }

        fn notify_update(&mut self, id: &str, notification: &Notification) -> Result<(), String> {
            if self.fail_notify {
                return Err("notify unavailable".to_string());
            }
            self.updates.push((id.to_string(), notification.clone()));
            Ok(())
        }
    }

    fn args(line: &str) -> Vec<String> {
        line.split_whitespace().map(str::to_string).collect()
    }

    fn probe(name: &str, url: &str) -> String {
        format!("{name}={url}")
    }

    fn labels_map(sample: &Metric) -> BTreeMap<String, String> {
        sample.labels.iter().cloned().collect()
    }

    #[test]
    fn first_check_emits_health_event_and_metrics() {
        let mut host = FakeHost {
            now: 1_000,
            ..Default::default()
        }
        .with_ok("https://example.test/health");
        let outcome = execute(
            &args(&format!(
                "once --host pris --probe {} --now 1000",
                probe("example", "https://example.test/health")
            )),
            &mut host,
        )
        .unwrap();
        assert_eq!(outcome.snapshot["fleet"]["state"], "ok");
        let health: Vec<_> = host
            .bus
            .iter()
            .filter(|(kind, _, _)| kind == HEALTH_KIND)
            .collect();
        assert_eq!(health.len(), 2, "probe + fleet initial observations");
        assert_eq!(health[0].1["stream"], "probe");
        assert_eq!(health[0].1["state"], "ok");
        assert_eq!(health[0].1["host"], "pris");
        let probe_up = host
            .metrics
            .iter()
            .find(|m| m.name == "fleet_health_probe_up" && m.value == 1.0)
            .expect("probe up metric");
        let labels = labels_map(probe_up);
        assert_eq!(labels.get("host").map(String::as_str), Some("pris"));
        assert_eq!(
            labels.get("target_host").map(String::as_str),
            Some("example.test")
        );
        assert_eq!(labels.get("probe").map(String::as_str), Some("example"));
        assert!(host.notifications.is_empty(), "a healthy probe is silent");
    }

    #[test]
    fn repeated_state_is_quiet_but_threshold_opens_one_alert() {
        let mut host = FakeHost {
            now: 1_000,
            ..Default::default()
        }
        .with_status("https://example.test/health", 503);
        let raw = vec![
            "once".to_string(),
            "--host".into(),
            "pris".into(),
            "--probe".into(),
            probe("example", "https://example.test/health"),
            "--fail-threshold".into(),
            "2".into(),
        ];
        execute(&raw, &mut host).unwrap();
        assert!(host
            .bus
            .iter()
            .any(|(kind, event, _)| kind == HEALTH_KIND && event["state"] == "fail"));
        assert!(
            host.notifications.is_empty(),
            "one failure is below threshold"
        );

        host.now = 61_000;
        execute(&raw, &mut host).unwrap();
        assert_eq!(host.notifications.len(), 1);
        assert_eq!(host.notifications[0].1.category, "sre");
        assert_eq!(host.notifications[0].1.priority, Priority::Active);
        assert!(host
            .bus
            .iter()
            .any(|(kind, event, _)| kind == ALERT_KIND && event["state"] == "firing"));

        host.now = 121_000;
        execute(&raw, &mut host).unwrap();
        assert_eq!(host.notifications.len(), 1, "do not spam while firing");
        let alerts: Vec<_> = host
            .bus
            .iter()
            .filter(|(k, _, _)| k == ALERT_KIND)
            .collect();
        assert_eq!(alerts.len(), 1, "only the transition is published");
    }

    #[test]
    fn recovery_updates_the_same_notification_after_recover_threshold() {
        let mut host = FakeHost {
            now: 1_000,
            ..Default::default()
        }
        .with_status("https://example.test/health", 503);
        let raw = vec![
            "once".to_string(),
            "--host".into(),
            "pris".into(),
            "--probe".into(),
            probe("example", "https://example.test/health"),
            "--fail-threshold".into(),
            "1".into(),
            "--recover-threshold".into(),
            "2".into(),
        ];
        execute(&raw, &mut host).unwrap();
        assert_eq!(host.notifications.len(), 1);

        host.now = 61_000;
        host.responses.insert(
            "https://example.test/health".into(),
            Ok(HttpResponse { status: 200 }),
        );
        execute(&raw, &mut host).unwrap();
        assert!(host.updates.is_empty(), "one success is not yet recovered");
        assert!(
            host.bus
                .iter()
                .filter(|(k, e, _)| k == ALERT_KIND && e["state"] == "resolved")
                .count()
                == 0
        );

        host.now = 121_000;
        execute(&raw, &mut host).unwrap();
        assert_eq!(host.updates.len(), 1);
        assert_eq!(host.updates[0].0, "notify-1");
        assert_eq!(host.updates[0].1.priority, Priority::Passive);
        assert!(host
            .bus
            .iter()
            .any(|(k, e, _)| k == ALERT_KIND && e["state"] == "resolved"));
    }

    #[test]
    fn transport_errors_fail_closed_and_401_is_healthy() {
        let mut host = FakeHost {
            now: 1_000,
            ..Default::default()
        }
        .with_err("https://example.test/broken", "dns: no such host")
        .with_status("https://example.test/auth", 401);
        let outcome = execute(
            &args(&format!(
                "once --host pris --probe {} --probe {} --fail-threshold 1 --no-notify",
                probe("broken", "https://example.test/broken"),
                probe("auth", "https://example.test/auth")
            )),
            &mut host,
        )
        .unwrap();
        assert_eq!(outcome.snapshot["fleet"]["state"], "fail");
        assert_eq!(outcome.snapshot["probes"][0]["ok"], false);
        assert_eq!(outcome.snapshot["probes"][1]["ok"], true);
        assert!(
            host.notifications.is_empty(),
            "--no-notify silences the tray"
        );
        assert!(host
            .bus
            .iter()
            .any(|(kind, event, _)| kind == ALERT_KIND && event["subject"] == "broken"));
    }

    #[test]
    fn invalid_probe_and_threshold_are_rejected() {
        let mut host = FakeHost::default();
        assert!(execute(&args("once --probe nope"), &mut host).is_err());
        assert!(execute(&args("once --probe a=ftp://x"), &mut host).is_err());
        assert!(execute(&args("once --fail-threshold 0"), &mut host).is_err());
        assert!(execute(&args("bogus"), &mut host).is_err());
    }

    #[test]
    fn metrics_roll_up_per_target_host_for_the_observer() {
        let mut host = FakeHost {
            now: 1_000,
            ..Default::default()
        }
        .with_ok("https://api.example.test/a")
        .with_status("https://api.example.test/b", 503)
        .with_ok("https://web.example.test/");
        execute(
            &args(&format!(
                "once --host pris --no-notify --probe {} --probe {} --probe {}",
                probe("api-a", "https://api.example.test/a"),
                probe("api-b", "https://api.example.test/b"),
                probe("web", "https://web.example.test/")
            )),
            &mut host,
        )
        .unwrap();

        let find = |name: &str, target: &str| {
            host.metrics
                .iter()
                .find(|m| {
                    m.name == name
                        && labels_map(m).get("target_host").map(String::as_str) == Some(target)
                })
                .unwrap_or_else(|| panic!("missing {name} for {target}"))
        };
        let api_total = find("fleet_health_host_probes_total", "api.example.test");
        let api_failing = find("fleet_health_host_probes_failing", "api.example.test");
        let api_up = find("fleet_health_host_up", "api.example.test");
        let api_latency = find("fleet_health_host_latency_ms", "api.example.test");
        let web_up = find("fleet_health_host_up", "web.example.test");
        assert_eq!(api_total.value, 2.0);
        assert_eq!(api_failing.value, 1.0);
        assert_eq!(api_up.value, 0.0);
        assert_eq!(api_latency.value, 5.0);
        assert_eq!(web_up.value, 1.0);
        for sample in [api_total, api_failing, api_up, api_latency, web_up] {
            let labels = labels_map(sample);
            assert_eq!(labels.get("host").map(String::as_str), Some("pris"));
        }
        let api_probe = host
            .metrics
            .iter()
            .find(|m| {
                m.name == "fleet_health_probe_up"
                    && labels_map(m).get("probe").map(String::as_str) == Some("api-b")
            })
            .unwrap();
        assert_eq!(
            labels_map(api_probe).get("target_host").map(String::as_str),
            Some("api.example.test")
        );
        assert_eq!(api_probe.value, 0.0);
    }

    #[test]
    fn state_and_alerts_are_scoped_per_observer_host() {
        let mut host = FakeHost {
            now: 1_000,
            ..Default::default()
        }
        .with_ok("https://example.test/health");
        let pris = args(&format!(
            "once --host pris --fail-threshold 1 --probe {}",
            probe("shared", "https://example.test/health")
        ));
        let batty = args(&format!(
            "once --host batty --fail-threshold 1 --probe {}",
            probe("shared", "https://example.test/health")
        ));

        host.responses.insert(
            "https://example.test/health".into(),
            Ok(HttpResponse { status: 503 }),
        );
        execute(&pris, &mut host).unwrap();
        host.now = 61_000;
        host.responses.insert(
            "https://example.test/health".into(),
            Ok(HttpResponse { status: 200 }),
        );
        execute(&batty, &mut host).unwrap();

        assert!(host.state.contains_key("pris/probe/shared"));
        assert!(host.state.contains_key("pris/fleet"));
        assert!(host.state.contains_key("batty/probe/shared"));
        assert!(host.state.contains_key("batty/fleet"));
        assert_eq!(host.notifications.len(), 1, "only pris alerted");
        assert!(host.bus.iter().any(|(kind, event, _)| kind == ALERT_KIND
            && event["host"] == "pris"
            && event["state"] == "firing"));
        assert!(!host.bus.iter().any(|(kind, event, _)| kind == ALERT_KIND
            && event["host"] == "batty"
            && event["state"] == "firing"));
    }

    #[test]
    fn min_interval_skips_checks_without_clearing_the_last_result() {
        let mut host = FakeHost {
            now: 1_000,
            ..Default::default()
        }
        .with_ok("https://example.test/health");
        let raw = args(&format!(
            "once --host pris --min-interval-ms 60000 --probe {}",
            probe("example", "https://example.test/health")
        ));
        let first = execute(&raw, &mut host).unwrap();
        assert_eq!(first.snapshot["fleet"]["state"], "ok");
        assert!(first.snapshot.get("skipped").is_none());
        let metric_count = host.metrics.len();
        let bus_count = host.bus.len();

        host.now = 31_000;
        let second = execute(&raw, &mut host).unwrap();
        assert_eq!(second.snapshot["skipped"], true);
        assert_eq!(second.snapshot["fleet"]["state"], "ok");
        assert_eq!(host.metrics.len(), metric_count);
        assert_eq!(host.bus.len(), bus_count);

        host.now = 61_000;
        let third = execute(&raw, &mut host).unwrap();
        assert!(third.snapshot.get("skipped").is_none());
        assert!(host.metrics.len() > metric_count);
    }

    #[test]
    fn notify_failure_does_not_block_unibus_or_state() {
        let mut host = FakeHost {
            now: 1_000,
            fail_notify: true,
            ..Default::default()
        }
        .with_status("https://example.test/health", 503);
        let raw = args(&format!(
            "once --host pris --fail-threshold 1 --probe {}",
            probe("example", "https://example.test/health")
        ));
        execute(&raw, &mut host).unwrap();
        assert!(host.notifications.is_empty());
        assert!(host
            .bus
            .iter()
            .any(|(kind, event, _)| kind == ALERT_KIND && event["state"] == "firing"));
        assert!(host.state.contains_key("pris/probe/example"));
    }

    #[test]
    fn query_values_decode_and_repeat() {
        assert_eq!(
            query_value("host=pris&probe=fpl.dev%3Dhttps%3A%2F%2Ffpl.dev%2F", "host").as_deref(),
            Some("pris")
        );
        assert_eq!(
            query_values(
                "probe=a%3Dhttps%3A%2F%2Fa.test%2F&probe=b%3Dhttps%3A%2F%2Fb.test%2F",
                "probe"
            ),
            vec![
                "a=https://a.test/".to_string(),
                "b=https://b.test/".to_string()
            ]
        );
        assert_eq!(query_value("no_notify=1", "missing"), None);
        assert_eq!(query_value("no_notify", "no_notify").as_deref(), Some(""));
    }

    #[test]
    fn stable_key_is_stable_and_distinguishes_state() {
        assert_eq!(stable_key("a", "b", "ok"), stable_key("a", "b", "ok"));
        assert_ne!(stable_key("a", "b", "ok"), stable_key("a", "b", "fail"));
        assert_eq!(stable_key("a", "b", "ok").len(), 32);
    }
}
