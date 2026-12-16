import { type Context, Hono } from "hono"
import { db } from "@repo/db"
import { organization } from "@repo/db/schema/auth"
import { slackWorkspace } from "@repo/db/schema/slack"
import { ROLE_ADMIN, roleAtLeast } from "@repo/lib/permissions"
import { applyMigrations, migrationStatus } from "../db/migrate"
import type { AppContext } from "@/types"
import { slackCredentials, storeSlackCredentials } from "./config-store"
import { checkKeys } from "./keys"
import { slackAppManifest } from "./manifest"
import { setupPage } from "./page"
import { createSlackApp, tokenProblem } from "./slack-app"
import { sandboxBackend } from "@/lib/brain/tools/sandbox/availability"

const CREATE_COOLDOWN_KEY = "setup:slack-app-create"
const CREATE_COOLDOWN_SECONDS = 60

function workerName(origin: string): string | null {
	const host = new URL(origin).hostname
	return host.endsWith(".workers.dev") ? (host.split(".")[0] ?? null) : null
}

function setupError(code: string): string {
	return `/setup?slack_error=${encodeURIComponent(code)}`
}

// Before anyone has signed in there is nobody to ask; after that, only an admin may swap the Slack app.
async function maySetSlackApp(c: Context<AppContext>): Promise<boolean> {
	const claimed = await db(c.env)
		.select({ id: organization.id })
		.from(organization)
		.limit(1)
	return claimed.length === 0 || roleAtLeast(c.get("memberRole"), ROLE_ADMIN)
}

export const setupRoutes = new Hono<AppContext>()
	.get("/", async (c) => {
		const origin = c.env.PUBLIC_URL || new URL(c.req.url).origin
		const migrations = await migrationStatus(c.env).catch((error) => ({
			applied: [] as string[],
			pending: [] as string[],
			error: error instanceof Error ? error.message : String(error),
		}))
		const databaseReady =
			!("error" in migrations) && migrations.pending.length === 0
		const slack = databaseReady
			? await slackCredentials(c.env).catch(() => null)
			: null
		const [installed] = databaseReady
			? await db(c.env)
					.select({ teamId: slackWorkspace.teamId, teamName: slackWorkspace.teamName })
					.from(slackWorkspace)
					.limit(1)
					.catch(() => [])
			: []
		return c.html(
			setupPage({
				origin,
				workerName: workerName(origin),
				databaseReady,
				pendingMigrations: migrations.pending,
				migrationError:
					c.req.query("migrate_error") ??
					("error" in migrations ? migrations.error : null),
				keys: checkKeys(c.env),
				sandbox: sandboxBackend(c.env),
				firecrawlKey: Boolean(c.env.FIRECRAWL_API_KEY?.trim()),
				slackConfigured: Boolean(slack),
				installed: installed
					? { teamId: installed.teamId, teamName: installed.teamName ?? "your workspace" }
					: null,
				slackError: c.req.query("slack_error") ?? null,
				installCancelled: c.req.query("install") === "cancelled",
				manifest: slackAppManifest(origin),
			}),
		)
	})
	.get("/keys", (c) => c.json(checkKeys(c.env)))
	.get("/manifest.json", (c) => {
		const origin = c.env.PUBLIC_URL || new URL(c.req.url).origin
		return c.json(slackAppManifest(origin))
	})
	// Normally the worker migrates itself on first request; this is the manual
	// retry. It only ever applies the migrations bundled into this build.
	.post("/migrate", async (c) => {
		try {
			await applyMigrations(c.env)
			return c.redirect("/setup")
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)
			return c.redirect(`/setup?migrate_error=${encodeURIComponent(message)}`)
		}
	})
	.post("/slack/token", async (c) => {
		if (!(await maySetSlackApp(c))) {
			return c.text("Only a workspace admin can change the Slack app.", 403)
		}
		const form = await c.req.formData()
		const token = String(form.get("token") ?? "").trim()
		if (!token) return c.redirect(setupError("empty_token"))
		if (await c.env.BRAIN_KV.get(CREATE_COOLDOWN_KEY)) {
			return c.redirect(setupError("cooldown"))
		}
		const origin = c.env.PUBLIC_URL || new URL(c.req.url).origin
		const result = await createSlackApp(token, slackAppManifest(origin))
		if (!result.ok) {
			if (!tokenProblem(result.error)) {
				await c.env.BRAIN_KV.put(CREATE_COOLDOWN_KEY, "1", {
					expirationTtl: CREATE_COOLDOWN_SECONDS,
				})
			}
			return c.redirect(setupError(result.error))
		}
		await storeSlackCredentials(c.env, result.credentials)
		return c.redirect("/setup")
	})
	.post("/slack", async (c) => {
		if (!(await maySetSlackApp(c))) {
			return c.text("Only a workspace admin can change the Slack app.", 403)
		}
		const form = await c.req.formData()
		const clientId = String(form.get("clientId") ?? "").trim()
		const clientSecret = String(form.get("clientSecret") ?? "").trim()
		const signingSecret = String(form.get("signingSecret") ?? "").trim()
		if (!clientId || !clientSecret || !signingSecret) {
			return c.text("All three Slack values are required.", 400)
		}
		await storeSlackCredentials(c.env, {
			clientId,
			clientSecret,
			signingSecret,
		})
		return c.redirect("/setup")
	})
