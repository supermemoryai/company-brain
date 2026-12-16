import type { SlackCredentials } from "./config-store"

export type CreateAppResult =
	| { ok: true; appId: string; credentials: SlackCredentials }
	| { ok: false; error: string }

const TOKEN_ERRORS = new Set([
	"invalid_auth",
	"not_authed",
	"token_revoked",
	"not_allowed_token_type",
	"missing_scope",
	"account_inactive",
])

export function tokenProblem(error: string): "expired" | "invalid" | null {
	if (error === "token_expired") return "expired"
	return TOKEN_ERRORS.has(error) || error === "refresh_token" ? "invalid" : null
}

// Uses the config token for this one call and never keeps it; it expires in 12 hours anyway.
export async function createSlackApp(
	token: string,
	manifest: object,
): Promise<CreateAppResult> {
	if (/^xoxe-\d/.test(token)) return { ok: false, error: "refresh_token" }
	const data = (await fetch("https://slack.com/api/apps.manifest.create", {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({ token, manifest: JSON.stringify(manifest) }),
	})
		.then((res) => res.json())
		.catch(() => ({ ok: false, error: "slack_unreachable" }))) as {
		ok: boolean
		error?: string
		app_id?: string
		credentials?: {
			client_id?: string
			client_secret?: string
			signing_secret?: string
		}
	}
	const credentials = data.credentials
	if (
		!data.ok ||
		!credentials?.client_id ||
		!credentials.client_secret ||
		!credentials.signing_secret
	) {
		return { ok: false, error: data.error ?? "missing_credentials" }
	}
	return {
		ok: true,
		appId: data.app_id ?? "",
		credentials: {
			clientId: credentials.client_id,
			clientSecret: credentials.client_secret,
			signingSecret: credentials.signing_secret,
		},
	}
}
