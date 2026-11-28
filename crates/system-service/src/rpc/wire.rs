use base64::prelude::*;
use serde::{de::DeserializeOwned, Serialize};
use wanex_system_service::SystemServiceError;

pub(super) fn project_wire<T: Serialize, U: DeserializeOwned>(
    value: T,
) -> Result<U, SystemServiceError> {
    let bytes = serde_json::to_vec(&value)?;
    serde_json::from_slice(&bytes).map_err(Into::into)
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
    value: Option<std::num::NonZeroU64>,
    field: &str,
) -> Result<Option<i64>, SystemServiceError> {
    value
        .map(|value| {
            i64::try_from(value.get()).map_err(|_| {
                SystemServiceError::InvalidInput(format!("{field} exceeds supported range"))
            })
        })
        .transpose()
}
