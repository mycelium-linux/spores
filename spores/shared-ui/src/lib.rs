//! Shared web chrome for Mycelium Spores.
//!
//! The header is a server-rendered component, not a client framework. Desktop
//! links are ordinary navigations: the host validates the Desktop on the next
//! request, so the menu is a projection and never the ACL.

use maud::{html, Markup, PreEscaped};
use serde::Deserialize;

pub const CSS: &str = include_str!("../header.css");
pub const JS: &str = include_str!("../header.js");

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct HeaderDesktop {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub kind: String,
}

#[derive(Debug, Clone)]
pub struct Header {
    pub active: String,
    pub account: String,
    pub role: String,
    pub home_url: String,
    pub desktops: Vec<HeaderDesktop>,
}

impl Default for Header {
    fn default() -> Self {
        Self {
            active: String::new(),
            account: "Local session".into(),
            role: "read-only".into(),
            home_url: "https://home.myc/".into(),
            desktops: Vec::new(),
        }
    }
}

fn initials(value: &str) -> String {
    let mut parts = value
        .split_whitespace()
        .filter(|part| !part.is_empty())
        .filter_map(|part| part.chars().next())
        .take(2)
        .collect::<String>();
    if parts.is_empty() {
        parts = "·".into();
    }
    parts.to_uppercase()
}

fn active_name(header: &Header) -> String {
    header
        .desktops
        .iter()
        .find(|desktop| desktop.id == header.active)
        .map(|desktop| desktop.name.clone())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| {
            if header.active.is_empty() {
                "No Desktop".into()
            } else {
                header.active.clone()
            }
        })
}

/// The global bar. App-specific navigation is the app's own next row.
pub fn render(header: &Header) -> Markup {
    let current = active_name(header);
    html! {
        (PreEscaped(format!("<style>{}</style>", CSS)))
        header class="soil-global-header" data-fungos-header data-active=(header.active) data-account=(header.account) {
            a class="soil-brand" href=(header.home_url) aria-label="Mycelium Home" {
                span class="soil-mark" aria-hidden="true" { "M" }
                span class="soil-brand-title" { "Mycelium" }
            }
            @if header.desktops.is_empty() {
                span class="soil-desktop-current" title="No authorized Desktop catalog" {
                    span class="soil-kicker" { "Desktop" }
                    span class="soil-desktop-name" { (current) }
                }
            } @else {
                details class="soil-desktop" {
                    summary class="soil-desktop-summary" aria-label="Switch Desktop" {
                        span class="soil-kicker" { "Desktop" }
                        span class="soil-desktop-name" { (current) }
                        span class="soil-chevron" aria-hidden="true" { "⌄" }
                    }
                    div class="soil-menu soil-desktop-menu" role="listbox" aria-label="Authorized Desktops" {
                        div class="soil-menu-label" { "Switch Desktop" }
                        @for desktop in &header.desktops {
                            a class="soil-desktop-item"
                              href=(format!("/?desktop={}", url_encode(&desktop.id)))
                              role="option"
                              aria-selected=(desktop.id == header.active)
                              data-desktop=(desktop.id)
                              data-kind=(desktop.kind) {
                                span class="soil-desktop-dot" aria-hidden="true" {}
                                span class="soil-desktop-copy" {
                                    strong { (desktop.name) }
                                    small { (if desktop.kind.is_empty() { "Desktop" } else { &desktop.kind }) }
                                }
                                @if desktop.id == header.active {
                                    span class="soil-current-mark" { "Current" }
                                }
                            }
                        }
                        div class="soil-menu-note" {
                            "Only Desktops granted to this principal are listed."
                        }
                    }
                }
            }
            div class="soil-header-spacer" {}
            details class="soil-account" {
                summary class="soil-account-button" aria-label="Account and settings" {
                    span class="soil-avatar" aria-hidden="true" { (initials(&header.account)) }
                    span class="soil-account-short" { (header.account) }
                    span class="soil-chevron" aria-hidden="true" { "⌄" }
                }
                div class="soil-menu soil-account-menu" aria-label="Account" {
                    div class="soil-account-head" {
                        span class="soil-avatar soil-avatar-large" aria-hidden="true" { (initials(&header.account)) }
                        span { strong { (header.account) } small { (header.role) } }
                    }
                    div class="soil-menu-sep" {}
                    a class="soil-account-item" href=(header.home_url) { "Mycelium Home" }
                    div class="soil-account-item soil-account-static" {
                        span { "Active Desktop" }
                        strong { (current) }
                    }
                    div class="soil-account-item soil-account-static" {
                        span { "Data access" }
                        strong { "Read-only" }
                    }
                }
            }
        }
        (PreEscaped(format!("<script>{}</script>", JS)))
    }
}

fn url_encode(value: &str) -> String {
    let mut out = String::new();
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_links_are_navigation_not_client_acl() {
        let header = Header {
            active: "personal".into(),
            account: "Avery".into(),
            role: "owner".into(),
            home_url: "https://home.myc/".into(),
            desktops: vec![
                HeaderDesktop { id: "personal".into(), name: "Personal".into(), kind: "personal".into() },
                HeaderDesktop { id: "fpl".into(), name: "FPL".into(), kind: "work".into() },
            ],
        };
        let html = render(&header).into_string();
        assert!(html.contains("href=\"/?desktop=personal\""));
        assert!(html.contains("href=\"/?desktop=fpl\""));
        assert!(!html.contains("data-desktop=\"mycelium\""));
        assert!(html.contains("Only Desktops granted to this principal are listed."));
    }

    #[test]
    fn account_initials_are_bounded() {
        assert_eq!(initials("Avery Wagar"), "AW");
        assert_eq!(initials(""), "·");
    }
}
