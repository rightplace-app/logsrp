//! `@rightplace/logs` methods in Rust (profile `portable-wasm-v1`).
//!
//! A port of the Node sidecar methods in `../src/methods/`. The Applet ran in
//! the shared sidecar realm, so every Tauri command the TypeScript reached
//! with `ctx.invoke(cmd, args)` goes through the `core.invoke` command bridge
//! (desktop-design.md section 23.1); the commands are declared in
//! `applet.json` `portable.commands`.
//!
//! `discoverSources` probed 15 fixed system paths with `fs.access`. The module
//! has no file access, so the probe is `cmd_fs_stat` with the file's own
//! directory as `basePath`: any failure counts as "not present", like the
//! `catch` around `fs.access`. Intended difference: a candidate that is a
//! symlink pointing outside its directory is refused by the command's path
//! check and reported as absent, where `fs.access` would have found it.

use rp_applet_guest::{Ctx, MethodError};
use serde_json::{json, Value};

mod support;
use support::{to_js_string, truthy, Shape, R};

const APPLET_ID: &str = "@rightplace/logs";

rp_applet_guest::methods! {
    health => health,
    getResourceContext => get_resource_context,
    discoverSources => discover_sources,
    wordpressRequest => wordpress_request,
}

fn health(ctx: &Ctx, params: Value) -> R {
    Shape::new(&params, "params")?;
    support::health(ctx, APPLET_ID)
}

/// `row.<key>` of a value that may not be an object (`undefined` reads as null).
fn prop<'a>(v: &'a Value, key: &str) -> &'a Value {
    const NULL: Value = Value::Null;
    v.get(key).unwrap_or(&NULL)
}

/// Names `grouped[k]` resolves through the object prototype: `.push` is not a function there.
const PROTOTYPE_KEYS: [&str; 12] = [
    "constructor",
    "toString",
    "toLocaleString",
    "valueOf",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "__proto__",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];

fn get_resource_context(ctx: &Ctx, params: Value) -> R {
    let mut args = Shape::new(&params, "params")?;
    let resource_id = args.string("resourceId")?;
    args.opt_string("projectId")?;
    args.opt_string("folderPath")?;

    let mut lines: Vec<String> = vec!["# Logs Resource".into(), String::new(), format!("- **Resource:** `{resource_id}`")];
    let mut entries: Vec<Value> = Vec::new();
    let mut resource_name: Option<Value> = None;

    match ctx.op("resources.get", json!({ "id": resource_id })).map_err(rp_applet_guest::MethodError::from) {
        Ok(row) => {
            if truthy(&row) {
                if truthy(prop(&row, "name")) {
                    resource_name = Some(prop(&row, "name").clone());
                }
                let config = prop(&row, "configJson");
                if truthy(config) {
                    // JSON.parse(String(configJson)); a parse failure or a non-array `entries` is ignored.
                    if let Ok(cfg) = serde_json::from_str::<Value>(&to_js_string(config)) {
                        if let Some(list) = prop(&cfg, "entries").as_array() {
                            entries = list.clone();
                        }
                    }
                }
            }
        }
        Err(_) => {
            return Ok(json!({
                "markdown": format!("# Logs Resource\n\n_(Could not load context for `{resource_id}`)_\n")
            }));
        }
    }

    if let Some(name) = &resource_name {
        lines.push(format!("- **Name:** {}", to_js_string(name)));
    }
    lines.push(format!("- **Entries:** {}", entries.len()));
    lines.push(String::new());

    if !entries.is_empty() {
        const KEYS: [&str; 4] = ["local", "api", "wordpress", "other"];
        let mut grouped: [Vec<&Value>; 4] = Default::default();
        for entry in &entries {
            if entry.is_null() {
                return Err(MethodError::new(support::null_read_message("source")));
            }
            let source = prop(entry, "source");
            let key = if truthy(source) { to_js_string(source) } else { String::new() };
            let slot = match KEYS.iter().position(|k| *k == key) {
                Some(slot) => slot,
                None if truthy(source) && PROTOTYPE_KEYS.contains(&key.as_str()) => {
                    return Err(MethodError::new("grouped[k].push is not a function"));
                }
                None => 3,
            };
            grouped[slot].push(entry);
        }
        for (slot, key) in KEYS.iter().enumerate() {
            if grouped[slot].is_empty() {
                continue;
            }
            lines.push(format!("## {key} ({})", grouped[slot].len()));
            for entry in &grouped[slot] {
                // `e.label || e.filePath || e.url || e.id`: the last operand is returned as is.
                let label = ["label", "filePath", "url"]
                    .iter()
                    .map(|k| prop(entry, k))
                    .find(|v| truthy(v))
                    .map(to_js_string)
                    .unwrap_or_else(|| match entry.get("id") {
                        Some(id) => to_js_string(id),
                        None => "undefined".to_owned(),
                    });
                lines.push(format!("- {label}"));
            }
            lines.push(String::new());
        }
    }

    Ok(json!({ "markdown": format!("{}\n", lines.join("\n")) }))
}

/// `[group, label, candidate paths]` of the TypeScript `CANDIDATES`, in order.
const CANDIDATES: [(&str, &str, &[&str]); 7] = [
    ("system", "System Log", &["/var/log/system.log", "/var/log/syslog", "/var/log/messages"]),
    ("system", "Auth Log", &["/var/log/auth.log", "/var/log/secure"]),
    ("system", "Kernel Log", &["/var/log/kern.log", "/var/log/dmesg"]),
    ("web-server", "Nginx Access", &["/var/log/nginx/access.log", "/usr/local/var/log/nginx/access.log"]),
    ("web-server", "Nginx Error", &["/var/log/nginx/error.log", "/usr/local/var/log/nginx/error.log"]),
    ("web-server", "Apache Access", &["/var/log/apache2/access.log", "/var/log/httpd/access_log"]),
    ("web-server", "Apache Error", &["/var/log/apache2/error.log", "/var/log/httpd/error_log"]),
];

/// `wordpressRequest { wpResourceId, func, params }`: the page's WordPress log reads
/// (`detectLogPath`, `getErrorLogContent`) through the WordPress Applet's
/// `@rightplace/wp-core.apiRequest`, on that site's Resource (declared in `uses`).
fn wordpress_request(ctx: &Ctx, params: Value) -> R {
    let mut args = Shape::new(&params, "params")?;
    let wp_resource_id = args.string("wpResourceId")?;
    let func = args.string("func")?;
    let call_params = params.get("params").cloned().unwrap_or_else(|| json!({}));
    Ok(ctx.op(
        "methods.invoke",
        json!({
            "name": "@rightplace/wp-core.apiRequest",
            "params": { "resourceId": wp_resource_id, "func": func, "params": call_params },
        }),
    )?)
}

fn discover_sources(ctx: &Ctx, params: Value) -> R {
    // `z.object({}).passthrough()` accepts any object.
    Shape::new(&params, "params")?;
    let mut sources: Vec<Value> = Vec::new();
    for (group, label, paths) in CANDIDATES {
        for path in paths {
            // fs.access(path): any failure means the candidate is not present.
            if ctx.op("logFiles.exists", json!({ "path": path })).ok().and_then(|v| v.as_bool()) == Some(true) {
                sources.push(json!({ "group": group, "label": label, "path": path }));
                break;
            }
        }
    }
    Ok(Value::Array(sources))
}

#[cfg(test)]
mod tests;
