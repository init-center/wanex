use base64::prelude::*;
use serde::{de::DeserializeOwned, Serialize};
use serde_json::{Map, Value};
use wanex_system_service::SystemServiceError;

pub(super) fn take_request<T: DeserializeOwned>(
    body: &mut Map<String, Value>,
) -> Result<T, SystemServiceError> {
    take_field(body, "request")
}

pub(super) fn take_field<T: DeserializeOwned>(
    body: &mut Map<String, Value>,
    key: &str,
) -> Result<T, SystemServiceError> {
    let value = body.remove(key).ok_or_else(|| {
        SystemServiceError::InvalidInput(format!("missing required field `{key}`"))
    })?;
    serde_json::from_value(value).map_err(Into::into)
}

pub(super) fn take_optional_field<T: DeserializeOwned>(
    body: &mut Map<String, Value>,
    key: &str,
) -> Result<Option<T>, SystemServiceError> {
    match body.remove(key) {
        None | Some(Value::Null) => Ok(None),
        Some(value) => serde_json::from_value(value).map(Some).map_err(Into::into),
    }
}

pub(super) fn take_str(
    body: &mut Map<String, Value>,
    key: &str,
) -> Result<String, SystemServiceError> {
    take_field(body, key)
}

pub(super) fn encode_response<T: Serialize>(value: T) -> Result<String, SystemServiceError> {
    serde_json::to_string(&value).map_err(Into::into)
}

pub(super) fn decode_base64(value: &str) -> Result<Vec<u8>, SystemServiceError> {
    BASE64_STANDARD.decode(value).map_err(|error| {
        SystemServiceError::InvalidLogicalPath(format!("invalid base64 content: {error}"))
    })
}

pub(super) fn optional_positive_i64(
    value: Option<u64>,
    field: &str,
) -> Result<Option<i64>, SystemServiceError> {
    value
        .map(|value| {
            i64::try_from(value).map_err(|_| {
                SystemServiceError::InvalidInput(format!("{field} exceeds supported range"))
            })
        })
        .transpose()
}
