use schemars::schema::RootSchema;
use serde_json::Value;
use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use typify::{TypeSpace, TypeSpaceSettings};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args_os().skip(1);
    let schema_path = PathBuf::from(args.next().ok_or("missing schema path")?);
    let output_path = PathBuf::from(args.next().ok_or("missing output path")?);
    if args.next().is_some() {
        return Err("unexpected codegen argument".into());
    }

    let raw_schema = fs::read_to_string(&schema_path)?;
    let schema_json: Value = serde_json::from_str(&raw_schema)?;
    let schema: RootSchema = serde_json::from_str(&raw_schema)?;
    let mut settings = TypeSpaceSettings::default();
    settings.with_struct_builder(false);
    settings.with_replacement("JsonValue", "::serde_json::Value", [].into_iter());
    let mut type_space = TypeSpace::new(&settings);
    type_space.add_root_schema(schema)?;

    let dispatch_fn = generate_command_dispatcher(&schema_json)?;
    let generated = format!(
        "// Generated from schemas/storage-rpc/storage-rpc.schema.json. Do not edit.\n\n{}\n\n{}\n",
        type_space.to_stream(),
        dispatch_fn
    );
    fs::write(&output_path, generated)?;
    let status = Command::new("rustfmt").arg(&output_path).status()?;
    if !status.success() {
        return Err("rustfmt failed for generated storage RPC code".into());
    }
    Ok(())
}

fn generate_command_dispatcher(schema: &Value) -> Result<String, Box<dyn std::error::Error>> {
    let defs = schema
        .get("$defs")
        .and_then(Value::as_object)
        .ok_or("storage RPC schema missing $defs")?;
    let top_branches = defs
        .get("StorageRpcCommand")
        .and_then(|v| v.get("oneOf"))
        .and_then(Value::as_array)
        .ok_or("StorageRpcCommand missing oneOf")?;

    let mut arms = String::new();
    for branch in top_branches {
        let ref_name = ref_def_name(branch)?;
        let def = defs
            .get(ref_name)
            .ok_or_else(|| format!("missing $defs/{ref_name}"))?;
        if let Some(command_name) = single_command_enum(def) {
            writeln!(
                arms,
                "        {command_name:?} => Ok(Some(StorageRpcCommand::{ref_name}(::serde_json::from_value(value)?))),"
            )?;
            continue;
        }
        let domain_branches = def
            .get("oneOf")
            .and_then(Value::as_array)
            .ok_or_else(|| format!("domain command enum {ref_name} missing oneOf"))?;
        for cmd_branch in domain_branches {
            let cmd_name = ref_def_name(cmd_branch)?;
            let cmd_def = defs
                .get(cmd_name)
                .ok_or_else(|| format!("missing $defs/{cmd_name}"))?;
            let command_literal = single_command_enum(cmd_def)
                .ok_or_else(|| format!("command {cmd_name} missing singleton command enum"))?;
            writeln!(
                arms,
                "        {command_literal:?} => Ok(Some(StorageRpcCommand::{ref_name}({ref_name}::{cmd_name}(::serde_json::from_value(value)?)))),"
            )?;
        }
    }

    Ok(format!(
        "#[allow(dead_code)]\npub fn deserialize_storage_rpc_command(command: &str, value: ::serde_json::Value) -> ::std::result::Result<Option<StorageRpcCommand>, ::serde_json::Error> {{\n    match command {{\n{arms}        _ => Ok(None),\n    }}\n}}"
    ))
}

fn ref_def_name(branch: &Value) -> Result<&str, Box<dyn std::error::Error>> {
    let reference = branch
        .get("$ref")
        .and_then(Value::as_str)
        .ok_or("command branch missing $ref")?;
    reference
        .strip_prefix("#/$defs/")
        .ok_or_else(|| format!("unexpected command $ref: {reference}").into())
}

fn single_command_enum(def: &Value) -> Option<&str> {
    let values = def.pointer("/properties/command/enum")?.as_array()?;
    if values.len() != 1 {
        return None;
    }
    values[0].as_str()
}
