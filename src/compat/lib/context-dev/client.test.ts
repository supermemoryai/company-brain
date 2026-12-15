import { afterEach, describe, expect, it, vi } from "vitest"
import { contextSearch } from "./client"

const env = { CONTEXT_DEV_API_KEY: "test-key" } as Env
const realFetch = globalThis.fetch

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json", ...headers },
	})
}

function mockFetch(...responses: Array<() => Response>) {
	const calls: number[] = []
	globalThis.fetch = vi.fn(async () => {
		calls.push(Date.now())
		const next = responses[Math.min(calls.length, responses.length) - 1]
		if (!next) throw new Error("no response queued")
		return next()
	}) as unknown as typeof fetch
	return calls
}

const ok = () =>
	json(200, { results: [{ url: "https://example.com", title: "Example" }] }, {
		"x-ratelimit-limit": "60",
		"x-ratelimit-remaining": "59",
	})
const limited = (headers: Record<string, string> = {}) => () =>
	json(429, { message: "slow down" }, headers)

const search = () => contextSearch(env, { query: "effect", timeoutMS: 10_000 })

describe("contextSearch rate-limit retry", () => {
	afterEach(() => {
		globalThis.fetch = realFetch
		vi.restoreAllMocks()
	})

	it("returns the data on the first success", async () => {
		const calls = mockFetch(ok)
		const result = await search()
		expect(result.results?.[0]?.url).toBe("https://example.com")
		expect(calls).toHaveLength(1)
	})

	it("retries a header-less 429 once after the jittered backoff", async () => {
		const calls = mockFetch(limited(), ok)
		const result = await search()
		expect(result.results).toHaveLength(1)
		expect(calls).toHaveLength(2)
		const waited = (calls[1] ?? 0) - (calls[0] ?? 0)
		expect(waited).toBeGreaterThanOrEqual(750)
		expect(waited).toBeLessThan(1_500)
	}, 10_000)

	it("waits for Retry-After when it is longer than the backoff", async () => {
		const calls = mockFetch(limited({ "retry-after": "2" }), ok)
		await search()
		expect(calls).toHaveLength(2)
		expect((calls[1] ?? 0) - (calls[0] ?? 0)).toBeGreaterThanOrEqual(1_950)
	}, 10_000)

	it("gives up after one retry and rejects with the provider's 429 error", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
		const calls = mockFetch(limited(), limited(), ok)
		const error = await search().then(
			() => undefined,
			(e: unknown) => e,
		)
		expect(calls).toHaveLength(2)
		expect((error as { status?: number }).status).toBe(429)
		expect((error as Error).constructor.name).not.toMatch(/FiberFailure/)
		expect(warn.mock.calls.flat().join(" ")).toContain(
			"search_web still rate limited after retries",
		)
	}, 10_000)

	it("does not retry other errors", async () => {
		const calls = mockFetch(() => json(500, { message: "boom" }), ok)
		const error = await search().then(
			() => undefined,
			(e: unknown) => e,
		)
		expect(calls).toHaveLength(1)
		expect((error as { status?: number }).status).toBe(500)
	})
})
