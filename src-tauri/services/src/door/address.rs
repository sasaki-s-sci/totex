//! A session's own door, and whether it can reach it at all.

use totex_host::sync::lock;

use totex_host::host::Host;

use super::{Door, LOOPBACK};

/// What a session is handed so that whatever is run in it can find its own
/// door: the whole address, for an agent that expands one out of its
/// environment, and the same token on its own for an agent that can only be
/// told the name of a variable to read a credential from.
///
/// Both or neither. Which of the two an agent reads is the agent's business,
/// and a terminal is dressed before anybody knows which one will be run in it.
/// Handed to a shell as it starts and never again, so a terminal opened before
/// the server went up has nothing of this in it.
pub fn dressing(door: &Door, id: &str, cwd: &str) -> Result<Vec<(String, String)>, String> {
    let Some(port) = door.serving() else {
        return Ok(Vec::new());
    };
    let Some(host) = reachable(cwd) else {
        return Ok(Vec::new());
    };
    let mut tokens = lock(&door.tokens);
    if !tokens.contains_key(id) {
        let mut next = tokens.clone();
        next.insert(id.to_owned(), super::connection::fresh()?);
        door.sessions.remember("mcp.tokens", &next)?;
        *tokens = next;
    }
    let token = &tokens[id];
    Ok(vec![
        (
            super::ADDRESS_VAR.to_string(),
            format!("http://{host}:{port}/s/{token}"),
        ),
        (super::TOKEN_VAR.to_string(), token.clone()),
    ])
}

/// The address a session working in `cwd` can reach this server at, or nothing
/// where it cannot reach it at all.
///
/// A session in a WSL distribution is handed the same loopback address. Its
/// agent does not dial it from the distribution, whose loopback is this
/// machine's only under mirrored networking: it is registered there with a
/// bridge that posts through Windows' own curl — see `install` — which is on
/// this machine's loopback whatever networking the distribution has. A
/// session on a machine reached over ssh is never in doubt: that machine's
/// loopback is its own, and this server listens on nothing else.
fn reachable(cwd: &str) -> Option<&'static str> {
    match Host::of_str(cwd) {
        Host::Local | Host::Wsl(_) => Some(LOOPBACK),
        // Another machine cannot reach this server's loopback.
        Host::Ssh(_) => None,
    }
}
