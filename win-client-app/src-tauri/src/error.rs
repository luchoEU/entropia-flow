use serde_json::{json, Value};

/// Errors carry the codes the client already handles.
#[derive(Debug)]
pub struct HostError {
    pub code: &'static str,
    pub message: String,
}

impl HostError {
    pub fn new(code: &'static str, message: impl ToString) -> Self {
        Self { code, message: message.to_string() }
    }
    pub fn to_value(&self) -> Value {
        json!({ "code": self.code, "message": self.message })
    }
}

pub type HostResult = Result<Value, HostError>;

pub fn text<'a>(args: &'a Value, name: &str) -> Result<&'a str, HostError> {
    args.get(name).and_then(Value::as_str).ok_or_else(|| HostError::new("NE_RT_NATRTER", format!("Missing argument: {name}")))
}

pub fn number(args: &Value, name: &str) -> Result<f64, HostError> {
    args.get(name).and_then(Value::as_f64).ok_or_else(|| HostError::new("NE_RT_NATRTER", format!("Missing argument: {name}")))
}
