import type { JsonValue } from "@wanex/protocol"
import type { JsonValue as StorageRpcJsonValue } from "./generated/storage-rpc.js"

export function toRpcJsonValue(value: JsonValue): StorageRpcJsonValue {
  // All storage transports serialize requests with JSON.stringify without mutating them.
  return value as StorageRpcJsonValue
}

function assertRpcJsonValue(value: unknown): void {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("storage RPC JSON numbers must be finite")
    }
    return
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      assertRpcJsonValue(value[index])
    }
    return
  }
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error("storage RPC JSON objects must be plain objects")
    }
    for (const key in value) {
      if (Object.hasOwn(value, key)) {
        assertRpcJsonValue((value as Record<string, unknown>)[key])
      }
    }
    return
  }
  throw new Error(`value of type ${typeof value} is not storage RPC JSON`)
}

export function toRpcJsonValueFromUnknown(value: unknown): StorageRpcJsonValue {
  assertRpcJsonValue(value)
  return value as StorageRpcJsonValue
}

export function isRecord(value: unknown): value is Record<string, JsonValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function expectRecord(
  value: unknown,
  label: string
): Record<string, JsonValue> {
  if (!isRecord(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value
}

export function expectOneOf<const T extends string>(
  value: unknown,
  field: string,
  label: string,
  allowed: readonly T[]
): T {
  const string = expectString(value, field)
  if (!allowed.includes(string as T)) {
    throw new Error(`invalid ${label}: ${string}`)
  }
  return string as T
}

export function assertArray(
  value: unknown,
  name: string
): asserts value is JsonValue[] {
  if (!Array.isArray(value)) {
    throw new Error(`${name} must be an array`)
  }
}

export function expectBoolean(value: unknown, name: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${name} must be a boolean`)
  }
  return value
}

export function expectJsonField(
  record: Record<string, JsonValue>,
  key: string,
  name: string
): JsonValue {
  const value = record[key]
  if (value === undefined) {
    throw new Error(`${name} must be present`)
  }
  return value
}

export function expectString(value: unknown, name: string): string {
  if (typeof value !== "string") {
    throw new Error(`${name} must be a string`)
  }
  return value
}

export function setOptionalString(
  target: Record<string, string>,
  key: string,
  value: unknown,
  name: string
): void {
  if (value === null || value === undefined) {
    return
  }
  target[key] = expectString(value, name)
}

export function expectNumber(value: unknown, name: string): number {
  if (typeof value !== "number") {
    throw new Error(`${name} must be a number`)
  }
  return value
}

export function expectArray(value: unknown, name: string): JsonValue[] {
  if (!Array.isArray(value)) {
    throw new Error(`${name} must be an array`)
  }
  return value
}

export function optionalString(value: unknown, name: string): string | undefined {
  if (value === null || value === undefined) {
    return undefined
  }
  return expectString(value, name)
}

export function expectOptionalStringArray(
  value: unknown,
  name: string
): readonly string[] | undefined {
  if (value === null || value === undefined) {
    return undefined
  }
  const values = expectArray(value, name)
  return values.map((item, index) => expectString(item, `${name}.${index}`))
}

export function optionalNumber(value: unknown, name: string): number | undefined {
  if (value === null || value === undefined) {
    return undefined
  }
  return expectNumber(value, name)
}

export function withOptionalFields<T extends object>(
  record: T,
  fields: Record<string, unknown>
): T {
  const writable = record as Record<string, unknown>
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined) {
      writable[key] = value
    }
  }
  return record
}

export interface RpcRecordReader {
  readonly raw: Record<string, JsonValue>
  str(key: string): string
  num(key: string): number
  bool(key: string): boolean
  optStr(key: string): string | undefined
  optNum(key: string): number | undefined
  optBool(key: string): boolean | undefined
  json(key: string): JsonValue
  optJson(key: string): JsonValue | undefined
  arr<T>(key: string, decode: (item: JsonValue, index: number) => T): T[]
  optArr<T>(key: string, decode: (item: JsonValue, index: number) => T): T[] | undefined
  strs(key: string): string[]
  optStrs(key: string): readonly string[] | undefined
  oneOf<const T extends string>(key: string, label: string, allowed: readonly T[]): T
  optOneOf<const T extends string>(key: string, label: string, allowed: readonly T[]): T | undefined
  field<T>(key: string, decode: (value: JsonValue) => T, label?: string): T
  optField<T>(key: string, decode: (value: JsonValue) => T): T | undefined
}

export function rpcRecord(
  value: unknown,
  prefix: string,
  objectLabel = prefix
): RpcRecordReader {
  const raw = expectRecord(value, objectLabel)
  const name = (key: string): string => `${prefix}.${key}`
  return {
    raw,
    str: (key) => expectString(raw[key], name(key)),
    num: (key) => expectNumber(raw[key], name(key)),
    bool: (key) => expectBoolean(raw[key], name(key)),
    optStr: (key) => optionalString(raw[key], name(key)),
    optNum: (key) => optionalNumber(raw[key], name(key)),
    optBool: (key) =>
      raw[key] === null || raw[key] === undefined
        ? undefined
        : expectBoolean(raw[key], name(key)),
    json: (key) => expectJsonField(raw, key, name(key)),
    optJson: (key) =>
      raw[key] === null || raw[key] === undefined ? undefined : raw[key],
    arr: (key, decode) => expectArray(raw[key], name(key)).map(decode),
    optArr: (key, decode) =>
      raw[key] === null || raw[key] === undefined
        ? undefined
        : expectArray(raw[key], name(key)).map(decode),
    strs: (key) =>
      expectArray(raw[key], name(key)).map((item, index) =>
        expectString(item, `${name(key)}.${index}`)
      ),
    optStrs: (key) => expectOptionalStringArray(raw[key], name(key)),
    oneOf: (key, label, allowed) => expectOneOf(raw[key], name(key), label, allowed),
    optOneOf: (key, label, allowed) =>
      raw[key] === null || raw[key] === undefined
        ? undefined
        : expectOneOf(raw[key], name(key), label, allowed),
    field: (key, decode, label) =>
      decode(expectJsonField(raw, key, label ?? name(key))),
    optField: (key, decode) =>
      raw[key] === null || raw[key] === undefined ? undefined : decode(raw[key])
  }
}
