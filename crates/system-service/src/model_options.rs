use crate::{Result, SystemServiceError};
use serde::Deserialize;
use serde_json::Value;

fn invalid() -> SystemServiceError {
    SystemServiceError::InvalidJobRequest("invalid or noncanonical generationOptions".to_string())
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum OptionDescriptor {
    String {
        name: String,
        description: String,
        #[serde(rename = "enum")]
        values: Vec<String>,
    },
    Integer {
        name: String,
        description: String,
        minimum: Value,
        maximum: Value,
    },
    Boolean {
        name: String,
        description: String,
    },
}

impl OptionDescriptor {
    fn name(&self) -> &str {
        match self {
            Self::String { name, .. } | Self::Integer { name, .. } | Self::Boolean { name, .. } => {
                name
            }
        }
    }

    fn description(&self) -> &str {
        match self {
            Self::String { description, .. }
            | Self::Integer { description, .. }
            | Self::Boolean { description, .. } => description,
        }
    }
}

pub(crate) fn validate_descriptors(value: &Value) -> Result<()> {
    let descriptors: Vec<OptionDescriptor> =
        serde_json::from_value(value.clone()).map_err(|_| invalid())?;
    if descriptors.len() > 32 {
        return Err(invalid());
    }
    let mut previous = "";
    for descriptor in &descriptors {
        let name = descriptor.name();
        if name.is_empty()
            || name.len() > 64
            || name <= previous
            || !name.as_bytes()[0].is_ascii_lowercase()
            || !name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
        {
            return Err(invalid());
        }
        previous = name;
        let description = descriptor.description();
        if description.is_empty()
            || description.trim() != description
            || description.encode_utf16().count() > 512
        {
            return Err(invalid());
        }
        match descriptor {
            OptionDescriptor::String { values, .. } => {
                if values.is_empty() || values.len() > 32 {
                    return Err(invalid());
                }
                let mut previous_value: Option<&str> = None;
                for entry in values {
                    if entry.is_empty()
                        || entry.encode_utf16().count() > 128
                        || previous_value
                            .is_some_and(|p| p.encode_utf16().cmp(entry.encode_utf16()).is_ge())
                    {
                        return Err(invalid());
                    }
                    previous_value = Some(entry);
                }
            }
            OptionDescriptor::Integer {
                minimum, maximum, ..
            } => {
                let min = safe_integer(minimum)?;
                let max = safe_integer(maximum)?;
                if min > max {
                    return Err(invalid());
                }
            }
            OptionDescriptor::Boolean { .. } => {}
        }
    }
    Ok(())
}

fn safe_integer(value: &Value) -> Result<f64> {
    let number = value.as_f64().ok_or_else(invalid)?;
    if !number.is_finite() || number.fract() != 0.0 || number.abs() > 9_007_199_254_740_991.0 {
        return Err(invalid());
    }
    Ok(number)
}

pub(crate) fn validate_values(descriptors: Option<&Value>, value: &Value) -> Result<()> {
    let parsed_descriptors = match descriptors {
        Some(raw) => {
            validate_descriptors(raw)?;
            serde_json::from_value::<Vec<OptionDescriptor>>(raw.clone()).map_err(|_| invalid())?
        }
        None => Vec::new(),
    };
    if value.is_null() {
        return Ok(());
    }
    let options = value.as_object().ok_or_else(invalid)?;
    for (name, entry) in options {
        let option = parsed_descriptors
            .iter()
            .find(|item| item.name() == name)
            .ok_or_else(invalid)?;
        let valid = match option {
            OptionDescriptor::Boolean { .. } => entry.is_boolean(),
            OptionDescriptor::String { values, .. } => entry
                .as_str()
                .is_some_and(|s| values.iter().any(|allowed| allowed == s)),
            OptionDescriptor::Integer {
                minimum, maximum, ..
            } => safe_integer(entry)
                .is_ok_and(|n| n >= minimum.as_f64().unwrap() && n <= maximum.as_f64().unwrap()),
        };
        if !valid {
            return Err(invalid());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn validates_canonical_scalar_descriptors_and_values() {
        let descriptors = json!([
            {"name":"count","description":"Output count","type":"integer","minimum":1,"maximum":4},
            {"name":"quality","description":"Quality","type":"string","enum":["high","low"]},
            {"name":"watermark","description":"Watermark","type":"boolean"}
        ]);
        validate_descriptors(&descriptors).unwrap();
        validate_values(
            Some(&descriptors),
            &json!({"count":2.0,"quality":"high","watermark":false}),
        )
        .unwrap();
        for value in [
            json!({"count":0}),
            json!({"count":1.5}),
            json!({"quality":"auto"}),
            json!({"watermark":"true"}),
            json!({"model":"override"}),
        ] {
            assert!(validate_values(Some(&descriptors), &value).is_err());
        }
        assert!(validate_values(None, &json!({"quality":"high"})).is_err());
        validate_values(None, &json!({})).unwrap();
    }

    #[test]
    fn rejects_unbounded_duplicate_and_noncanonical_metadata() {
        for value in [
            json!([{"name":"quality","description":"Quality","type":"string","enum":["low","high"]}]),
            json!([{"name":"count","description":"Count","type":"integer","minimum":2,"maximum":1}]),
            json!([{"name":"quality","description":"Quality","type":"string","enum":["high","high"]}]),
            json!([{"name":"flag","description":"Flag","type":"boolean","extra":true}]),
            json!([{"name":"flag","description":" Flag","type":"boolean"}]),
        ] {
            assert!(validate_descriptors(&value).is_err());
        }
    }
}
