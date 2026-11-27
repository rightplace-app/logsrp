//! Helpers that reproduce what the TypeScript relied on: JavaScript
//! truthiness and stringification, the Zod params/returns schemas of
//! `defineMethod` (unknown keys dropped, `METHOD_VALIDATION_FAILED` on a
//! mismatch) and the two base64 decoders (`Buffer` and `atob`).

use rp_applet_guest::{Ctx, MethodError};
use serde_json::{json, Map, Value};

pub type R = Result<Value, MethodError>;

/// JavaScript truthiness of a JSON value.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(true),
        Value::String(s) => !s.is_empty(),
        Value::Array(_) | Value::Object(_) => true,
    }
}

/// `${value}` for a JSON value.
pub fn to_js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".to_owned(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else {
                let f = n.as_f64().unwrap_or(0.0);
                if f.fract() == 0.0 && f.abs() < 1e21 {
                    format!("{}", f as i128)
                } else {
                    format!("{f}")
                }
            }
        }
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .map(|item| if item.is_null() { String::new() } else { to_js_string(item) })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_owned(),
    }
}

/// The message V8 raises for a property read on `null`.
pub fn null_read_message(prop: &str) -> String {
    format!("Cannot read properties of null (reading '{prop}')")
}

/// `{ ok, appletId, pid, nodeVersion, serverTs }` of the liveness probe.
pub fn health(ctx: &Ctx, default_applet_id: &str) -> R {
    let applet = if ctx.applet_id.is_empty() { default_applet_id.to_owned() } else { ctx.applet_id.clone() };
    Ok(json!({ "ok": true, "appletId": applet, "pid": 0, "nodeVersion": "unknown", "serverTs": rp_applet_guest::now_ms() as i64 }))
}

fn validation(phase: &str) -> MethodError {
    MethodError::coded("METHOD_VALIDATION_FAILED", format!("Validation failed for {phase}"))
}

/// A `z.object({...})`: reads the declared keys and drops the rest.
pub struct Shape<'a> {
    src: &'a Map<String, Value>,
    out: Map<String, Value>,
    phase: &'static str,
}

impl<'a> Shape<'a> {
    pub fn new(value: &'a Value, phase: &'static str) -> Result<Self, MethodError> {
        match value {
            Value::Object(src) => Ok(Self { src, out: Map::new(), phase }),
            _ => Err(validation(phase)),
        }
    }

    fn bad<T>(&self) -> Result<T, MethodError> {
        Err(validation(self.phase))
    }

    fn put(&mut self, key: &str, value: Value) {
        self.out.insert(key.to_owned(), value);
    }

    /// `z.string()`
    pub fn string(&mut self, key: &str) -> Result<String, MethodError> {
        match self.src.get(key) {
            Some(Value::String(s)) => {
                self.put(key, Value::String(s.clone()));
                Ok(s.clone())
            }
            _ => self.bad(),
        }
    }

    /// `z.string().optional()`
    pub fn opt_string(&mut self, key: &str) -> Result<Option<String>, MethodError> {
        match self.src.get(key) {
            None => Ok(None),
            Some(Value::String(s)) => {
                self.put(key, Value::String(s.clone()));
                Ok(Some(s.clone()))
            }
            _ => self.bad(),
        }
    }

}

