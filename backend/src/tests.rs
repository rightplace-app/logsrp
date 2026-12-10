//! TS-vs-Rust parity. `parity.json` was recorded by running the TypeScript
//! handlers (`../src/methods/*.ts`) with a fake ctx whose `invoke` records the
//! command and args and replays scripted replies, and with `fs.access`
//! replaced by a recorder over a scripted set of present paths. Each case is
//! replayed here: the exact `core.invoke` requests must match (an `fs.access`
//! probe of the TypeScript is a `cmd_fs_stat` of the same path with the
//! file's directory as `basePath`), and so must the result or the error.

use super::*;
use rp_applet_guest::testing::set_op_handler;
use std::cell::RefCell;
use std::collections::HashSet;
use std::rc::Rc;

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
fn replays_every_recorded_typescript_case() {
    let cases: Vec<Value> = serde_json::from_str(include_str!("../parity.json")).unwrap();
    assert!(cases.len() >= 28);
    for case in cases {
        let name = case["name"].as_str().unwrap().to_owned();
        let verb = case["verb"].as_str().unwrap();
        let present: HashSet<String> = case["present"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_owned()).collect();
        let replies: Vec<Value> = case["replies"].as_array().unwrap().clone();
        let seen: Rc<RefCell<Vec<Value>>> = Rc::default();
        let queue = Rc::new(RefCell::new(replies.into_iter()));
        let (seen_in, queue_in) = (seen.clone(), queue.clone());
        set_op_handler(move |op, params| {
            if op == "logFiles.exists" {
                // The recorded TypeScript call is `fs.access(path)`.
                let path = params["path"].as_str().unwrap();
                assert_eq!(params.as_object().unwrap().len(), 1);
                seen_in.borrow_mut().push(json!({ "fsAccess": path }));
                return Ok(json!(present.contains(path)));
            }
            // `resources.get` replaced `cmd_get_resource` with the same id; the recordings keep the old name.
            assert_eq!(op, "resources.get");
            let params = json!({ "cmd": "cmd_get_resource", "args": { "id": params["id"] } });
            seen_in.borrow_mut().push(json!({ "cmd": params["cmd"], "args": params["args"] }));
            match queue_in.borrow_mut().next() {
                Some(reply) if reply.get("err").is_some() => Err(("failed".into(), reply["err"].as_str().unwrap().into())),
                Some(reply) => Ok(reply["ok"].clone()),
                None => Ok(Value::Null),
            }
        });
        let handler = RP_METHODS.iter().find(|(v, _)| *v == verb).unwrap().1;
        let outcome = handler(&ctx(), case["params"].clone());
        assert_eq!(Value::Array(seen.borrow().clone()), case["calls"], "{name}: host calls");
        match (&case["error"], outcome) {
            (Value::Null, Ok(result)) => {
                if verb == "health" {
                    // pid, nodeVersion and serverTs vary per host; the shape is fixed.
                    assert_eq!(result["ok"], case["result"]["ok"], "{name}: ok");
                    assert_eq!(result["appletId"], case["result"]["appletId"], "{name}: appletId");
                    assert!(result["pid"].is_i64() && result["nodeVersion"].is_string() && result["serverTs"].is_i64(), "{name}: shape");
                } else {
                    assert_eq!(result, case["result"], "{name}: result");
                }
            }
            (Value::String(message), Err(err)) => {
                assert_eq!(&err.message, message, "{name}: error");
                if let Some(code) = case["code"].as_str() {
                    assert_eq!(err.code.as_deref(), Some(code), "{name}: code");
                }
            }
            (expected, got) => panic!("{name}: expected {expected:?}, got {got:?}"),
        }
    }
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

