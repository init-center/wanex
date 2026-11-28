use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::fmt::Write as _;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

const TYPE_NULL: u8 = 1 << 0;
const TYPE_BOOL: u8 = 1 << 1;
const TYPE_INT: u8 = 1 << 2;
const TYPE_NUM: u8 = 1 << 3;
const TYPE_STR: u8 = 1 << 4;
const TYPE_ARR: u8 = 1 << 5;
const TYPE_OBJ: u8 = 1 << 6;

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Lit {
    Null,
    Bool(bool),
    Int(i64),
    Str(String),
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
enum IrNode {
    Any,
    OneOf(Vec<u16>),
    AnyOf(Vec<u16>),
    Const(Lit),
    Enum(Vec<Lit>),
    Prim {
        types: u8,
        min_len: Option<usize>,
        max_len: Option<usize>,
        min_i: Option<i128>,
        max_i: Option<i128>,
    },
    Array {
        item: u16,
        min_items: Option<usize>,
        max_items: Option<usize>,
        unique: bool,
    },
    Object {
        required: Vec<String>,
        props: Vec<(String, u16)>,
        deny_additional: bool,
        additional: Option<u16>,
    },
    All(Vec<u16>),
}

struct Compiler<'a> {
    defs: &'a serde_json::Map<String, Value>,
    nodes: Vec<IrNode>,
    intern: BTreeMap<IrNode, u16>,
    def_slots: BTreeMap<String, u16>,
}

impl<'a> Compiler<'a> {
    fn new(defs: &'a serde_json::Map<String, Value>) -> Self {
        let mut compiler = Self {
            defs,
            nodes: Vec::new(),
            intern: BTreeMap::new(),
            def_slots: BTreeMap::new(),
        };
        let any_id = compiler.intern_node(IrNode::Any);
        debug_assert_eq!(any_id, 0);
        compiler
    }

    fn intern_node(&mut self, node: IrNode) -> u16 {
        if let Some(&id) = self.intern.get(&node) {
            return id;
        }
        let id = u16::try_from(self.nodes.len()).expect("schema node table fits in u16");
        self.nodes.push(node.clone());
        self.intern.insert(node, id);
        id
    }

    fn compile_def(&mut self, name: &str) -> Result<u16, Box<dyn std::error::Error>> {
        if name == "JsonValue" {
            return Ok(0);
        }
        if let Some(&id) = self.def_slots.get(name) {
            return Ok(id);
        }
        let def = self
            .defs
            .get(name)
            .ok_or_else(|| format!("missing $defs/{name}"))?;
        // Reserve a slot only if recursive (not needed unless self-referential, so check first).
        let id = self.compile_schema(def)?;
        self.def_slots.insert(name.to_string(), id);
        Ok(id)
    }

    fn compile_schema(&mut self, schema: &Value) -> Result<u16, Box<dyn std::error::Error>> {
        let obj = schema.as_object().ok_or("schema node must be an object")?;
        let mut parts: Vec<u16> = Vec::new();

        if let Some(reference) = obj.get("$ref").and_then(Value::as_str) {
            let name = reference
                .strip_prefix("#/$defs/")
                .ok_or_else(|| format!("unexpected $ref: {reference}"))?;
            let target = self.compile_def(name)?;
            if target != 0 {
                parts.push(target);
            }
        }

        if let Some(branches) = obj.get("oneOf").and_then(Value::as_array) {
            let mut ids = Vec::with_capacity(branches.len());
            for branch in branches {
                ids.push(self.compile_schema(branch)?);
            }
            parts.push(self.intern_node(IrNode::OneOf(ids)));
        }

        if let Some(branches) = obj.get("anyOf").and_then(Value::as_array) {
            let mut ids = Vec::with_capacity(branches.len());
            for branch in branches {
                ids.push(self.compile_schema(branch)?);
            }
            parts.push(self.intern_node(IrNode::AnyOf(ids)));
        }

        if let Some(const_val) = obj.get("const") {
            parts.push(self.intern_node(IrNode::Const(value_to_lit(const_val)?)));
        }

        if let Some(enum_vals) = obj.get("enum").and_then(Value::as_array) {
            let mut lits = Vec::with_capacity(enum_vals.len());
            for literal in enum_vals {
                lits.push(value_to_lit(literal)?);
            }
            parts.push(self.intern_node(IrNode::Enum(lits)));
        }

        let types = parse_type_mask(obj.get("type"))?;
        let min_len = obj
            .get("minLength")
            .and_then(Value::as_u64)
            .map(|n| n as usize);
        let max_len = obj
            .get("maxLength")
            .and_then(Value::as_u64)
            .map(|n| n as usize);
        let min_i = obj.get("minimum").map(value_to_i128).transpose()?;
        let max_i = obj.get("maximum").map(value_to_i128).transpose()?;

        let is_pure_array = types == TYPE_ARR
            && min_len.is_none()
            && max_len.is_none()
            && min_i.is_none()
            && max_i.is_none();
        let is_pure_object = types == TYPE_OBJ
            && min_len.is_none()
            && max_len.is_none()
            && min_i.is_none()
            && max_i.is_none();

        let has_array_kw = obj.contains_key("items")
            || obj.contains_key("minItems")
            || obj.contains_key("maxItems")
            || obj.contains_key("uniqueItems");
        let has_object_kw = obj.contains_key("required")
            || obj.contains_key("properties")
            || obj.contains_key("additionalProperties");

        if (types != 0 && !(is_pure_array && has_array_kw) && !(is_pure_object && has_object_kw))
            || min_len.is_some()
            || max_len.is_some()
            || min_i.is_some()
            || max_i.is_some()
        {
            parts.push(self.intern_node(IrNode::Prim {
                types,
                min_len,
                max_len,
                min_i,
                max_i,
            }));
        }

        if has_array_kw {
            let item = match obj.get("items") {
                Some(item_schema) => self.compile_schema(item_schema)?,
                None => 0,
            };
            let min_items = obj
                .get("minItems")
                .and_then(Value::as_u64)
                .map(|n| n as usize);
            let max_items = obj
                .get("maxItems")
                .and_then(Value::as_u64)
                .map(|n| n as usize);
            let unique = obj
                .get("uniqueItems")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            parts.push(self.intern_node(IrNode::Array {
                item,
                min_items,
                max_items,
                unique,
            }));
        }

        if has_object_kw {
            let required = obj
                .get("required")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .map(|v| {
                            v.as_str()
                                .map(str::to_owned)
                                .ok_or("required entry must be string")
                        })
                        .collect::<Result<Vec<_>, _>>()
                })
                .transpose()?
                .unwrap_or_default();
            let mut props: Vec<(String, u16)> = Vec::new();
            if let Some(prop_map) = obj.get("properties").and_then(Value::as_object) {
                let sorted: BTreeMap<&str, &Value> =
                    prop_map.iter().map(|(k, v)| (k.as_str(), v)).collect();
                for (k, v) in sorted {
                    let child = self.compile_schema(v)?;
                    props.push((k.to_string(), child));
                }
            }
            let (deny_additional, additional) = match obj.get("additionalProperties") {
                Some(Value::Bool(false)) => (true, None),
                Some(v) if v.is_object() => {
                    let id = self.compile_schema(v)?;
                    (false, if id == 0 { None } else { Some(id) })
                }
                _ => (false, None),
            };
            parts.push(self.intern_node(IrNode::Object {
                required,
                props,
                deny_additional,
                additional,
            }));
        }

        Ok(match parts.len() {
            0 => 0,
            1 => parts[0],
            _ => self.intern_node(IrNode::All(parts)),
        })
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args_os().skip(1);
    let schema_path = PathBuf::from(args.next().ok_or("missing schema path")?);
    let output_path = PathBuf::from(args.next().ok_or("missing output path")?);
    if args.next().is_some() {
        return Err("unexpected codegen argument".into());
    }

    let raw_schema = fs::read_to_string(&schema_path)?;
    let schema_json: Value = serde_json::from_str(&raw_schema)?;
    let generated = generate_validator_module(&schema_json)?;
    fs::write(&output_path, generated)?;
    let status = Command::new("rustfmt").arg(&output_path).status()?;
    if !status.success() {
        return Err("rustfmt failed for generated storage RPC code".into());
    }
    Ok(())
}

fn generate_validator_module(schema: &Value) -> Result<String, Box<dyn std::error::Error>> {
    let defs = schema
        .get("$defs")
        .and_then(Value::as_object)
        .ok_or("storage RPC schema missing $defs")?;
    let top_branches = defs
        .get("StorageRpcCommand")
        .and_then(|v| v.get("oneOf"))
        .and_then(Value::as_array)
        .ok_or("StorageRpcCommand missing oneOf")?;

    let mut compiler = Compiler::new(defs);
    let mut commands: Vec<(String, &'static str, u16)> = Vec::new();
    let mut seen_commands: BTreeSet<String> = BTreeSet::new();

    for branch in top_branches {
        let ref_name = ref_def_name(branch)?;
        let def = defs
            .get(ref_name)
            .ok_or_else(|| format!("missing $defs/{ref_name}"))?;
        let domain_variant = domain_enum_variant(ref_name)?;
        if let Some(command_name) = single_command_enum(def) {
            let node_id = compiler.compile_def(ref_name)?;
            if !seen_commands.insert(command_name.to_string()) {
                return Err(format!("duplicate command {command_name}").into());
            }
            commands.push((command_name.to_string(), domain_variant, node_id));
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
            let node_id = compiler.compile_def(cmd_name)?;
            if !seen_commands.insert(command_literal.to_string()) {
                return Err(format!("duplicate command {command_literal}").into());
            }
            commands.push((command_literal.to_string(), domain_variant, node_id));
        }
    }

    let mut out = String::with_capacity(64 * 1024);
    writeln!(
        out,
        "// Generated from schemas/storage-rpc/storage-rpc.schema.json. Do not edit."
    )?;
    writeln!(out)?;
    writeln!(out, "use serde_json::Value;")?;
    writeln!(out)?;
    writeln!(
        out,
        r#"#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StorageRpcDomain {{
    Describe,
    Runtime,
    Sessions,
    Context,
    Scheduler,
    Tools,
    Workspace,
    Plan,
    Objective,
    Delegation,
    Team,
    Plugin,
    Connector,
    Channel,
    MediaGeneration,
}}

const TYPE_NULL: u8 = 1 << 0;
const TYPE_BOOL: u8 = 1 << 1;
const TYPE_INT: u8 = 1 << 2;
const TYPE_NUM: u8 = 1 << 3;
const TYPE_STR: u8 = 1 << 4;
const TYPE_ARR: u8 = 1 << 5;
const TYPE_OBJ: u8 = 1 << 6;

#[allow(dead_code)]
#[derive(Clone, Copy)]
enum Lit {{
    Null,
    Bool(bool),
    Int(i64),
    Str(&'static str),
}}

#[allow(dead_code)]
#[derive(Clone, Copy)]
enum Node {{
    Any,
    OneOf(&'static [u16]),
    AnyOf(&'static [u16]),
    Const(Lit),
    Enum(&'static [Lit]),
    Prim {{
        types: u8,
        min_len: Option<usize>,
        max_len: Option<usize>,
        min_i: Option<i128>,
        max_i: Option<i128>,
    }},
    Array {{
        item: u16,
        min_items: Option<usize>,
        max_items: Option<usize>,
        unique: bool,
    }},
    Object {{
        required: &'static [&'static str],
        props: &'static [(&'static str, u16)],
        deny_additional: bool,
        additional: Option<u16>,
    }},
    All(&'static [u16]),
}}

pub fn validate_storage_rpc_command(
    command: &str,
    value: &Value,
) -> Result<Option<StorageRpcDomain>, String> {{
    let Some((domain, node_id)) = lookup_command(command) else {{
        return Ok(None);
    }};
    validate_node(node_id, value)?;
    Ok(Some(domain))
}}

fn lookup_command(command: &str) -> Option<(StorageRpcDomain, u16)> {{
    match command {{"#
    )?;
    for (cmd_literal, domain_variant, node_id) in &commands {
        writeln!(
            out,
            "        {cmd_literal:?} => Some((StorageRpcDomain::{domain_variant}, {node_id})),"
        )?;
    }
    writeln!(out, "        _ => None,")?;
    writeln!(out, "    }}")?;
    writeln!(out, "}}")?;
    writeln!(out)?;

    writeln!(
        out,
        r#"fn lit_matches(value: &Value, lit: Lit) -> bool {{
    match lit {{
        Lit::Null => value.is_null(),
        Lit::Bool(b) => value.as_bool() == Some(b),
        Lit::Int(i) => value.as_i64() == Some(i),
        Lit::Str(s) => value.as_str() == Some(s),
    }}
}}

fn format_lit(lit: Lit) -> String {{
    match lit {{
        Lit::Null => "null".to_string(),
        Lit::Bool(b) => b.to_string(),
        Lit::Int(i) => i.to_string(),
        Lit::Str(s) => format!("`{{s}}`"),
    }}
}}

fn format_enum_error(value: &Value, lits: &[Lit]) -> String {{
    let expected = lits
        .iter()
        .map(|&lit| format_lit(lit))
        .collect::<Vec<_>>()
        .join(", ");
    match value.as_str() {{
        Some(s) => format!("unknown variant `{{s}}`, expected one of {{expected}}"),
        None => format!("unknown variant, expected one of {{expected}}"),
    }}
}}

fn type_matches(value: &Value, mask: u8) -> bool {{
    (mask & TYPE_NULL != 0 && value.is_null())
        || (mask & TYPE_BOOL != 0 && value.is_boolean())
        || (mask & TYPE_INT != 0 && (value.is_i64() || value.is_u64()))
        || (mask & TYPE_NUM != 0 && value.is_number())
        || (mask & TYPE_STR != 0 && value.is_string())
        || (mask & TYPE_ARR != 0 && value.is_array())
        || (mask & TYPE_OBJ != 0 && value.is_object())
}}

fn validate_node(node_id: u16, value: &Value) -> Result<(), String> {{
    match NODES[node_id as usize] {{
        Node::Any => Ok(()),
        Node::OneOf(branches) => {{
            let mut matched = 0usize;
            let mut first_err: Option<String> = None;
            for &branch in branches {{
                match validate_node(branch, value) {{
                    Ok(()) => matched += 1,
                    Err(err) => {{
                        if first_err.is_none() {{
                            first_err = Some(err);
                        }}
                    }}
                }}
            }}
            if matched == 1 {{
                Ok(())
            }} else if matched == 0 {{
                Err(first_err.unwrap_or_else(|| "value matched no oneOf branch".to_string()))
            }} else {{
                Err("value matched multiple oneOf branches".to_string())
            }}
        }}
        Node::AnyOf(branches) => {{
            let mut first_err: Option<String> = None;
            for &branch in branches {{
                match validate_node(branch, value) {{
                    Ok(()) => return Ok(()),
                    Err(err) => {{
                        if first_err.is_none() {{
                            first_err = Some(err);
                        }}
                    }}
                }}
            }}
            Err(first_err.unwrap_or_else(|| "value matched no anyOf branch".to_string()))
        }}
        Node::Const(lit) => {{
            if lit_matches(value, lit) {{
                Ok(())
            }} else {{
                Err("value does not match const".to_string())
            }}
        }}
        Node::Enum(lits) => {{
            if lits.iter().any(|&lit| lit_matches(value, lit)) {{
                Ok(())
            }} else {{
                Err(format_enum_error(value, lits))
            }}
        }}
        Node::Prim {{
            types,
            min_len,
            max_len,
            min_i,
            max_i,
        }} => {{
            if types != 0 && !type_matches(value, types) {{
                return Err("value has unexpected JSON type".to_string());
            }}
            if let Some(s) = value.as_str() {{
                if min_len.is_some() || max_len.is_some() {{
                    let len = s.chars().count();
                    if let Some(min) = min_len {{
                        if len < min {{
                            return Err(format!("string length {{len}} is less than minimum {{min}}"));
                        }}
                    }}
                    if let Some(max) = max_len {{
                        if len > max {{
                            return Err(format!("string length {{len}} exceeds maximum {{max}}"));
                        }}
                    }}
                }}
            }}
            if (min_i.is_some() || max_i.is_some()) && value.is_number() {{
                let Some(n) = value
                    .as_i64()
                    .map(i128::from)
                    .or_else(|| value.as_u64().map(i128::from))
                else {{
                    return Err("expected integer".to_string());
                }};
                if let Some(min) = min_i {{
                    if n < min {{
                        return Err(format!("integer {{n}} is less than minimum {{min}}"));
                    }}
                }}
                if let Some(max) = max_i {{
                    if n > max {{
                        return Err(format!("integer {{n}} exceeds maximum {{max}}"));
                    }}
                }}
            }}
            Ok(())
        }}
        Node::Array {{
            item,
            min_items,
            max_items,
            unique,
        }} => {{
            let Some(arr) = value.as_array() else {{
                return Err("expected array".to_string());
            }};
            if let Some(min) = min_items {{
                if arr.len() < min {{
                    return Err("array has fewer items than minimum".to_string());
                }}
            }}
            if let Some(max) = max_items {{
                if arr.len() > max {{
                    return Err("array exceeds maximum items".to_string());
                }}
            }}
            if unique {{
                for i in 0..arr.len() {{
                    for j in (i + 1)..arr.len() {{
                        if arr[i] == arr[j] {{
                            return Err("array contains duplicate items".to_string());
                        }}
                    }}
                }}
            }}
            if item != 0 {{
                for (index, entry) in arr.iter().enumerate() {{
                    validate_node(item, entry).map_err(|err| format!("[{{index}}].{{err}}"))?;
                }}
            }}
            Ok(())
        }}
        Node::Object {{
            required,
            props,
            deny_additional,
            additional,
        }} => {{
            let Some(obj) = value.as_object() else {{
                return Err("expected object".to_string());
            }};
            for &field in required {{
                if !obj.contains_key(field) {{
                    return Err(format!("missing required field {{field}}"));
                }}
            }}
            for (key, prop_val) in obj {{
                if let Ok(index) = props.binary_search_by_key(&key.as_str(), |&(name, _)| name) {{
                    let prop_node = props[index].1;
                    if prop_node != 0 {{
                        validate_node(prop_node, prop_val)
                            .map_err(|err| format!("{{key}}.{{err}}"))?;
                    }}
                }} else if deny_additional {{
                    return Err(format!("unknown field {{key}}"));
                }} else if let Some(add_node) = additional {{
                    validate_node(add_node, prop_val)
                        .map_err(|err| format!("{{key}}.{{err}}"))?;
                }}
            }}
            Ok(())
        }}
        Node::All(parts) => {{
            for &part in parts {{
                validate_node(part, value)?;
            }}
            Ok(())
        }}
    }}
}}

const NODES: &[Node] = &["#
    )?;

    for node in &compiler.nodes {
        write!(out, "    ")?;
        emit_ir_node(&mut out, node)?;
        writeln!(out, ",")?;
    }
    writeln!(out, "];")?;

    Ok(out)
}

fn emit_ir_node(out: &mut String, node: &IrNode) -> Result<(), Box<dyn std::error::Error>> {
    match node {
        IrNode::Any => write!(out, "Node::Any")?,
        IrNode::OneOf(ids) => write!(out, "Node::OneOf(&{ids:?})")?,
        IrNode::AnyOf(ids) => write!(out, "Node::AnyOf(&{ids:?})")?,
        IrNode::Const(lit) => {
            write!(out, "Node::Const(")?;
            emit_lit(out, lit)?;
            write!(out, ")")?;
        }
        IrNode::Enum(lits) => {
            write!(out, "Node::Enum(&[")?;
            for (i, lit) in lits.iter().enumerate() {
                if i > 0 {
                    write!(out, ", ")?;
                }
                emit_lit(out, lit)?;
            }
            write!(out, "])")?;
        }
        IrNode::Prim {
            types,
            min_len,
            max_len,
            min_i,
            max_i,
        } => {
            write!(
                out,
                "Node::Prim {{ types: {types}, min_len: {min_len:?}, max_len: {max_len:?}, min_i: {min_i:?}, max_i: {max_i:?} }}"
            )?;
        }
        IrNode::Array {
            item,
            min_items,
            max_items,
            unique,
        } => {
            write!(
                out,
                "Node::Array {{ item: {item}, min_items: {min_items:?}, max_items: {max_items:?}, unique: {unique} }}"
            )?;
        }
        IrNode::Object {
            required,
            props,
            deny_additional,
            additional,
        } => {
            write!(out, "Node::Object {{ required: &[")?;
            for (i, req) in required.iter().enumerate() {
                if i > 0 {
                    write!(out, ", ")?;
                }
                write!(out, "{req:?}")?;
            }
            write!(out, "], props: &[")?;
            for (i, (k, id)) in props.iter().enumerate() {
                if i > 0 {
                    write!(out, ", ")?;
                }
                write!(out, "({k:?}, {id})")?;
            }
            write!(
                out,
                "], deny_additional: {deny_additional}, additional: {additional:?} }}"
            )?;
        }
        IrNode::All(parts) => write!(out, "Node::All(&{parts:?})")?,
    }
    Ok(())
}

fn emit_lit(out: &mut String, lit: &Lit) -> Result<(), Box<dyn std::error::Error>> {
    match lit {
        Lit::Null => write!(out, "Lit::Null")?,
        Lit::Bool(b) => write!(out, "Lit::Bool({b})")?,
        Lit::Int(i) => write!(out, "Lit::Int({i})")?,
        Lit::Str(s) => write!(out, "Lit::Str({s:?})")?,
    }
    Ok(())
}

fn parse_type_mask(value: Option<&Value>) -> Result<u8, Box<dyn std::error::Error>> {
    let mut mask = 0u8;
    let mut add = |name: &str| -> Result<(), Box<dyn std::error::Error>> {
        mask |= match name {
            "null" => TYPE_NULL,
            "boolean" => TYPE_BOOL,
            "integer" => TYPE_INT,
            "number" => TYPE_NUM,
            "string" => TYPE_STR,
            "array" => TYPE_ARR,
            "object" => TYPE_OBJ,
            other => return Err(format!("unsupported JSON schema type: {other}").into()),
        };
        Ok(())
    };
    match value {
        None => {}
        Some(Value::String(s)) => add(s)?,
        Some(Value::Array(arr)) => {
            for item in arr {
                add(item.as_str().ok_or("type array entry must be string")?)?;
            }
        }
        Some(_) => return Err("invalid type field in schema".into()),
    }
    Ok(mask)
}

fn value_to_lit(value: &Value) -> Result<Lit, Box<dyn std::error::Error>> {
    Ok(match value {
        Value::Null => Lit::Null,
        Value::Bool(b) => Lit::Bool(*b),
        Value::String(s) => Lit::Str(s.clone()),
        Value::Number(n) => {
            let i = n
                .as_i64()
                .ok_or_else(|| format!("unsupported numeric enum/const literal: {n}"))?;
            Lit::Int(i)
        }
        other => return Err(format!("unsupported enum/const literal: {other}").into()),
    })
}

fn value_to_i128(value: &Value) -> Result<i128, Box<dyn std::error::Error>> {
    value
        .as_i64()
        .map(i128::from)
        .or_else(|| value.as_u64().map(i128::from))
        .ok_or_else(|| format!("expected integer bound, found {value}").into())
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

fn domain_enum_variant(ref_name: &str) -> Result<&'static str, Box<dyn std::error::Error>> {
    Ok(match ref_name {
        "StorageRpcDescribeCommand" => "Describe",
        "RuntimeStorageRpcCommand" => "Runtime",
        "SessionsStorageRpcCommand" => "Sessions",
        "ContextStorageRpcCommand" => "Context",
        "SchedulerStorageRpcCommand" => "Scheduler",
        "ToolsStorageRpcCommand" => "Tools",
        "WorkspaceStorageRpcCommand" => "Workspace",
        "PlanStorageRpcCommand" => "Plan",
        "ObjectiveStorageRpcCommand" => "Objective",
        "DelegationStorageRpcCommand" => "Delegation",
        "TeamStorageRpcCommand" => "Team",
        "PluginStorageRpcCommand" => "Plugin",
        "ConnectorStorageRpcCommand" => "Connector",
        "ChannelStorageRpcCommand" => "Channel",
        "MediaGenerationStorageRpcCommand" => "MediaGeneration",
        other => return Err(format!("unknown top-level storage RPC domain: {other}").into()),
    })
}
