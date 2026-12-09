use reqwest::{Url, header::HeaderMap};
use serde::Serialize;
use std::error::Error;
use std::time::Duration;

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum PageStatus {
    Ready,
    Unavailable {
        reason: &'static str,
        detail: String,
    },
    FrameBlocked,
    RedirectBlocked,
    HttpError {
        status: u16,
    },
}

fn unavailable(error: reqwest::Error) -> PageStatus {
    let mut reason = if error.is_timeout() {
        "timeout"
    } else {
        "connection"
    };
    let error = error.without_url();
    let mut detail = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        if cause
            .downcast_ref::<std::io::Error>()
            .is_some_and(|error| error.kind() == std::io::ErrorKind::ConnectionRefused)
        {
            reason = "refused";
        }
        detail.push_str(": ");
        detail.push_str(&cause.to_string());
        source = cause.source();
    }
    PageStatus::Unavailable { reason, detail }
}

fn local(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && url.host_str().is_some_and(|host| {
            host == "localhost"
                || host
                    .trim_matches(['[', ']'])
                    .parse::<std::net::IpAddr>()
                    .is_ok_and(|address| address.is_loopback())
        })
}

fn scheme_matches(source: &str, target: &str) -> bool {
    source.eq_ignore_ascii_case(target)
        || (source.eq_ignore_ascii_case("http") && target == "https")
}

fn allows_ancestor(source: &str, page: &Url, ancestor: Option<&Url>) -> bool {
    let Some(ancestor) = ancestor else {
        return false;
    };
    if source == "*" {
        return matches!(ancestor.scheme(), "http" | "https") || ancestor.scheme() == page.scheme();
    }
    if source.eq_ignore_ascii_case("'self'") {
        return ancestor.origin() == page.origin();
    }
    if let Some(scheme) = source.strip_suffix(':') {
        return scheme_matches(scheme, ancestor.scheme());
    }
    let (scheme, address) = source.split_once("://").unwrap_or((page.scheme(), source));
    let (authority, path) = address.split_once('/').unwrap_or((address, ""));
    let any_port = authority.ends_with(":*");
    let authority = authority.strip_suffix(":*").unwrap_or(authority);
    let Ok(source) = Url::parse(&format!("{scheme}://{authority}/")) else {
        return false;
    };
    let host = source.host_str().unwrap_or("");
    let target = ancestor.host_str().unwrap_or("");
    let host_matches = host == "*"
        || host == target
        || host
            .strip_prefix("*.")
            .is_some_and(|suffix| target.ends_with(&format!(".{suffix}")));
    let port_matches = any_port
        || source.port_or_known_default() == ancestor.port_or_known_default()
        || (source.scheme() == "http"
            && ancestor.scheme() == "https"
            && source.port_or_known_default() == Some(80)
            && ancestor.port_or_known_default() == Some(443));
    // frame-ancestors matches ancestor origins, whose URL path is always '/'.
    source.username().is_empty()
        && source.password().is_none()
        && scheme_matches(source.scheme(), ancestor.scheme())
        && host_matches
        && port_matches
        && path.is_empty()
}

fn frame_blocked(headers: &HeaderMap, page: &Url, ancestor: Option<&Url>) -> bool {
    let ancestors = headers
        .get_all("content-security-policy")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .filter_map(|policy| {
            policy.split(';').find_map(|directive| {
                let mut words = directive.split_whitespace();
                words
                    .next()?
                    .eq_ignore_ascii_case("frame-ancestors")
                    .then(|| words.collect::<Vec<_>>())
            })
        })
        .collect::<Vec<_>>();
    if !ancestors.is_empty() {
        // An enforcing frame-ancestors directive takes precedence over X-Frame-Options.
        return ancestors.iter().any(|sources| {
            !sources
                .iter()
                .any(|source| allows_ancestor(source, page, ancestor))
        });
    }
    headers
        .get_all("x-frame-options")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|value| {
            matches!(
                value.trim().to_ascii_uppercase().as_str(),
                "DENY" | "SAMEORIGIN"
            )
        })
}

fn checked_url(value: &str, allow_remote: bool) -> Result<Url, String> {
    let url = Url::parse(value).map_err(|_| "Invalid page URL")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || matches!(url.host_str(), Some("tauri.localhost" | "ipc.localhost"))
        || (!allow_remote && !local(&url))
    {
        return Err(
            "Use an HTTP(S) page without credentials; remote checks require a user-opened page"
                .into(),
        );
    }
    Ok(url)
}

/// Diagnose pages without forwarding credentials or reading their bodies.
/// Remote opens pass their embedding origin; legacy diagnostics stay on loopback.
#[tauri::command]
pub async fn canvas_page_status(
    url: String,
    ancestor: Option<String>,
) -> Result<PageStatus, String> {
    let user_opened = ancestor.is_some();
    let mut url = checked_url(&url, user_opened)?;
    let ancestor = Url::parse(ancestor.as_deref().unwrap_or("http://tauri.localhost")).ok();
    crate::release::fetch::provider();
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()
        .map_err(|_| "Could not check the page")?;
    for _ in 0..4 {
        // HEAD can succeed while the document's GET closes without sending a response.
        let response = match client.get(url.clone()).send().await {
            Ok(response) => response,
            Err(error) => return Ok(unavailable(error)),
        };
        if response.status().is_redirection() {
            let next = response
                .headers()
                .get("location")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| url.join(value).ok());
            let Some(next) = next.filter(|next| {
                checked_url(next.as_str(), true).is_ok()
                    && ancestor
                        .as_ref()
                        .is_none_or(|app| app.origin() != next.origin())
            }) else {
                return Ok(PageStatus::RedirectBlocked);
            };
            if next.origin() != url.origin() {
                // Let the browser navigate with its own cookies and embedding checks.
                // The diagnostic client only contacts the origin the user selected.
                return Ok(if user_opened {
                    PageStatus::Ready
                } else {
                    PageStatus::RedirectBlocked
                });
            }
            url = next;
            continue;
        }
        if frame_blocked(response.headers(), &url, ancestor.as_ref()) {
            return Ok(PageStatus::FrameBlocked);
        }
        let status = response.status().as_u16();
        // An anonymous request is not evidence that the browser's authenticated GET will fail.
        if status == 404 || status == 410 || status >= 500 {
            return Ok(PageStatus::HttpError { status });
        }
        return Ok(PageStatus::Ready);
    }
    Ok(PageStatus::RedirectBlocked)
}

#[cfg(test)]
mod tests;
