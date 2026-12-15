import * as Effect from "effect/Effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { makeAppLayer } from "@/config"
import { addMemorySingle } from "@/routes/memories/handler-effect"
import { DocumentUpsertError } from "@/services/errors"
import { VectorDBService } from "@/services/vectordb"
import { memoryClient } from "../../memory/client"
import type { SlackOrg } from "../slack/workspace"
import { writeMemory } from "."
import { writeCompanyContext } from "./company-context"

const org: SlackOrg = { id: "org_1", name: "Acme", slug: "acme", metadata: null }
const realFetch = globalThis.fetch
const launchDoc = {
	title: "Launch date",
	content: "Launch moved to March 3",
	sources: [],
}

function freshEnv() {
	return { SUPERMEMORY_API_KEY: "sm-test" } as Env
}

function mockSupermemory(respond: () => Response) {
	const requests: Array<{ url: string; body: Record<string, unknown> }> = []
	globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = input instanceof Request ? input.url : String(input)
		const raw = init?.body ?? (input instanceof Request ? await input.text() : "{}")
		requests.push({ url, body: JSON.parse(String(raw)) })
		return respond()
	}) as unknown as typeof fetch
	return requests
}

describe("memory writes through the Effect layer", () => {
	afterEach(() => {
		globalThis.fetch = realFetch
		vi.restoreAllMocks()
	})

	it("provides the env's memory client as VectorDBService", async () => {
		const env = freshEnv()
		const client = await Effect.runPromise(
			Effect.gen(function* () {
				return yield* VectorDBService
			}).pipe(Effect.provide(makeAppLayer({ env, orgId: org.id }))),
		)
		expect(client).toBe(memoryClient(env))
	})

	it("writes a document and reports it written", async () => {
		const requests = mockSupermemory(
			() => new Response(JSON.stringify({ id: "doc_1", status: "queued" }), { status: 200 }),
		)
		const result = await writeMemory(freshEnv(), undefined, org, "U1", launchDoc)
		expect(result).toEqual({ written: true })
		expect(requests).toHaveLength(1)
		expect(requests[0]?.url).toContain("/v3/documents")
		expect(String(requests[0]?.body.content)).toContain("Launch moved to March 3")
	})

	it("reports a failed write and keeps the turn going", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => {})
		mockSupermemory(() => new Response(JSON.stringify({ error: "bad key" }), { status: 401 }))
		const result = await writeMemory(freshEnv(), undefined, org, "U1", launchDoc)
		expect(result).toEqual({ written: false })
		const output = logged.mock.calls.flat().join("\n")
		expect(output).toContain('[error] slack-memory - 401 {"error":"bad key"}')
	})

	it("rejects runPromise with the tagged DocumentUpsertError itself", async () => {
		mockSupermemory(() => new Response(JSON.stringify({ error: "bad key" }), { status: 401 }))
		const error = await Effect.runPromise(
			addMemorySingle({ org, requestParams: { content: "About Acme" } }).pipe(
				Effect.provide(makeAppLayer({ env: freshEnv() })),
			),
		).then(
			() => undefined,
			(e: unknown) => e,
		)
		expect(error).toBeInstanceOf(DocumentUpsertError)
		expect((error as DocumentUpsertError).orgId).toBe(org.id)
	})

	it("logs a failed company-context write with the provider's message", async () => {
		const logged = vi.spyOn(console, "error").mockImplementation(() => {})
		mockSupermemory(() => new Response(JSON.stringify({ error: "bad key" }), { status: 401 }))
		const result = await writeCompanyContext(freshEnv(), undefined, org, "U1", {
			about: "Acme makes rockets",
		})
		expect(result).toEqual({ written: false })
		expect(logged.mock.calls.flat().join("\n")).toContain(
			'[error] company-context - 401 {"error":"bad key"}',
		)
	})

	it("fails empty content with InvalidDocumentParametersError before any request", async () => {
		const requests = mockSupermemory(() => new Response("{}", { status: 200 }))
		const error = await Effect.runPromise(
			addMemorySingle({ org, requestParams: { content: "  " } }).pipe(
				Effect.provide(makeAppLayer({ env: freshEnv() })),
				Effect.flip,
			),
		)
		expect(error._tag).toBe("InvalidDocumentParametersError")
		expect(requests).toHaveLength(0)
	})
})
