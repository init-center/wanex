import { readFile } from "node:fs/promises"
import { describe, expect, it } from "vite-plus/test"
import {
  parseFixtureReceipt,
  validateExternalFixtureManifest
} from "./fixture-policy.mjs"

const fixture = {
  id: "minimal-agent",
  dependencies: ["@wanex/runtime"]
}

describe("external consumer fixture policy", () => {
  it("accepts only exact frozen Wanex dependencies", () => {
    expect(validateExternalFixtureManifest(fixture, {
      name: "wanex-external-minimal-agent",
      version: "1.0.0",
      private: true,
      type: "module",
      dependencies: { "@wanex/runtime": "0.0.0" }
    })).toEqual([])
    expect(validateExternalFixtureManifest(fixture, {
      name: "wanex-external-minimal-agent",
      private: true,
      type: "module",
      dependencies: {
        "@wanex/runtime": "workspace:*",
        "@wanex/storage": "file:../storage.tgz"
      }
    })).toEqual([
      "dependencies must be exactly @wanex/runtime",
      "dependency @wanex/runtime must use an exact version",
      "dependency @wanex/storage must use an exact version"
    ])
  })

  it("requires one successful JSON receipt", () => {
    expect(parseFixtureReceipt(
      '{"id":"minimal-agent","ok":true,"assistantText":"done"}',
      "minimal-agent"
    )).toMatchObject({ ok: true, assistantText: "done" })
    expect(() => parseFixtureReceipt("not-json", "minimal-agent")).toThrow(
      "did not emit one JSON receipt"
    )
  })

  it("keeps App media admission semantic and endpoint-neutral", async () => {
    const source = await readFile(
      new URL("./fixtures/trusted-app/main.mjs", import.meta.url),
      "utf8"
    )
    expect(source).toContain('operation: "image.generate"')
    expect(source).toContain("app.commands.upsertModelEndpoint")
    expect(source).toContain("protocolId: imageEndpoint.protocol.id")
    expect(source).toContain("canExecute(modelEndpoint)")
    expect(source).not.toContain("modelEndpointId")
    const manifest = JSON.parse(await readFile(
      new URL("./fixtures/trusted-app/package.json", import.meta.url), "utf8"
    ))
    expect(validateExternalFixtureManifest({
      id: "trusted-app", dependencies: ["@wanex/app", "@wanex/runtime"]
    }, manifest)).toEqual([])
    expect(source).toContain("createMediaGenerationCapability")
  })
})
