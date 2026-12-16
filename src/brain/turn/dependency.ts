import { AsyncLocalStorage } from "node:async_hooks"
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Schedule from "effect/Schedule"

export type DependencyPolicy = {
	name: string
	timeoutMs?: number
	retries: number
	retryStatuses: boolean
	followsTurn: boolean
}

export const SLACK_POLICY: DependencyPolicy = {
	name: "slack",
	timeoutMs: 10_000,
	retries: 0,
	retryStatuses: false,
	followsTurn: false,
}

export const SUPERMEMORY_READ_POLICY: DependencyPolicy = {
	name: "supermemory.read",
	timeoutMs: 10_000,
	retries: 1,
	retryStatuses: true,
	followsTurn: true,
}

export const SUPERMEMORY_WRITE_POLICY: DependencyPolicy = {
	name: "supermemory.write",
	timeoutMs: 15_000,
	retries: 1,
	retryStatuses: true,
	followsTurn: false,
}

export const MODEL_STREAM_POLICY: DependencyPolicy = {
	name: "model",
	timeoutMs: 60_000,
	retries: 1,
	retryStatuses: false,
	followsTurn: true,
}

export const MODEL_POLICY: DependencyPolicy = {
	name: "model",
	retries: 0,
	retryStatuses: false,
	followsTurn: true,
}

export const WEB_POLICY: DependencyPolicy = {
	name: "context.dev",
	timeoutMs: 15_000,
	retries: 0,
	retryStatuses: false,
	followsTurn: true,
}

type DependencyStats = { calls: number; ms: number; failures: number }

export type TurnScope = {
	traceId: string
	signal: AbortSignal
	stats: Map<string, DependencyStats>
}

const turnScope = new AsyncLocalStorage<TurnScope>()

// Runs `run` with the turn's trace id and abort signal visible to every dependency call it makes.
export function runInTurn<T>(
	scope: { traceId: string; signal: AbortSignal },
	run: () => Promise<T>,
): Promise<T> {
	const full: TurnScope = { ...scope, stats: new Map() }
	return turnScope.run(full, () =>
		run().finally(() => {
			if (!full.stats.size) return
			const summary = [...full.stats]
				.map(([name, s]) => `${name}=${s.calls}/${s.ms}ms${s.failures ? `/${s.failures}err` : ""}`)
				.join(" ")
			console.log(`[company-brain][${full.traceId}] dependency summary ${summary}`)
		}),
	)
}

// Stops the caller waiting on `run` after `ms`; the work itself carries on in the background.
export function waitAtMost<T>(
	step: { traceId: string; name: string; ms: number },
	run: () => Promise<T>,
): Promise<T | undefined> {
	return Effect.runPromise(
		Effect.tryPromise({ try: run, catch: (error) => error }).pipe(
			Effect.timeoutOrElse({
				duration: step.ms,
				orElse: () =>
					Effect.sync(() => {
						console.warn(
							`[company-brain][${step.traceId}] ${step.name} still running after ${step.ms}ms; continuing without it`,
						)
						return undefined
					}),
			}),
			Effect.withSpan(`turn.${step.name}`),
		),
	)
}

class RetryableStatus {
	readonly _tag = "RetryableStatus"
	constructor(readonly response: Response) {}
}

function isRetryableStatus(status: number): boolean {
	return status === 408 || status === 429 || status >= 500
}

function replayable(init: RequestInit | undefined, input: RequestInfo | URL): boolean {
	if (input instanceof Request) return false
	const body = init?.body
	return body === undefined || body === null || typeof body === "string"
}

function operationName(input: RequestInfo | URL): string {
	const raw = input instanceof Request ? input.url : String(input)
	try {
		const path = new URL(raw).pathname
		return path.split("/").filter(Boolean).slice(-2).join("/")
	} catch {
		return "request"
	}
}

function record(scope: TurnScope | undefined, name: string, ms: number, failed: boolean): void {
	if (!scope) return
	const stats = scope.stats.get(name) ?? { calls: 0, ms: 0, failures: 0 }
	stats.calls += 1
	stats.ms += ms
	if (failed) stats.failures += 1
	scope.stats.set(name, stats)
}

// Time-to-response limit, retry and turn interruption for one outbound dependency; response bodies stream untouched.
export function dependencyFetch(
	choose: DependencyPolicy | ((input: RequestInfo | URL, init?: RequestInit) => DependencyPolicy),
): typeof fetch {
	return (input, init) => {
		const policy = typeof choose === "function" ? choose(input, init) : choose
		const scope = turnScope.getStore()
		const op = operationName(input)
		const tag = scope ? `[${scope.traceId}]` : ""
		const startedAt = Date.now()
		let attempt = 0
		let discarded: Response | undefined

		const once = Effect.tryPromise({
			try: (signal) => {
				attempt += 1
				void discarded?.body?.cancel().catch(() => {})
				return fetch(input, {
					...init,
					signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
				})
			},
			catch: (error) => error,
		}).pipe(
			(attemptEffect) =>
				policy.timeoutMs === undefined
					? attemptEffect
					: Effect.timeout(attemptEffect, policy.timeoutMs),
			Effect.flatMap((response) => {
				if (!policy.retryStatuses || !isRetryableStatus(response.status)) {
					return Effect.succeed(response)
				}
				discarded = response
				return Effect.fail(new RetryableStatus(response))
			}),
		)

		const program = once.pipe(
			Effect.retry({
				times: replayable(init, input) ? policy.retries : 0,
				schedule: Schedule.exponential("250 millis").pipe(Schedule.jittered),
				while: (error) =>
					error instanceof RetryableStatus || Cause.isTimeoutError(error),
			}),
			Effect.catch((error) =>
				error instanceof RetryableStatus
					? Effect.succeed(error.response)
					: Effect.fail(error),
			),
			Effect.tap((response) =>
				Effect.sync(() => record(scope, policy.name, Date.now() - startedAt, response.status >= 400)),
			),
			Effect.tapError((error) =>
				Effect.sync(() => {
					record(scope, policy.name, Date.now() - startedAt, true)
					const reason = Cause.isTimeoutError(error)
						? `timeout after ${policy.timeoutMs}ms`
						: error instanceof Error
							? error.message
							: String(error)
					console.warn(
						`[company-brain]${tag} dependency ${policy.name} ${op} failed attempts=${attempt} ms=${Date.now() - startedAt} reason="${reason}"`,
					)
				}),
			),
			Effect.onInterrupt(() =>
				Effect.sync(() => {
					record(scope, policy.name, Date.now() - startedAt, true)
					console.log(
						`[company-brain]${tag} dependency ${policy.name} ${op} interrupted with the turn ms=${Date.now() - startedAt}`,
					)
				}),
			),
			Effect.withSpan(`dependency.${policy.name}`, { attributes: { op } }),
		)

		const signal = policy.followsTurn ? scope?.signal : undefined
		return Effect.runPromise(program, signal ? { signal } : undefined).catch((error: unknown) => {
			if (signal?.aborted) throw signal.reason
			if (Cause.isTimeoutError(error)) {
				throw new DependencyTimeoutError(policy.name, op, policy.timeoutMs ?? 0)
			}
			throw error
		})
	}
}

export class DependencyTimeoutError extends Error {
	readonly _tag = "DependencyTimeoutError"

	constructor(dependency: string, op: string, timeoutMs: number) {
		super(`${dependency} ${op} timed out after ${timeoutMs}ms`)
		this.name = "TimeoutError"
	}
}

export const slackFetch = dependencyFetch(SLACK_POLICY)

export const supermemoryFetch = dependencyFetch((input, init) => {
	const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase()
	const url = input instanceof Request ? input.url : String(input)
	const write =
		method !== "GET" && /^\/v3\/documents(\/(?!list$)[^/]+)?$/.test(new URL(url).pathname)
	return write ? SUPERMEMORY_WRITE_POLICY : SUPERMEMORY_READ_POLICY
})

export const modelFetch = dependencyFetch((input, init) => {
	const url = input instanceof Request ? input.url : String(input)
	const streaming =
		url.includes("alt=sse") ||
		(typeof init?.body === "string" && /"stream":\s*true/.test(init.body))
	return streaming ? MODEL_STREAM_POLICY : MODEL_POLICY
})

export const webFetch = dependencyFetch(WEB_POLICY)
