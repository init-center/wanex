import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vite-plus/test"
import { createStorageTestStore, type StorageTestStore } from "@wanex/storage/testing"
import {
  STATE_CONFIG_KEY,
  createStorageStateStore
} from "../src/state/storage.js"

const serviceBin = join(
  import.meta.dirname,
  `../../../target/debug/wanex-system-service${process.platform === "win32" ? ".exe" : ""}`
)
const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe("Assistant Host storage-backed state store", () => {
  it("round-trips explicit language without changing existing state or requiring it in old preferences", async () => {
    const storage = await createStorage()
    const state = {
      ui: { layout: "single" as const, mode: "chat" as const, preferences: { theme: "dark" as const, density: "compact" as const } },
      trackedConversationOperations: {}, conversationAttachmentDrafts: {}
    }
    const first = createStorageStateStore({ storage })
    await first.save(state)
    await expect(createStorageStateStore({ storage }).load()).resolves.toEqual({ found: true, state })
    for (const language of ["system", "en", "zh-CN"] as const) {
      const next = { ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, language } } }
      await first.save(next)
      await expect(createStorageStateStore({ storage }).load()).resolves.toEqual({ found: true, state: next })
    }
    for (const language of [null, "zh", "en-US", "fr", 0]) {
      await storage.putConfig(STATE_CONFIG_KEY, { ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, language } } })
      await expect(first.load()).rejects.toThrow("preferences.language")
    }
  })

  it("round-trips Lunar palettes without changing native mode or density", async () => {
    const storage = await createStorage(); const store = createStorageStateStore({ storage });
    const state = { ui: { layout: "single" as const, mode: "chat" as const, preferences: { theme: "system" as const, density: "comfortable" as const } }, trackedConversationOperations: {}, conversationAttachmentDrafts: {} };
    for (const palette of ["moon", "sand", "jade", "ink"] as const) {
      const next = { ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, palette } } };
      await store.save(next); await expect(createStorageStateStore({ storage }).load()).resolves.toEqual({ found: true, state: next });
    }
    await storage.putConfig(STATE_CONFIG_KEY, { ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, palette: "unknown" } } });
    await expect(store.load()).rejects.toThrow("palette");
  });

  it("persists explicit opt-in and opt-out predictions without enabling absent preferences", async () => {
    const storage = await createStorage();
    const store = createStorageStateStore({ storage });
    const state = { ui: { layout: "single" as const, mode: "chat" as const, preferences: { theme: "system" as const, density: "comfortable" as const } }, trackedConversationOperations: {}, conversationAttachmentDrafts: {} };
    for (const composerPredictions of [undefined, true, false]) {
      const next = { ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, ...(composerPredictions === undefined ? {} : { composerPredictions }) } } };
      await store.save(next); await expect(createStorageStateStore({ storage }).load()).resolves.toEqual({ found: true, state: next });
    }
    await storage.putConfig(STATE_CONFIG_KEY, { ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, composerPredictions: "true" } } });
    await expect(store.load()).rejects.toThrow("prediction preference");
  });

  it("round-trips conversation presentation preferences and rejects invalid persisted values", async () => {
    const storage = await createStorage(), store = createStorageStateStore({ storage });
    const state = { ui: { layout: "single" as const, mode: "chat" as const, preferences: { theme: "system" as const, density: "comfortable" as const } }, trackedConversationOperations: {}, conversationAttachmentDrafts: {} };
    for (const sendKey of ["enter", "mod-enter"] as const) for (const showReasoning of [true, false]) {
      const next = { ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, sendKey, showReasoning } } };
      await store.save(next); await expect(createStorageStateStore({ storage }).load()).resolves.toEqual({ found: true, state: next });
    }
    for (const preference of [{ sendKey: "cmd" }, { showReasoning: "false" }]) {
      await storage.putConfig(STATE_CONFIG_KEY, { ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, ...preference } } });
      await expect(store.load()).rejects.toThrow();
    }
  });

  it("round-trips motion and pins without sharing state between storage clients", async () => {
    const first = createStorageStateStore({ storage: await createStorage() });
    const second = createStorageStateStore({ storage: await createStorage() });
    const state = { ui: { layout: "single" as const, mode: "chat" as const, preferences: { theme: "system" as const, density: "comfortable" as const, motion: "reduce" as const, pinnedSessions: ["same-session-id"] } }, trackedConversationOperations: {}, conversationAttachmentDrafts: {} };
    await first.save(state);
    await second.save({ ...state, ui: { ...state.ui, preferences: { ...state.ui.preferences, motion: "full", pinnedSessions: [] } } });
    await expect(first.load()).resolves.toEqual({ found: true, state });
    await expect(second.load()).resolves.toMatchObject({ state: { ui: { preferences: { motion: "full", pinnedSessions: [] } } } });
  });

  it("persists assistant state through the trusted local storage boundary", async () => {
    const storage = await createStorage()
    const first = createStorageStateStore({ storage })
    await first.save({
      ui: {
        selection: {
          kind: "session",
          sessionId: "ses_storage_assistant_app"
        },
        selectedPlanProposalId: "plan_storage_assistant_app",
        layout: "split",
        mode: "workbench",
        preferences: {
          theme: "dark",
          density: "compact"
        }
      },
      trackedConversationOperations: {
        ses_storage_assistant_app: {
          sessionId: "ses_storage_assistant_app",
          inputId: "input_storage_assistant_app",
          turnId: "turn_storage_assistant_app",
          jobId: "job_storage_assistant_app",
          submission: {
            idempotencyKeyDigest: "a".repeat(64),
            requestFingerprint: "b".repeat(64)
          }
        }
      },
      conversationAttachmentDrafts: {}
    })

    const second = createStorageStateStore({ storage })
    await expect(second.load()).resolves.toEqual({
      found: true,
      state: {
        ui: {
          selection: {
            kind: "session",
            sessionId: "ses_storage_assistant_app"
          },
          selectedPlanProposalId: "plan_storage_assistant_app",
          layout: "split",
          mode: "workbench",
          preferences: {
            theme: "dark",
            density: "compact"
          }
        },
        trackedConversationOperations: {
          ses_storage_assistant_app: {
            sessionId: "ses_storage_assistant_app",
            inputId: "input_storage_assistant_app",
            turnId: "turn_storage_assistant_app",
            jobId: "job_storage_assistant_app",
            submission: {
              idempotencyKeyDigest: "a".repeat(64),
              requestFingerprint: "b".repeat(64)
            }
          }
        },
        conversationAttachmentDrafts: {}
      }
    })
  })

  it("fails closed on malformed persisted assistant state", async () => {
    const storage = await createStorage()
    await storage.putConfig(STATE_CONFIG_KEY, {
      ui: {
        layout: "stacked",
        mode: "chat",
        preferences: {
          theme: "system",
          density: "comfortable"
        }
      },
      trackedConversationOperations: {},
      conversationAttachmentDrafts: {}
    })

    await expect(
      createStorageStateStore({ storage }).load()
    ).rejects.toThrow("application persisted ui.layout is not supported")
  })

  it("tolerates unknown future state and UI fields while still rejecting removed parallel selection fields", async () => {
    const storage = await createStorage()
    await storage.putConfig(STATE_CONFIG_KEY, {
      futureTopLevel: { version: 2 },
      ui: {
        futureUiField: "ignored",
        layout: "single",
        mode: "chat",
        preferences: {
          theme: "system",
          density: "comfortable",
          futurePref: true
        }
      },
      trackedConversationOperations: {},
      conversationAttachmentDrafts: {}
    })

    await expect(createStorageStateStore({ storage }).load()).resolves.toEqual({
      found: true,
      state: {
        ui: {
          layout: "single",
          mode: "chat",
          preferences: {
            theme: "system",
            density: "comfortable"
          }
        },
        trackedConversationOperations: {},
        conversationAttachmentDrafts: {}
      }
    })
  })

  it("rejects the removed selectedSessionId persisted field", async () => {
    const storage = await createStorage()
    await storage.putConfig(STATE_CONFIG_KEY, {
      ui: {
        selectedSessionId: "ses_legacy",
        layout: "single",
        mode: "chat",
        preferences: {
          theme: "system",
          density: "comfortable"
        }
      },
      trackedConversationOperations: {},
      conversationAttachmentDrafts: {}
    })

    await expect(
      createStorageStateStore({ storage }).load()
    ).rejects.toThrow(
      "application persisted ui contains unsupported fields: selectedSessionId"
    )
  })

  it("fails closed on an invalid persisted Plan selection", async () => {
    const storage = await createStorage()
    await storage.putConfig(STATE_CONFIG_KEY, {
      ui: {
        selectedPlanProposalId: "   ",
        layout: "single",
        mode: "chat",
        preferences: {
          theme: "system",
          density: "comfortable"
        }
      },
      trackedConversationOperations: {},
      conversationAttachmentDrafts: {}
    })

    await expect(
      createStorageStateStore({ storage }).load()
    ).rejects.toThrow(
      "application persisted ui.selectedPlanProposalId must be a non-empty string"
    )
  })
})

async function createStorage(): Promise<StorageTestStore> {
  const storeDir = await mkdtemp(join(tmpdir(), "wanex-assistant-state-"))
  tempDirs.push(storeDir)
  return createStorageTestStore({ kind: "local-system-service", mode: "oneshot", storeDir, serviceBin })
}
