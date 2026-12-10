use super::super::rpc;
use super::held;

#[test]
fn initialized_notifications_have_no_response() {
    let held = held();
    assert!(
        rpc::answer(
            &held.door,
            rpc::Scope::Inherited("nobody"),
            br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
        )
        .is_none()
    );
}
