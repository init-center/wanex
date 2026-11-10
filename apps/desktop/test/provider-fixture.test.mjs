import { afterEach, describe, expect, it } from "vite-plus/test"
import {
  listenDesktopProofProvider,
  desktopProofProviderResponse
} from "../scripts/provider-fixture.mjs"
import {
  WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID,
  WANEX_DESKTOP_PROOF_IMAGE_GENERATION_PROMPT,
  WANEX_DESKTOP_PROOF_IMAGE_GENERATION_RESPONSE,
  WANEX_DESKTOP_PROOF_IMAGE_GENERATION_TEXT,
  WANEX_DESKTOP_PROOF_MULTIMODAL_TEXT,
  WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_MODEL_ID,
  WANEX_DESKTOP_PROOF_REMOTE_MULTIMODAL_RESPONSE,
  WANEX_DESKTOP_PROOF_GUIDED_CHILD_RESPONSE,
  WANEX_DESKTOP_PROOF_GUIDED_FOLLOW_UP_TEXT,
  WANEX_DESKTOP_PROOF_GUIDED_PARENT_FINAL_DELTA,
  WANEX_DESKTOP_PROOF_GUIDED_PARENT_PARTIAL_RESPONSE,
  WANEX_DESKTOP_PROOF_GUIDED_PARENT_RESPONSE,
  WANEX_DESKTOP_PROOF_GUIDED_PARENT_TEXT,
  WANEX_DESKTOP_PROOF_GOAL_OBJECTIVE,
  WANEX_DESKTOP_PROOF_PLAN_REQUEST,
  WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
  WANEX_DESKTOP_PROOF_SCHEDULE_FINAL_DELTA,
  WANEX_DESKTOP_PROOF_SCHEDULE_PARTIAL_RESPONSE,
  WANEX_DESKTOP_PROOF_SCHEDULE_PROMPT,
  WANEX_DESKTOP_PROOF_SCHEDULE_RESTORED_RESPONSE,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_ANSWER,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_FINAL_DELTA,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_PARTIAL_RESPONSE,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_TEXT,
  WANEX_DESKTOP_PROOF_SIDE_QUERY_QUESTION,
} from "../src/acceptance/embedded/proof-contract.ts"

const fixtures = []

afterEach(async () => {
  await Promise.all(fixtures.splice(0).map((fixture) => fixture.close()))
})

describe("Desktop proof Provider fixture", () => {
  it("holds exactly one Schedule response and restores without retaining the prompt", async () => {
    const credential = "proof-schedule-fixture-secret"
    const fixture = await listenDesktopProofProvider({ credential })
    fixtures.push(fixture)
    const headers = {
      authorization: `Bearer ${credential}`,
      "content-type": "application/json"
    }
    const request = () => fetch(`${fixture.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        messages: [{ role: "user", content: WANEX_DESKTOP_PROOF_SCHEDULE_PROMPT }],
        stream: true
      })
    })

    const firstPromise = request()
    await waitFor(() => fixture.requests.length === 1)
    await new Promise((resolve) => setTimeout(resolve, 1_050))
    expect(fixture.releaseSchedule()).toBe(true)
    expect(fixture.releaseSchedule()).toBe(false)
    const first = await firstPromise
    const firstStream = await first.text()
    expect(firstStream).toContain(WANEX_DESKTOP_PROOF_SCHEDULE_PARTIAL_RESPONSE)
    expect(firstStream).toContain(WANEX_DESKTOP_PROOF_SCHEDULE_FINAL_DELTA)

    const second = await request()
    expect(await second.text()).toContain(
      WANEX_DESKTOP_PROOF_SCHEDULE_RESTORED_RESPONSE
    )
    expect(fixture.requests).toEqual([
      {
        path: "/v1/relaunch/chat/completions",
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        authorized: true,
        imageInputCount: 0,
        imageMediaTypes: [],
        imageBytes: 0,
        schedulePhase: "held",
        scheduleAttempt: 1,
        scheduleReleaseReceived: true,
        scheduleSettled: true,
        scheduleClientClosed: false
      },
      {
        path: "/v1/relaunch/chat/completions",
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        authorized: true,
        imageInputCount: 0,
        imageMediaTypes: [],
        imageBytes: 0,
        schedulePhase: "restored",
        scheduleAttempt: 2
      }
    ])
    const retained = JSON.stringify(fixture.requests)
    expect(retained).not.toContain(credential)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_SCHEDULE_PROMPT)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_SCHEDULE_PARTIAL_RESPONSE)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_SCHEDULE_RESTORED_RESPONSE)
  })

  it("records only bounded non-secret request evidence", async () => {
    const credential = "proof-fixture-secret"
    const fixture = await listenDesktopProofProvider({ credential })
    fixtures.push(fixture)

    const response = await fetch(`${fixture.baseUrl}/selected/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${credential}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: "proof-model",
        messages: [{
          role: "user",
          content: [{
            type: "image_url",
            image_url: { url: "data:image/png;base64,AQID" }
          }]
        }],
        stream: true
      })
    })

    expect(response.status).toBe(200)
    expect(await response.text()).toContain(
      desktopProofProviderResponse("proof-model")
    )
    expect(fixture.requests).toEqual([{
      path: "/v1/selected/chat/completions",
      model: "proof-model",
      authorized: true,
      imageInputCount: 1,
      imageMediaTypes: ["image/png"],
      imageBytes: 3
    }])
    expect(fixture.responses).toEqual([{
      kind: "chat_completion",
      modelClass: "other",
      state: "finished"
    }])
    expect(JSON.stringify(fixture.requests)).not.toContain(credential)
    expect(JSON.stringify(fixture.responses)).not.toContain("proof-model")
  })

  it("routes the shared multimodal prompt by model identity", async () => {
    const credential = "proof-multimodal-routing-secret"
    const fixture = await listenDesktopProofProvider({ credential })
    fixtures.push(fixture)
    const request = async (model) => await fetch(
      `${fixture.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${credential}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: WANEX_DESKTOP_PROOF_MULTIMODAL_TEXT }],
          stream: true
        })
      }
    )

    const local = await request(WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID)
    const remote = await request(WANEX_DESKTOP_PROOF_REMOTE_ASSISTANT_MODEL_ID)
    const localBody = await local.text()
    const remoteBody = await remote.text()

    expect(local.status).toBe(200)
    expect(localBody).toContain(
      desktopProofProviderResponse(WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID)
    )
    expect(localBody).not.toContain(WANEX_DESKTOP_PROOF_REMOTE_MULTIMODAL_RESPONSE)
    expect(remote.status).toBe(200)
    expect(remoteBody).toContain(WANEX_DESKTOP_PROOF_REMOTE_MULTIMODAL_RESPONSE)
  })

  it("distinguishes a finished response from a client-aborted held response", async () => {
    const credential = "proof-response-state-secret"
    const heldModel = "proof-held-response-model"
    const fixture = await listenDesktopProofProvider({
      credential,
      holdResponseForModel: heldModel
    })
    fixtures.push(fixture)
    const controller = new AbortController()
    const response = await fetch(`${fixture.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${credential}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({
        model: heldModel,
        messages: [{
          role: "user",
          content: "private held response prompt"
        }],
        stream: true
      }),
      signal: controller.signal
    })

    expect(response.status).toBe(200)
    expect(fixture.responses).toEqual([{
      kind: "chat_completion",
      modelClass: "other",
      state: "accepted"
    }])
    controller.abort()
    await expect(response.text()).rejects.toThrow()
    await waitFor(() => fixture.responses[0]?.state === "closed_early")
    expect(fixture.responses).toEqual([{
      kind: "chat_completion",
      modelClass: "other",
      state: "closed_early"
    }])
    const retained = JSON.stringify(fixture.responses)
    expect(retained).not.toContain(credential)
    expect(retained).not.toContain(heldModel)
    expect(retained).not.toContain("private held response prompt")
  })

  it("drives image generation without retaining prompts or generated bytes", async () => {
    const credential = "proof-image-fixture-secret"
    const fixture = await listenDesktopProofProvider({ credential })
    fixtures.push(fixture)
    const headers = {
      authorization: `Bearer ${credential}`,
      "content-type": "application/json"
    }
    const first = await fetch(`${fixture.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        messages: [{
          role: "user",
          content: WANEX_DESKTOP_PROOF_IMAGE_GENERATION_TEXT
        }],
        tools: [{
          type: "function",
          function: { name: "image_generate" }
        }]
      })
    })
    expect(await first.text()).toContain("image_generate")

    const image = await fetch(`${fixture.baseUrl}/relaunch/images/generations`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID,
        prompt: WANEX_DESKTOP_PROOF_IMAGE_GENERATION_PROMPT
      })
    })
    const imageBody = await image.json()
    expect(Buffer.from(imageBody.data[0].b64_json, "base64").byteLength).toBe(68)

    const final = await fetch(`${fixture.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        messages: [
          { role: "user", content: WANEX_DESKTOP_PROOF_IMAGE_GENERATION_TEXT },
          {
            role: "tool",
            tool_call_id: "call_desktop_proof_image_generate",
            content: "generated resource"
          }
        ],
        tools: [{
          type: "function",
          function: { name: "image_generate" }
        }]
      })
    })
    expect(await final.text()).toContain(
      WANEX_DESKTOP_PROOF_IMAGE_GENERATION_RESPONSE
    )

    expect(fixture.requests).toEqual([
      {
        path: "/v1/relaunch/chat/completions",
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        authorized: true,
        imageInputCount: 0,
        imageMediaTypes: [],
        imageBytes: 0,
        imageGenerationPhase: "tool_call"
      },
      {
        path: "/v1/relaunch/images/generations",
        model: WANEX_DESKTOP_PROOF_IMAGE_GENERATION_MODEL_ID,
        authorized: true,
        imageGenerationPhase: "media",
        generatedImageCount: 1,
        generatedImageMediaTypes: ["image/png"],
        generatedImageBytes: 68
      },
      {
        path: "/v1/relaunch/chat/completions",
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        authorized: true,
        imageInputCount: 0,
        imageMediaTypes: [],
        imageBytes: 0,
        imageGenerationPhase: "final"
      }
    ])
    const retained = JSON.stringify(fixture.requests)
    expect(retained).not.toContain(credential)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_IMAGE_GENERATION_TEXT)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_IMAGE_GENERATION_PROMPT)
    expect(retained).not.toContain("b64_json")
  })

  it("releases one guided parent only after explicit admission evidence", async () => {
    const credential = "proof-guided-fixture-secret"
    const fixture = await listenDesktopProofProvider({ credential })
    fixtures.push(fixture)
    const headers = {
      authorization: `Bearer ${credential}`,
      "content-type": "application/json"
    }
    const parent = await fetch(`${fixture.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        messages: [{
          role: "user",
          content: WANEX_DESKTOP_PROOF_GUIDED_PARENT_TEXT
        }],
        stream: true
      })
    })

    expect(parent.status).toBe(200)
    expect(fixture.requests).toEqual([{
      path: "/v1/relaunch/chat/completions",
      model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
      authorized: true,
      imageInputCount: 0,
      imageMediaTypes: [],
      imageBytes: 0,
      guidedFollowUpPhase: "parent",
      guidedFollowUpReleaseReceived: false,
      guidedFollowUpSettled: false,
      guidedFollowUpClientClosed: false
    }])
    expect(fixture.releaseGuidedFollowUpParent()).toBe(true)
    expect(fixture.releaseGuidedFollowUpParent()).toBe(false)
    const parentStream = await parent.text()
    expect(parentStream).toContain(
      WANEX_DESKTOP_PROOF_GUIDED_PARENT_PARTIAL_RESPONSE
    )
    expect(parentStream).toContain(WANEX_DESKTOP_PROOF_GUIDED_PARENT_FINAL_DELTA)

    const child = await fetch(`${fixture.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        messages: [
          { role: "user", content: WANEX_DESKTOP_PROOF_GUIDED_PARENT_TEXT },
          { role: "assistant", content: WANEX_DESKTOP_PROOF_GUIDED_PARENT_RESPONSE },
          { role: "user", content: WANEX_DESKTOP_PROOF_GUIDED_FOLLOW_UP_TEXT }
        ],
        stream: true
      })
    })
    expect(await child.text()).toContain(WANEX_DESKTOP_PROOF_GUIDED_CHILD_RESPONSE)
    expect(fixture.requests).toEqual([
      {
        path: "/v1/relaunch/chat/completions",
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        authorized: true,
        imageInputCount: 0,
        imageMediaTypes: [],
        imageBytes: 0,
        guidedFollowUpPhase: "parent",
        guidedFollowUpReleaseReceived: true,
        guidedFollowUpSettled: true,
        guidedFollowUpClientClosed: false
      },
      {
        path: "/v1/relaunch/chat/completions",
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        authorized: true,
        imageInputCount: 0,
        imageMediaTypes: [],
        imageBytes: 0,
        guidedFollowUpPhase: "child",
        guidedFollowUpParentSettledBeforeRequest: true
      }
    ])
    const retained = JSON.stringify(fixture.requests)
    expect(retained).not.toContain(credential)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_GUIDED_PARENT_TEXT)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_GUIDED_FOLLOW_UP_TEXT)
    expect(retained).not.toContain(
      WANEX_DESKTOP_PROOF_GUIDED_PARENT_PARTIAL_RESPONSE
    )
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_GUIDED_CHILD_RESPONSE)
  })

  it("answers one tool-free Side Query beside an active parent", async () => {
    const credential = "proof-side-query-fixture-secret"
    const fixture = await listenDesktopProofProvider({ credential })
    fixtures.push(fixture)
    const headers = {
      authorization: `Bearer ${credential}`,
      "content-type": "application/json"
    }
    const parent = await fetch(`${fixture.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        messages: [{
          role: "user",
          content: WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_TEXT
        }],
        stream: true
      })
    })
    const query = await fetch(`${fixture.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        messages: [
          { role: "user", content: WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_TEXT },
          { role: "user", content: WANEX_DESKTOP_PROOF_SIDE_QUERY_QUESTION }
        ],
        stream: true
      })
    })

    expect(await query.text()).toContain(WANEX_DESKTOP_PROOF_SIDE_QUERY_ANSWER)
    expect(fixture.requests[1]).toMatchObject({
      sideQueryPhase: "query",
      sideQueryParentActiveAtRequest: true,
      sideQueryParentContextPresent: true,
      toolDefinitionCount: 0
    })
    expect(fixture.releaseSideQueryParent()).toBe(true)
    expect(fixture.releaseSideQueryParent()).toBe(false)
    const parentStream = await parent.text()
    expect(parentStream).toContain(
      WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_PARTIAL_RESPONSE
    )
    expect(parentStream).toContain(
      WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_FINAL_DELTA
    )
    expect(fixture.requests).toEqual([
      {
        path: "/v1/relaunch/chat/completions",
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        authorized: true,
        imageInputCount: 0,
        imageMediaTypes: [],
        imageBytes: 0,
        sideQueryPhase: "parent",
        sideQueryReleaseReceived: true,
        sideQueryParentSettled: true,
        sideQueryParentClientClosed: false
      },
      {
        path: "/v1/relaunch/chat/completions",
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        authorized: true,
        imageInputCount: 0,
        imageMediaTypes: [],
        imageBytes: 0,
        sideQueryPhase: "query",
        sideQueryParentActiveAtRequest: true,
        sideQueryParentContextPresent: true,
        toolDefinitionCount: 0
      }
    ])
    const retained = JSON.stringify(fixture.requests)
    expect(retained).not.toContain(credential)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_SIDE_QUERY_PARENT_TEXT)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_SIDE_QUERY_QUESTION)
    expect(retained).not.toContain(WANEX_DESKTOP_PROOF_SIDE_QUERY_ANSWER)
  })
})

async function waitFor(read, timeoutMs = 3_000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (read()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error("Provider fixture test timed out")
}

it.each([1, 2])("routes goal verifier attempt %i independently of earlier plan content", async (number) => {
  const provider = await listenDesktopProofProvider({ credential: "fixture-only" });
  try {
    const response = await fetch(`${provider.baseUrl}/relaunch/chat/completions`, {
      method: "POST",
      headers: { authorization: "Bearer fixture-only", "content-type": "application/json" },
      body: JSON.stringify({
        model: WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID,
        messages: [{ role: "user", content: [
          "WANEX_GOAL_VERIFIER_V1",
          JSON.stringify({
            objective: { text: WANEX_DESKTOP_PROOF_GOAL_OBJECTIVE },
            attempt: { number },
            transcript: JSON.stringify([{ role: "user", content: WANEX_DESKTOP_PROOF_PLAN_REQUEST }]),
          }),
        ].join("\n") }],
        stream: true,
      }),
    });
    expect(response.status).toBe(200);
    const events = (await response.text()).split("\n")
      .filter(line => line.startsWith("data: ") && line !== "data: [DONE]")
      .map(line => JSON.parse(line.slice(6)));
    const output = events.flatMap(event => event.choices).map(choice => choice.delta.content ?? "").join("");
    expect(JSON.parse(output)).toMatchObject(number === 1
      ? { disposition: "continue", result: "failed" }
      : { disposition: "succeeded", result: "passed" });
    expect(provider.requests).toEqual([expect.objectContaining({
      goalPhase: "verifier", goalAttempt: number, authorized: true, imageInputCount: 0,
    })]);
    expect(provider.requests[0]).not.toHaveProperty("planPhase");
    expect(provider.requests[0]).not.toHaveProperty("planQuestionPhase");
  } finally {
    await provider.close();
  }
});
