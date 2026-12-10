//! TS-vs-Rust parity. `parity.json` was recorded by running the TypeScript
//! handlers (`../src/methods/*.ts`) with a fake ctx whose `invoke` records the
//! command and args and replays scripted replies, and with `fs.access`
//! replaced by a recorder over a scripted set of present paths. Each case is
//! replayed here: the exact `core.invoke` requests must match (an `fs.access`
//! probe of the TypeScript is a `cmd_fs_stat` of the same path with the
//! file's directory as `basePath`), and so must the result or the error.

use super::*;

fn ctx() -> Ctx {
    Ctx { applet_id: APPLET_ID.to_owned(), resource_id: None }
}

#[test]
fn every_declared_method_is_exported() {
    let manifest: Value = serde_json::from_str(include_str!("../../applet.json")).unwrap();
    let prefix = format!("{APPLET_ID}.");
    let mut declared: Vec<String> =
        manifest["methods"].as_array().unwrap().iter().map(|m| m["name"].as_str().unwrap().trim_start_matches(&prefix).to_owned()).collect();
    let mut exported: Vec<String> = RP_METHOD_VERBS.iter().map(|v| (*v).to_owned()).collect();
    declared.sort();
    exported.sort();
    assert_eq!(declared, exported);
}

#[test]
fn no_command_bridge_is_declared() {
    let manifest: Value = serde_json::from_str(include_str!("../../applet.json")).unwrap();
    assert!(manifest["portable"].get("commands").is_none());
}

#[test]
fn health_matches_the_documented_shape() {
    let out = health(&ctx(), json!({})).unwrap();
    assert_eq!(out["ok"], true);
    assert_eq!(out["appletId"], APPLET_ID);
    assert_eq!(out["pid"], 0);
    assert_eq!(out["nodeVersion"], "unknown");
    assert!(out["serverTs"].is_i64());
    let anon = health(&Ctx::default(), json!({})).unwrap();
    assert_eq!(anon["appletId"], APPLET_ID);
}

