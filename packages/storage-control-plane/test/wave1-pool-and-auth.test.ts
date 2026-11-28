import { describe, expect, it } from "vite-plus/test"
import {
  createRemoteStorageControlPlane,
  createStorageWireTransportPool,
  parseBearerToken
} from "../src/index.js"

describe("Wave 1 storage control plane regressions", () => {
  it("parses Bearer scheme case-insensitively and rejects whitespace-only tokens", () => {
    expect(parseBearerToken({ authorization: "bearer secret-token" })).toBe("secret-token")
    expect(parseBearerToken({ authorization: "BEARER   secret-token  " })).toBe("secret-token")
    expect(parseBearerToken({ authorization: "Bearer   " })).toBeUndefined()
    expect(parseBearerToken({ authorization: "Basic abc" })).toBeUndefined()
  })

  it("evicts LRU transports beyond maxTransports and closes transports racing with pool.close()", async () => {
    const closed: string[] = []
    const pool = createStorageWireTransportPool({
      maxTransports: 2,
      createTransport: async (subject) => ({
        exchange: async () => ({ storage_rpc_version: 1, request_id: "r", ok: true, value: null }),
        close: async () => {
          closed.push(subject.subjectId)
        }
      })
    })
    await pool.resolveStorageWireTransport({ subjectId: "a" })
    await pool.resolveStorageWireTransport({ subjectId: "b" })
    await pool.resolveStorageWireTransport({ subjectId: "c" })
    await Promise.resolve()
    expect(closed).toEqual(["a"])
    await pool.close()
    await expect(pool.resolveStorageWireTransport({ subjectId: "d" })).rejects.toThrow("closed")
  })

  it("returns structured 503/502 responses on downstream transport failures", async () => {
    const unavailable = createRemoteStorageControlPlane({
      authenticateBearerToken: async () => ({ subjectId: "s1" }),
      resolveStorageWireTransport: async () => {
        throw new Error("pool unavailable")
      }
    })
    const res503 = await unavailable.handle({
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { request: { storage_rpc_version: 1, request_id: "req_1", request: { command: "doctor" } } }
    })
    expect(res503).toMatchObject({ status: 503, body: { ok: false, error: { code: "storage_unavailable" } } })

    const failedExchange = createRemoteStorageControlPlane({
      authenticateBearerToken: async () => ({ subjectId: "s1" }),
      resolveStorageWireTransport: async () => ({
        exchange: async () => {
          throw new Error("child crashed")
        }
      })
    })
    const res502 = await failedExchange.handle({
      method: "POST",
      headers: { authorization: "Bearer tok" },
      body: { request: { storage_rpc_version: 1, request_id: "req_2", request: { command: "doctor" } } }
    })
    expect(res502).toMatchObject({ status: 502, body: { ok: false, error: { code: "storage_transport_failed" } } })
  })
})
