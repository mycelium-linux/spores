//! Are We Mycelium Yet?: a deterministic projection of canonical claims.
//!
//! The input is a snapshot of real Marbles tasks plus the small set of facts
//! the internal view already knows (Marbles, Loam, VFS). The projection is a
//! pure function: same input, same snapshot, same bytes. A claim is never
//! promoted because a task is open, a PR exists, or a description sounds
//! convincing. It is `evidence` only when the canonical task carries evidence
//! records, `regression` only from an explicit task state, and `unknown`
//! otherwise.
//!
//! The view is the Lua file in `ui/`. It paints the snapshot and reads no
//! clock, file, socket or environment.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct Input {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub captured: String,
    #[serde(default)]
    pub claims: Vec<Claim>,
    #[serde(default)]
    pub systems: Vec<System>,
    #[serde(default)]
    pub sources: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct Claim {
    pub claim: String,
    pub task: String,
    #[serde(default)]
    pub book: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub evidence: Vec<Evidence>,
    #[serde(default)]
    pub blocked: bool,
    #[serde(default)]
    pub regression: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct Evidence {
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub value: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
pub struct System {
    pub name: String,
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub task: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClaimState {
    Evidence,
    Unknown,
    Regression,
}

impl ClaimState {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Evidence => "evidence",
            Self::Unknown => "unknown",
            Self::Regression => "regression",
        }
    }

    fn ink(self) -> &'static str {
        match self {
            Self::Evidence => "success",
            Self::Unknown => "warning",
            Self::Regression => "danger",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub schema: u32,
    pub title: String,
    pub subtitle: String,
    pub status: String,
    pub captured: String,
    pub verdict: Verdict,
    pub counts: Vec<Stat>,
    pub claims: Table,
    pub systems: Table,
    pub footer: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Verdict {
    pub label: String,
    pub detail: String,
    pub state: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Stat {
    pub label: String,
    pub value: i64,
    pub unit: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Table {
    pub columns: Vec<Column>,
    pub rows: Vec<Value>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Column {
    pub key: String,
    pub label: String,
    pub width: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub align: Option<String>,
}

/// The only rule that promotes a claim to evidence. A task id is required: an
/// empty mapping is unknown even if someone pasted evidence beside it, because
/// an unaddressable claim cannot be audited.
pub fn classify(claim: &Claim) -> ClaimState {
    if claim.task.trim().is_empty() {
        return ClaimState::Unknown;
    }
    if claim.regression
        || claim.blocked
        || claim.status.eq_ignore_ascii_case("blocked")
        || claim.status.eq_ignore_ascii_case("regressed")
    {
        return ClaimState::Regression;
    }
    if claim.evidence.is_empty() {
        ClaimState::Unknown
    } else {
        ClaimState::Evidence
    }
}

fn evidence_text(claim: &Claim) -> String {
    if claim.evidence.is_empty() {
        return "—".into();
    }
    claim
        .evidence
        .iter()
        .take(2)
        .map(|item| {
            let kind = if item.kind.trim().is_empty() {
                "ref"
            } else {
                item.kind.trim()
            };
            if item.value.trim().is_empty() {
                kind.to_string()
            } else {
                format!("{kind}:{}", item.value.trim())
            }
        })
        .collect::<Vec<_>>()
        .join(" · ")
}

fn stat(label: &str, value: i64, status: &str) -> Stat {
    Stat {
        label: label.into(),
        value,
        unit: "claims".into(),
        status: status.into(),
    }
}

fn build(input: &Input) -> Snapshot {
    let mut evidence = 0;
    let mut unknown = 0;
    let mut regression = 0;
    let rows = input
        .claims
        .iter()
        .map(|claim| {
            let state = classify(claim);
            match state {
                ClaimState::Evidence => evidence += 1,
                ClaimState::Unknown => unknown += 1,
                ClaimState::Regression => regression += 1,
            }
            json!({
                "claim": claim.claim,
                "task": if claim.task.trim().is_empty() { "unmapped".to_string() } else { claim.task.clone() },
                "book": if claim.book.trim().is_empty() { "unmapped".to_string() } else { claim.book.clone() },
                "task_status": if claim.status.is_empty() { "unknown" } else { claim.status.as_str() },
                "state": state.as_str(),
                "ink": state.ink(),
                "evidence": evidence_text(claim),
                "detail": if claim.title.is_empty() { "no canonical title" } else { claim.title.as_str() },
            })
        })
        .collect::<Vec<_>>();
    let total = rows.len() as i64;
    let status = if regression > 0 {
        "regression"
    } else if total > 0 && unknown == 0 {
        "yes"
    } else if total == 0 {
        "unknown"
    } else {
        "not-yet"
    };
    let verdict_label = match status {
        "yes" => "YES",
        "regression" => "REGRESSION",
        "unknown" => "UNKNOWN",
        _ => "NOT YET",
    };
    let verdict_state = match status {
        "yes" => "success",
        "regression" => "danger",
        "unknown" => "muted",
        _ => "warning",
    };
    let verdict_detail = if total == 0 {
        "no canonical claims were supplied".to_string()
    } else if regression > 0 {
        format!(
            "{regression} regression · {unknown} unknown · {evidence} evidenced of {total} canonical claims"
        )
    } else if unknown == 0 {
        format!("{evidence} evidenced canonical claims; all mapped")
    } else {
        format!(
            "{unknown} unknown · {evidence} evidenced · {regression} regression of {total} canonical claims"
        )
    };

    let systems = input
        .systems
        .iter()
        .map(|system| {
            json!({
                "system": system.name,
                "state": if system.state.is_empty() { "unknown" } else { system.state.as_str() },
                "detail": system.detail,
                "source": system.source,
                "task": if system.task.is_empty() { "—" } else { system.task.as_str() },
            })
        })
        .collect::<Vec<_>>();

    Snapshot {
        schema: 1,
        title: input
            .title
            .clone()
            .unwrap_or_else(|| "ARE WE MYCELIUM YET?".into()),
        subtitle: "canonical Marbles claims · evidence / unknown / regression".into(),
        status: status.into(),
        captured: input.captured.clone(),
        verdict: Verdict {
            label: verdict_label.into(),
            detail: verdict_detail,
            state: verdict_state.into(),
        },
        counts: vec![
            stat(
                "Evidence",
                evidence,
                if evidence > 0 { "ok" } else { "unknown" },
            ),
            stat("Unknown", unknown, if unknown > 0 { "warn" } else { "ok" }),
            stat(
                "Regression",
                regression,
                if regression > 0 { "crit" } else { "ok" },
            ),
        ],
        claims: Table {
            columns: vec![
                Column {
                    key: "claim".into(),
                    label: "Claim".into(),
                    width: 0.24,
                    align: None,
                },
                Column {
                    key: "task".into(),
                    label: "Canonical task".into(),
                    width: 0.26,
                    align: None,
                },
                Column {
                    key: "book".into(),
                    label: "Book".into(),
                    width: 0.12,
                    align: None,
                },
                Column {
                    key: "state".into(),
                    label: "State".into(),
                    width: 0.10,
                    align: None,
                },
                Column {
                    key: "task_status".into(),
                    label: "Task".into(),
                    width: 0.08,
                    align: None,
                },
                Column {
                    key: "evidence".into(),
                    label: "Evidence".into(),
                    width: 0.20,
                    align: None,
                },
            ],
            rows,
        },
        systems: Table {
            columns: vec![
                Column {
                    key: "system".into(),
                    label: "Internal view".into(),
                    width: 0.16,
                    align: None,
                },
                Column {
                    key: "state".into(),
                    label: "State".into(),
                    width: 0.12,
                    align: None,
                },
                Column {
                    key: "detail".into(),
                    label: "Fact".into(),
                    width: 0.40,
                    align: None,
                },
                Column {
                    key: "source".into(),
                    label: "Source".into(),
                    width: 0.20,
                    align: None,
                },
                Column {
                    key: "task".into(),
                    label: "Task".into(),
                    width: 0.12,
                    align: None,
                },
            ],
            rows: systems,
        },
        footer: format!(
            "mycelium-yet · {} · captured {} · {} source(s)",
            verdict_label,
            input.captured,
            input.sources.len()
        ),
    }
}

/// Project the input. `captured` is supplied by the caller so the result does
/// not depend on the wall clock.
pub fn project(input: &Input) -> Snapshot {
    build(input)
}

// ---- Lua projection ----------------------------------------------------

fn is_identifier(key: &str) -> bool {
    let mut chars = key.chars();
    matches!(chars.next(), Some(first) if first.is_ascii_alphabetic() || first == '_')
        && chars.all(|char| char.is_ascii_alphanumeric() || char == '_')
}

fn lua_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for char in value.chars() {
        match char {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            char if (char as u32) < 0x20 => out.push_str(&format!("\\u{{{:x}}}", char as u32)),
            char => out.push(char),
        }
    }
    out.push('"');
    out
}

fn lua_value(value: &Value, depth: usize) -> String {
    let pad = "  ".repeat(depth);
    let inner = "  ".repeat(depth + 1);
    match value {
        Value::Null => "nil".into(),
        Value::Bool(value) => value.to_string(),
        Value::Number(number) => number.to_string(),
        Value::String(text) => lua_string(text),
        Value::Array(items) => {
            if items.is_empty() {
                return "{}".into();
            }
            let flat = items
                .iter()
                .map(|item| lua_value(item, depth + 1))
                .collect::<Vec<_>>()
                .join(", ");
            if !flat.contains('\n') && flat.len() <= 96 {
                return format!("{{ {flat} }}");
            }
            let body = items
                .iter()
                .map(|item| format!("{inner}{},", lua_value(item, depth + 1)))
                .collect::<Vec<_>>()
                .join("\n");
            format!("{{\n{body}\n{pad}}}")
        }
        Value::Object(map) => {
            if map.is_empty() {
                return "{}".into();
            }
            let pairs = |depth: usize| {
                map.iter()
                    .map(|(key, item)| {
                        let key = if is_identifier(key) {
                            key.clone()
                        } else {
                            format!("[{}]", lua_string(key))
                        };
                        format!("{key} = {}", lua_value(item, depth))
                    })
                    .collect::<Vec<_>>()
            };
            let flat = pairs(depth + 1).join(", ");
            if !flat.contains('\n') && flat.len() <= 96 {
                return format!("{{ {flat} }}");
            }
            let body = pairs(depth + 1)
                .iter()
                .map(|pair| format!("{inner}{pair},"))
                .collect::<Vec<_>>()
                .join("\n");
            format!("{{\n{body}\n{pad}}}")
        }
    }
}

pub fn to_lua(snapshot: &Snapshot) -> Result<String, serde_json::Error> {
    let value = serde_json::to_value(snapshot)?;
    Ok(format!(
        "-- generated by `mycelium-yet`; do not edit\nreturn {}\n",
        lua_value(&value, 0)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn claim(task: &str, status: &str, evidence: Vec<Evidence>) -> Claim {
        Claim {
            claim: "claim".into(),
            task: task.into(),
            book: "fpl/avery/marbles".into(),
            title: "title".into(),
            status: status.into(),
            evidence,
            blocked: false,
            regression: false,
        }
    }

    #[test]
    fn no_evidence_is_unknown_even_when_task_is_open_or_review() {
        assert_eq!(
            classify(&claim("SOIL-4aqx", "open", vec![])),
            ClaimState::Unknown
        );
        assert_eq!(
            classify(&claim("SOIL-4aqx", "review", vec![])),
            ClaimState::Unknown
        );
    }

    #[test]
    fn evidence_requires_a_canonical_task() {
        let ev = vec![Evidence {
            kind: "pr".into(),
            value: "https://example.test/1".into(),
        }];
        assert_eq!(
            classify(&claim("", "closed", ev.clone())),
            ClaimState::Unknown
        );
        assert_eq!(
            classify(&claim("SOIL-4aqx", "closed", ev)),
            ClaimState::Evidence
        );
    }

    #[test]
    fn explicit_regression_wins_over_evidence() {
        let mut row = claim(
            "SOIL-4aqx",
            "closed",
            vec![Evidence {
                kind: "commit".into(),
                value: "abc".into(),
            }],
        );
        row.regression = true;
        assert_eq!(classify(&row), ClaimState::Regression);
    }

    #[test]
    fn blocked_task_is_regression() {
        let mut row = claim("shared-infra-223j", "blocked", vec![]);
        assert_eq!(classify(&row), ClaimState::Regression);
        row.status = "open".into();
        row.blocked = true;
        assert_eq!(classify(&row), ClaimState::Regression);
    }

    #[test]
    fn verdict_is_deterministic_and_counts_are_exact() {
        let input = Input {
            captured: "2026-11-29 05:06Z".into(),
            claims: vec![
                claim("SOIL-4aqx", "open", vec![]),
                claim(
                    "theseus-on-loam-p1-director",
                    "review",
                    vec![
                        Evidence {
                            kind: "pr".into(),
                            value: "https://example.test/20".into(),
                        },
                        Evidence {
                            kind: "commit".into(),
                            value: "565289f".into(),
                        },
                    ],
                ),
                Claim {
                    blocked: true,
                    ..claim("shared-infra-223j", "open", vec![])
                },
            ],
            ..Input::default()
        };
        let snapshot = project(&input);
        assert_eq!(snapshot.status, "regression");
        assert_eq!(snapshot.verdict.label, "REGRESSION");
        assert_eq!(snapshot.counts[0].value, 1);
        assert_eq!(snapshot.counts[1].value, 1);
        assert_eq!(snapshot.counts[2].value, 1);
        assert_eq!(snapshot.claims.rows[1]["task_status"], "review");
        assert_eq!(snapshot.claims.rows[1]["state"], "evidence");
        assert_eq!(project(&input).captured, "2026-11-29 05:06Z");
        let one = serde_json::to_string(&project(&input)).unwrap();
        let two = serde_json::to_string(&project(&input)).unwrap();
        assert_eq!(one, two);
    }

    #[test]
    fn no_claims_is_unknown_not_yes() {
        let snapshot = project(&Input::default());
        assert_eq!(snapshot.status, "unknown");
        assert_eq!(snapshot.verdict.label, "UNKNOWN");
        assert_eq!(snapshot.counts[0].value, 0);
        assert_eq!(snapshot.counts[1].value, 0);
        assert_eq!(snapshot.counts[2].value, 0);
    }

    #[test]
    fn lua_projection_escapes_and_is_stable() {
        let input = Input {
            captured: "2026-11-29 05:06Z".into(),
            claims: vec![Claim {
                claim: "a \"quoted\" claim".into(),
                ..claim("SOIL-4aqx", "open", vec![])
            }],
            ..Input::default()
        };
        let snapshot = project(&input);
        let lua = to_lua(&snapshot).unwrap();
        assert!(lua.contains("a \\\"quoted\\\" claim"));
        assert_eq!(lua, to_lua(&project(&input)).unwrap());
    }
}
