import { db, eq } from "@repo/db"
import * as schema from "@repo/db/schema"
import { type MemberRole, ROLE_ADMIN, roleAtLeast } from "@repo/lib/permissions"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { HttpRouter, HttpServer, HttpServerResponse } from "effect/http"
import {
	HttpApi,
	HttpApiBuilder,
	HttpApiEndpoint,
	HttpApiError,
	HttpApiGroup,
	HttpApiSchema,
	OpenApi,
} from "effect/http-api"
import { updateBrainProactivity } from "@/lib/brain/settings/proactivity"
import {
	BRAIN_CHANNEL_PROACTIVITY,
	BRAIN_PROACTIVITY_DEFAULTS,
	DEFAULT_BRAIN_PROACTIVITY,
	parseBrainProactivity,
} from "@/lib/brain/slack/proactivity"
import { verifySlackSignature } from "@/lib/brain/slack/verify"
import { dispatchSlackEvent } from "@/routes/brain/slack"
import { slackCredentials } from "../setup/config-store"
import type { AuthOrganization } from "../types"

export class WorkerRequest extends Context.Service<
	WorkerRequest,
	{
		env: Env
		executionCtx: ExecutionContext
		org: AuthOrganization | null
		memberRole: MemberRole | null
	}
>()("company-brain/WorkerRequest") {}

const signedInOrg = Effect.gen(function* () {
	const request = yield* WorkerRequest
	if (!request.org) return yield* new HttpApiError.Unauthorized()
	return { ...request, org: request.org }
})

class SlackNotConfigured extends Schema.TaggedError<SlackNotConfigured>()(
	"SlackNotConfigured",
	{},
	{ httpApiStatus: 503 },
) {}

class InvalidSignature extends Schema.TaggedError<InvalidSignature>()(
	"InvalidSignature",
	{},
	{ httpApiStatus: 401 },
) {}

class InvalidJson extends Schema.TaggedError<InvalidJson>()(
	"InvalidJson",
	{},
	{ httpApiStatus: 400 },
) {}

class TooManyOverrides extends Schema.TaggedError<TooManyOverrides>()(
	"TooManyOverrides",
	{ error: Schema.String },
	{ httpApiStatus: 422 },
) {}

const SlackEnvelope = Schema.Uint8Array.pipe(HttpApiSchema.asUint8Array({ contentType: "application/json" }))

const slackEvents = <const Name extends string>(path: "/slack/events" | "/brain/slack/events", name: Name) =>
	HttpApiEndpoint.post(name, path, {
		payload: SlackEnvelope,
		success: Schema.Unknown,
		error: [SlackNotConfigured, InvalidSignature, InvalidJson],
	})

class SlackGroup extends HttpApiGroup.make("slack")
	.add(slackEvents("/slack/events", "events"))
	.add(slackEvents("/brain/slack/events", "brainEvents"))
	.annotateMerge(OpenApi.annotations({ title: "Slack", description: "Slack Events API webhook" })) {}

const SLACK_CHANNEL_ID = /^[CDG][A-Z0-9]{4,30}$/

const ChannelOverrides = Schema.Record(
	Schema.String,
	Schema.NullOr(Schema.Literals(BRAIN_CHANNEL_PROACTIVITY)),
).check(
	Schema.makeFilter((channels) =>
		Object.keys(channels).every((id) => SLACK_CHANNEL_ID.test(id)) || "Expected Slack channel ids as keys",
	),
)

const SettingsPatch = Schema.Struct({
	proactivity: Schema.optional(
		Schema.NullOr(
			Schema.Struct({
				default: Schema.optional(Schema.NullOr(Schema.Literals(BRAIN_PROACTIVITY_DEFAULTS))),
				channels: Schema.optional(Schema.NullOr(ChannelOverrides)),
			}),
		),
	),
})

const SettingsView = Schema.Struct({
	proactivity: Schema.Struct({
		default: Schema.String,
		channels: Schema.Record(Schema.String, Schema.String),
	}),
	choices: Schema.Struct({
		proactivityDefault: Schema.Array(Schema.String),
		channelProactivity: Schema.Array(Schema.String),
	}),
})

class SettingsGroup extends HttpApiGroup.make("settings")
	.add(HttpApiEndpoint.get("get", "/", { success: SettingsView, error: HttpApiError.Unauthorized }))
	.add(
		HttpApiEndpoint.patch("update", "/", {
			payload: SettingsPatch,
			success: SettingsView,
			error: [HttpApiError.Unauthorized, HttpApiError.Forbidden, TooManyOverrides],
		}).annotateMerge(OpenApi.annotations({ description: "Update org-wide Company Brain behavior settings" })),
	)
	.prefix("/brain/settings") {}

class SystemGroup extends HttpApiGroup.make("system", { topLevel: true }).add(
	HttpApiEndpoint.get("health", "/health", { success: Schema.Struct({ ok: Schema.Boolean }) }),
) {}

export class BrainApi extends HttpApi.make("company-brain")
	.add(SlackGroup)
	.add(SettingsGroup)
	.add(SystemGroup)
	.annotateMerge(OpenApi.annotations({ title: "Company Brain" })) {}

function settingsView(raw: unknown) {
	const settings = parseBrainProactivity(raw)
	return {
		proactivity: {
			default: settings.default ?? DEFAULT_BRAIN_PROACTIVITY,
			channels: (settings.channels ?? {}) as Record<string, string>,
		},
		choices: {
			proactivityDefault: [...BRAIN_PROACTIVITY_DEFAULTS],
			channelProactivity: [...BRAIN_CHANNEL_PROACTIVITY],
		},
	}
}

const storedProactivity = (env: Env, orgId: string) =>
	Effect.promise(() =>
		db(env).query.organizationSettings.findFirst({
			where: eq(schema.organizationSettings.orgId, orgId),
			columns: { brainProactivity: true },
		}),
	).pipe(Effect.map((row) => settingsView(row?.brainProactivity)))

// Verifies Slack's signature over the exact bytes received before anything parses them.
const handleSlackEvent = Effect.fn(function* ({
	payload,
	request,
}: {
	payload: Uint8Array
	request: { headers: Record<string, string> }
}) {
	const { env, executionCtx } = yield* WorkerRequest
	const headers = new Headers(request.headers)
	const credentials = yield* Effect.promise(() => slackCredentials(env))
	if (!credentials) {
		const challenge = parseJson(payload) as { type?: string; challenge?: unknown } | undefined
		if (challenge?.type === "url_verification" && typeof challenge.challenge === "string") {
			return { challenge: challenge.challenge }
		}
		return yield* new SlackNotConfigured()
	}
	if (!verifySlackSignature(payload, headers, credentials.signingSecret)) {
		return yield* new InvalidSignature()
	}
	const envelope = parseJson(payload)
	if (envelope === undefined) return yield* new InvalidJson()
	const reply = yield* Effect.promise(() => dispatchSlackEvent(env, executionCtx, headers, envelope))
	return HttpServerResponse.jsonUnsafe(reply.body, { status: reply.status })
})

function parseJson(bytes: Uint8Array): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(bytes))
	} catch {
		return undefined
	}
}

const SlackHandlers = HttpApiBuilder.group(BrainApi, "slack", (handlers) =>
	handlers.handle("events", handleSlackEvent).handle("brainEvents", handleSlackEvent),
)

const SettingsHandlers = HttpApiBuilder.group(BrainApi, "settings", (handlers) =>
	handlers
		.handle("get", () =>
			Effect.gen(function* () {
				const { env, org } = yield* signedInOrg
				return yield* storedProactivity(env, org.id)
			}),
		)
		.handle("update", ({ payload }) =>
			Effect.gen(function* () {
				const { env, org, memberRole } = yield* signedInOrg
				if (!roleAtLeast(memberRole, ROLE_ADMIN)) return yield* new HttpApiError.Forbidden()
				if (payload.proactivity === undefined) return yield* storedProactivity(env, org.id)
				const result = yield* Effect.promise(() =>
					updateBrainProactivity(env, org.id, payload.proactivity ?? null),
				)
				if ("error" in result) return yield* new TooManyOverrides({ error: result.error })
				return settingsView(result.merged)
			}),
		),
)

const SystemHandlers = HttpApiBuilder.group(BrainApi, "system", (handlers) =>
	handlers.handle("health", () => Effect.succeed({ ok: true })),
)

const ApiLive = HttpApiBuilder.layer(BrainApi).pipe(
	Layer.provide([SlackHandlers, SettingsHandlers, SystemHandlers]),
	Layer.provide(HttpServer.layerServices),
)

export const brainApi = HttpRouter.toWebHandler(ApiLive, {
	disableLogger: true,
	routerConfig: { ignoreTrailingSlash: true },
})

export const brainOpenApi = () => OpenApi.fromApi(BrainApi)
