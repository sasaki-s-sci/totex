use reqwest::Url;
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

/// Only probe local development servers. Navigation, cookies and all remote
/// requests belong to the page's own browser context.
#[tauri::command]
pub async fn canvas_page_status(url: String) -> Result<PageStatus, String> {
    let mut url = Url::parse(&url).map_err(|_| "Invalid local page URL")?;
    if !local(&url) {
        return Err("Only loopback URLs without credentials can be checked".into());
    }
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
            let Some(next) =
                next.filter(|next| totex_services::door::canvas::web_url(next.as_str()).is_ok())
            else {
                return Ok(PageStatus::RedirectBlocked);
            };
            if next.origin() != url.origin() {
                return Ok(PageStatus::Ready);
            }
            url = next;
            continue;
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
