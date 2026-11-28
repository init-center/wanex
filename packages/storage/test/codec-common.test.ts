import { describe, expect, it } from "vite-plus/test"
import { rpcRecord, toRpcJsonValueFromUnknown } from "../src/codec-common.js"

describe("storage codec common helpers", () => {
  it("validates unknown RPC JSON in-place without cloning arrays or plain objects", () => {
    const nested = { b: [1, true, null, "ok"], a: { x: 42 } }
    const validated = toRpcJsonValueFromUnknown(nested)
    expect(validated).toBe(nested)

    expect(() => toRpcJsonValueFromUnknown({ bad: Number.NaN })).toThrow(
      "storage RPC JSON numbers must be finite"
    )
    expect(() => toRpcJsonValueFromUnknown({ bad: Number.POSITIVE_INFINITY })).toThrow(
      "storage RPC JSON numbers must be finite"
    )
    expect(() => toRpcJsonValueFromUnknown({ bad: new Date() })).toThrow(
      "storage RPC JSON objects must be plain objects"
    )
    expect(() => toRpcJsonValueFromUnknown({ bad: undefined })).toThrow(
      "value of type undefined is not storage RPC JSON"
    )
  })

  it("decodes typed fields and preserves field-scoped error messages via rpcRecord", () => {
    const reader = rpcRecord(
      {
        id: "rec_1",
        count: 3,
        active: true,
        state: "open",
        tags: ["a", "b"],
        optional_text: null,
        optional_num: 9
      },
      "sample",
      "sample record"
    )
    expect(reader.str("id")).toBe("rec_1")
    expect(reader.num("count")).toBe(3)
    expect(reader.bool("active")).toBe(true)
    expect(reader.oneOf("state", "sample state", ["open", "closed"] as const)).toBe("open")
    expect(reader.strs("tags")).toEqual(["a", "b"])
    expect(reader.optStr("optional_text")).toBeUndefined()
    expect(reader.optNum("optional_num")).toBe(9)

    expect(() => rpcRecord("not-an-object", "sample", "sample record")).toThrow(
      "sample record must be an object"
    )
    expect(() => reader.str("count")).toThrow("sample.count must be a string")
    expect(() => reader.oneOf("state", "sample state", ["closed"] as const)).toThrow(
      "invalid sample state: open"
    )
  })
})
