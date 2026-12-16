import type { KeyChecks, KeyState } from "./keys"
import { keysReady } from "./keys"

type PageParams = {
	origin: string
	workerName: string | null
	databaseReady: boolean
	pendingMigrations: string[]
	migrationError: string | null
	keys: KeyChecks
	sandbox: "daytona" | "container" | null
	firecrawlKey: boolean
	slackConfigured: boolean
	installed: { teamId: string; teamName: string } | null
	slackError: string | null
	installCancelled: boolean
	manifest: object
}

type StepState = "done" | "current" | "error" | "blocked"

const TOKEN_MESSAGES: Record<string, [string, string]> = {
	token_expired: ["Token expired", "This token expired. They last 12 hours, so generate a new one."],
	refresh_token: ["Token rejected", "That's the refresh token. Paste the access token, which starts with xoxe.xoxp-."],
	invalid_auth: ["Token rejected", "Slack didn't accept this token. Generate a new one and paste the access token."],
	empty_token: ["Create app", "Paste a token first."],
	cooldown: ["Wait a minute", "Slack allows one try a minute. Wait a moment, then try again."],
	ratelimited: ["Wait a minute", "Slack allows one try a minute. Wait a moment, then try again."],
}
for (const code of ["not_authed", "token_revoked", "not_allowed_token_type", "missing_scope", "account_inactive"]) {
	TOKEN_MESSAGES[code] = TOKEN_MESSAGES.invalid_auth as [string, string]
}

const KEY_HINTS: Record<"memory" | "model", Record<Exclude<KeyState, "ok">, string>> = {
	memory: {
		missing: 'Get one at <a href="https://console.supermemory.ai" target="_blank" rel="noreferrer">console.supermemory.ai</a>.',
		wrong_provider: "That's a model provider key. Use your Supermemory key.",
		unrecognized: "That doesn't look like a Supermemory key.",
	},
	model: {
		missing: "An Anthropic, OpenAI, Google, xAI or OpenRouter key.",
		wrong_provider: "That's a Supermemory key. Use your model provider's key.",
		unrecognized: "Use an Anthropic (sk-ant-), OpenAI (sk-), Google (AIza), xAI (xai-) or OpenRouter (sk-or-) key.",
	},
}
const KEY_LABELS: Record<Exclude<KeyState, "ok">, string> = {
	missing: "Missing",
	wrong_provider: "Wrong provider",
	unrecognized: "Unrecognized",
}

const icon = {
	bulb: (size = 18) => '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none"><path d="M12 3a6 6 0 0 0-6 6c0 2.2 1.2 3.6 2.4 4.6.8.7 1.1 1.3 1.1 2.4V17h5v-1c0-1.1.3-1.7 1.1-2.4C16.8 12.6 18 11.2 18 9a6 6 0 0 0-6-6Z" stroke="currentColor" stroke-width="1.6"/><path d="M10 20.5h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
	check: (size = 12) => '<svg class="i-ok" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	lock: '<svg width="10" height="10" viewBox="0 0 24 24" fill="none"><rect x="5" y="11" width="14" height="10" rx="2" stroke="currentColor" stroke-width="2.2"/><path d="M8 11V8a4 4 0 0 1 8 0v3" stroke="currentColor" stroke-width="2.2"/></svg>',
	x: '<svg class="i-bad" width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>',
	ext: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="M7 17 17 7M9 7h8v8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	arrow: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M5 12h14m-5-5 5 5-5 5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	chev: '<svg class="chev" width="12" height="12" viewBox="0 0 24 24" fill="none"><path d="m9 6 6 6-6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	warn: '<svg class="i-warn" width="15" height="15" viewBox="0 0 24 24" fill="none"><path d="M12 3 2 20h20L12 3Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 10v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.1" fill="currentColor"/></svg>',
	err: '<svg class="i-bad" width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2"/><path d="M12 7.5v5.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="16.5" r="1.1" fill="currentColor"/></svg>',
	copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><rect x="8" y="8" width="12" height="12" rx="2.5" stroke="currentColor" stroke-width="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" stroke="currentColor" stroke-width="2"/></svg>',
	refresh: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M20 11a8 8 0 1 0-2.3 5.7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M20 4v7h-7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
	slack: '<svg width="18" height="18" viewBox="0 0 24 24"><path d="M5.04 15.17a2.52 2.52 0 1 1-2.52-2.52h2.52v2.52Zm1.27 0a2.52 2.52 0 0 1 5.04 0v6.31a2.52 2.52 0 1 1-5.04 0v-6.31Z" fill="#E01E5A"/><path d="M8.83 5.04a2.52 2.52 0 1 1 2.52-2.52v2.52H8.83Zm0 1.27a2.52 2.52 0 0 1 0 5.04H2.52a2.52 2.52 0 0 1 0-5.04h6.31Z" fill="#36C5F0"/><path d="M18.96 8.83a2.52 2.52 0 1 1 2.52 2.52h-2.52V8.83Zm-1.27 0a2.52 2.52 0 0 1-5.04 0V2.52a2.52 2.52 0 1 1 5.04 0v6.31Z" fill="#2EB67D"/><path d="M15.17 18.96a2.52 2.52 0 1 1-2.52 2.52v-2.52h2.52Zm0-1.27a2.52 2.52 0 0 1 0-5.04h6.31a2.52 2.52 0 1 1 0 5.04h-6.31Z" fill="#ECB22E"/></svg>',
}

function escapeHtml(value: string): string {
	return value.replace(
		/[&<>"']/g,
		(char) =>
			({
				"&": "&amp;",
				"<": "&lt;",
				">": "&gt;",
				'"': "&quot;",
				"'": "&#39;",
			})[char] as string,
	)
}

function indicator(state: StepState, n: number): string {
	if (state === "done") return '<span class="ind ind-done">' + icon.check(11) + "</span>"
	if (state === "blocked") return '<span class="ind ind-blocked">' + icon.lock + "</span>"
	return '<span class="ind ind-current">' + n + "</span>"
}

function railStep(n: number, title: string, status: string, state: StepState): string {
	return '<li class="rail-step ' + state + '">' + indicator(state, n) + '<div><p class="rail-title">' + title + '</p><p class="rail-status">' + escapeHtml(status) + "</p></div></li>"
}

function chip(n: number, title: string, state: StepState): string {
	const mark = state === "done" ? icon.check(12) : state === "blocked" ? icon.lock : '<span class="chip-n">' + n + "</span>"
	return '<span class="chip ' + state + '">' + mark + title + "</span>"
}

function bar(states: StepState[]): string {
	return '<div class="bar">' + states.map((s) => '<span class="seg ' + s + '"></span>').join("") + "</div>"
}

function header(eyebrow: string, title: string, lede: string, done = false): string {
	return '<header class="head"><p class="eyebrow' + (done ? " ok" : "") + '">' + eyebrow + "</p><h1>" + title + '</h1><p class="lede">' + lede + "</p></header>"
}

function notice(iconHtml: string, html: string, warn = false): string {
	return '<div class="notice' + (warn ? " warn" : "") + '">' + iconHtml + "<p>" + html + "</p></div>"
}

function disclosure(label: string, body: string, open = false): string {
	return '<details class="disc"' + (open ? " open" : "") + "><summary>" + icon.chev + label + '</summary><div class="disc-body">' + body + "</div></details>"
}

function copyButton(value: string, label: string): string {
	return '<button type="button" class="btn btn-secondary btn-sm" data-copy="' + escapeHtml(value) + '">' + icon.copy + "<span>" + label + "</span></button>"
}

function keyRow(kind: "memory" | "model", name: string, state: KeyState, provider: string | null): string {
	if (state === "ok") {
		return '<li class="key-row" data-key="' + kind + '">' + icon.check(14) + '<div class="key-text"><p class="mono">' + name + '</p></div><span class="key-ok">' + escapeHtml(kind === "model" ? (provider ?? "Ready") : "Ready") + "</span></li>"
	}
	return '<li class="key-row" data-key="' + kind + '">' + icon.x + '<div class="key-text"><p class="mono">' + name + '</p><p class="hint">' + KEY_HINTS[kind][state] + '</p></div><span class="pill">' + KEY_LABELS[state] + "</span></li>"
}

function keysView(params: PageParams): string {
	const worker = params.workerName ?? "<your-worker>"
	const dashboard = params.workerName
		? "https://dash.cloudflare.com/?to=/:account/workers/services/view/" + encodeURIComponent(params.workerName) + "/production/settings"
		: "https://dash.cloudflare.com/?to=/:account/workers-and-pages"
	const steps = '<ol class="numbered"><li>Open the <strong>' + escapeHtml(worker) + "</strong> worker and go to <strong>Settings</strong>.</li><li>Under <strong>Runtime variables and secrets</strong>, on the <strong>Production</strong> tab, click <strong>Add variable</strong>.</li><li>Set Type to <strong>Secret</strong>, name it <code>SUPERMEMORY_API_KEY</code> and paste the key. Repeat for <code>MODEL_API_KEY</code>.</li><li>Click <strong>Deploy</strong>, then re-check.</li></ol>"
	const commands = ["SUPERMEMORY_API_KEY", "MODEL_API_KEY"]
		.map((name) => {
			const command = "cf workers secrets update " + name + " --worker " + worker
			return '<div class="command"><code>' + escapeHtml(command) + "</code>" + copyButton(command, "Copy") + "</div>"
		})
		.join("")
	return (
		header("Step 1 of 2", "Fix your API keys", "Add both as worker secrets, then re-check.") +
		'<section class="card flush" id="key-check"><div class="card-head"><div><p class="card-title">Key check</p><p class="small" id="checked-at">Checked just now</p></div><button type="button" class="btn btn-primary btn-sm" id="recheck">' + icon.refresh + "<span>Re-check keys</span></button></div><ul class=\"keys\">" +
		keyRow("memory", "SUPERMEMORY_API_KEY", params.keys.memory, null) +
		keyRow("model", "MODEL_API_KEY", params.keys.model, params.keys.provider) +
		"</ul></section>" +
		'<section class="stack"><div class="stack-tight"><p class="line">Add both as <strong>Secrets</strong> under Settings → Runtime variables and secrets.</p><a class="link" href="' + dashboard + '" target="_blank" rel="noreferrer">Open Cloudflare dashboard' + icon.ext + "</a></div>" +
		notice(icon.warn, "Not under Build variables. The running worker can't see those.", true) +
		'<div class="stack-tight">' + disclosure("Show steps", steps) + disclosure("Use the terminal instead", commands) + "</div></section>"
	)
}

function subflow(createState: "current" | "done"): string {
	const create = createState === "done" ? icon.check(12) : '<span class="dot on"></span>'
	const install = createState === "done" ? '<span class="dot on"></span>' : '<span class="dot"></span>'
	return '<div class="subflow"><span class="' + (createState === "done" ? "sub-done" : "sub-current") + '">' + create + 'Create app</span><span class="sub-line"></span><span class="' + (createState === "done" ? "sub-current" : "sub-todo") + '">' + install + "Add to Slack</span></div>"
}

function manualPath(params: PageParams): string {
	const manifestUrl = "https://api.slack.com/apps?new_app=1&manifest_json=" + encodeURIComponent(JSON.stringify(params.manifest))
	return disclosure(
		"Do it manually",
		'<ol class="manual"><li><p class="manual-title">Create the app from our manifest</p><div class="row-actions"><a class="btn btn-secondary btn-sm" href="' + escapeHtml(manifestUrl) + '" target="_blank" rel="noreferrer">Open in Slack' + icon.ext + "</a>" + copyButton(JSON.stringify(params.manifest, null, 2), "Copy manifest") + "</div></li>" +
			'<li><p class="manual-title">Paste its App Credentials</p><form class="card form" method="post" action="/setup/slack"><label>Client ID<input name="clientId" autocomplete="off" placeholder="1234567890.1234567890123" required></label><div class="two"><label>Client Secret<input name="clientSecret" type="password" autocomplete="off" required></label><label>Signing Secret<input name="signingSecret" type="password" autocomplete="off" required></label></div><button type="submit" class="btn btn-secondary btn-sm end">Save credentials</button></form></li>' +
			'<li><p class="manual-title">Add to Slack</p><p class="small">Unlocks after the credentials are saved.</p></li></ol>',
	)
}

function tokenView(params: PageParams): string {
	const code = params.slackError && /^[a-z_]+$/.test(params.slackError) ? params.slackError : null
	const tokenMessage = code ? TOKEN_MESSAGES[code] : undefined
	const failed = code && !tokenMessage
	const fieldError = tokenMessage ? '<p class="field-error">' + icon.err + escapeHtml(tokenMessage[1]) + "</p>" : ""
	return (
		header("Step 2 of 2", "Connect Slack", "Paste a Slack app configuration token. We create the app for you.") +
		subflow("current") +
		(failed ? notice(icon.err, "<strong>Slack couldn't create the app.</strong> It said <code>" + escapeHtml(code) + "</code>.") : "") +
		'<form class="card token-card" method="post" action="/setup/slack/token"><label for="token">App configuration token</label><input id="token" name="token" autocomplete="off" spellcheck="false" placeholder="xoxe.xoxp-1-…" required>' + fieldError +
		'<p class="small">api.slack.com/apps → Your App Configuration Tokens</p><div class="card-actions"><a class="link" href="https://api.slack.com/apps" target="_blank" rel="noreferrer">Generate token' + icon.ext + '</a><button type="submit" class="btn btn-primary btn-sm" data-busy="Creating…">' + (failed ? "Try again" : "Create Slack app") + "</button></div></form>" +
		'<p class="small">Used once to create the app. Never stored.</p>' +
		manualPath(params)
	)
}

function installView(params: PageParams): string {
	return (
		header("Step 2 of 2", "Add it to Slack", "Approve it in Slack. You'll be signed in as the owner.") +
		subflow("done") +
		(params.installCancelled
			? notice(icon.err, "<strong>Install cancelled in Slack.</strong> Nothing changed. Try again when you're ready.")
			: '<p class="line muted">' + icon.check(13) + " Slack app created</p>") +
		'<a class="btn btn-primary start" href="/brain/slack/oauth/install?from=setup">' + icon.slack + (params.installCancelled ? "Try Add to Slack again" : "Add to Slack") + "</a>"
	)
}

function doneView(params: PageParams): string {
	const team = params.installed as { teamId: string; teamName: string }
	const sandbox =
		params.sandbox === "daytona"
			? "On, running on Daytona."
			: params.sandbox === "container"
				? "On, running on a Cloudflare container."
				: "Off. Set <code>DAYTONA_API_KEY</code> to turn it on."
	const search = params.firecrawlKey ? "On, using your Firecrawl key." : "On, using Firecrawl's free tier."
	const option = (title: string, body: string) => '<li><p class="opt-title">' + title + '</p><p class="opt-body">' + body + "</p></li>"
	return (
		header("Setup complete", "Company Brain is live in " + escapeHtml(team.teamName), "Say hi to the bot in Slack.", true) +
		'<div class="row-actions"><a class="btn btn-primary" href="https://app.slack.com/client/' + encodeURIComponent(team.teamId) + '" target="_blank" rel="noreferrer">' + icon.slack + 'Open Slack</a><a class="btn btn-secondary" href="/">Open the app' + icon.arrow + "</a></div>" +
		'<p class="small">No greeting from the bot? <a class="link-inline" href="/brain/slack/oauth/install?from=setup">Add it again</a>.</p>' +
		'<section class="optional"><p class="eyebrow">Optional</p><ul>' +
		option("Code sandbox", sandbox) +
		option("Web search", search) +
		option("Plan", "Free. Workers Paid allows longer answers.") +
		"</ul></section>"
	)
}

function databaseBanner(params: PageParams): string {
	if (params.databaseReady) return ""
	const pending = params.pendingMigrations.length
	const detail = params.migrationError
		? "Setting up the database failed: <code>" + escapeHtml(params.migrationError) + "</code>"
		: "The database has " + pending + " migration" + (pending === 1 ? "" : "s") + " waiting to run."
	return '<form class="notice warn" method="post" action="/setup/migrate">' + icon.warn + "<p>" + detail + '</p><button type="submit" class="btn btn-secondary btn-sm">Set up the database</button></form>'
}

function slackStatus(params: PageParams): [string, StepState] {
	if (params.installed) return ["Installed in " + params.installed.teamName, "done"]
	if (params.slackConfigured) {
		return params.installCancelled ? ["Install cancelled", "error"] : ["Add to Slack", "current"]
	}
	const code = params.slackError
	if (!code) return ["Create app", "current"]
	const message = TOKEN_MESSAGES[code]
	return message ? [message[0], code === "empty_token" ? "current" : "error"] : ["App not created", "error"]
}

export function setupPage(params: PageParams): string {
	const keysOk = keysReady(params.keys)
	const keyState: StepState = keysOk ? "done" : "error"
	const [slackLabel, slackRaw] = slackStatus(params)
	const slackState: StepState = keysOk ? slackRaw : "blocked"
	const doneCount = (keysOk ? 1 : 0) + (slackState === "done" ? 1 : 0)
	const view = !keysOk
		? keysView(params)
		: params.installed
			? doneView(params)
			: params.slackConfigured
				? installView(params)
				: tokenView(params)

	return (
		'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Company Brain setup</title>' +
		'<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400..700&family=DM+Mono&display=swap">' +
		"<style>" + STYLES + "</style></head><body><div class=\"shell\">" +
		'<aside class="rail"><div class="brand"><span class="logo">' + icon.bulb() + '</span><div><p class="brand-name">Company Brain</p><p class="mono small">' + escapeHtml(new URL(params.origin).host) + "</p></div></div>" +
		'<div class="progress"><div class="progress-head"><p>Setup</p><p class="muted">' + doneCount + " of 2 done</p></div>" + bar([keyState, slackState]) + "</div>" +
		'<ol class="rail-steps">' + railStep(1, "API keys", keysOk ? "Verified" : "Needs fixing", keyState) + railStep(2, "Connect Slack", keysOk ? slackLabel : "Needs step 1", slackState) + "</ol>" +
		'<p class="rail-foot">' + (params.databaseReady ? "Database ready" : "Database not ready") + "</p></aside>" +
		'<header class="topbar"><div class="topbar-row"><div class="brand"><span class="logo">' + icon.bulb(15) + '</span><p class="brand-name">Company Brain setup</p></div><p class="muted">' + doneCount + " of 2</p></div>" + bar([keyState, slackState]) + '<div class="chips">' + chip(1, "Keys", keyState) + chip(2, "Slack", slackState) + "</div></header>" +
		'<main class="main"><div class="column">' + databaseBanner(params) + view + "</div></main></div>" +
		"<script>" + SCRIPT + "</script></body></html>"
	)
}

const STYLES = `
:root{--bg:#05080D;--rail:#080B0F;--surface:#14161A;--surface-2:#1B1F24;--border:#252B34;--fg:#FAFAFA;--muted:#8B929E;--subtle:#5F6673;--accent:#7FA3CC;--ok:#6FAF86;--bad:#D98880;--warn:#CFA47A;color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 "DM Sans",ui-sans-serif,system-ui,sans-serif;letter-spacing:-0.01em;-webkit-font-smoothing:antialiased}
p{margin:0}
a{color:inherit}
code,.mono{font-family:"DM Mono",ui-monospace,monospace}
code{font-size:.9em;color:var(--fg)}
strong{color:var(--fg);font-weight:600}
.muted,.small{color:var(--muted)}
.small{font-size:13px;line-height:20px}
.i-ok{color:var(--ok);flex:none}.i-bad{color:var(--bad);flex:none}.i-warn{color:var(--warn);flex:none}
.shell{display:flex;min-height:100vh}
.rail{width:340px;flex:none;display:flex;flex-direction:column;gap:40px;padding:44px 32px;background:var(--rail);border-right:1px solid var(--border);position:sticky;top:0;height:100vh}
.brand{display:flex;align-items:center;gap:12px}
.logo{width:36px;height:36px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);display:flex;align-items:center;justify-content:center;color:var(--fg);flex:none}
.brand-name{font-size:15px;font-weight:600;line-height:20px}
.rail .mono.small{font-size:12px;line-height:16px}
.progress{display:flex;flex-direction:column;gap:12px}
.progress-head{display:flex;justify-content:space-between;font-size:13px;line-height:18px;font-weight:500}
.bar{display:flex;gap:4px}
.seg{flex:1;height:4px;border-radius:2px;background:var(--surface-2)}
.seg.done{background:#D4D4D8}.seg.current,.seg.error{background:var(--subtle)}
.rail-steps{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.rail-step{display:flex;gap:12px;padding:12px;border-radius:10px}
.rail-step.current,.rail-step.error{background:var(--surface-2)}
.rail-title{font-size:14px;line-height:20px;font-weight:500}
.rail-step.current .rail-title,.rail-step.error .rail-title{font-weight:600}
.rail-step.blocked .rail-title{color:var(--muted)}
.rail-status{font-size:12.5px;line-height:17px;color:var(--muted)}
.rail-step.done .rail-status{color:var(--ok)}.rail-step.error .rail-status{color:var(--bad)}.rail-step.blocked .rail-status{color:var(--subtle)}
.ind{width:22px;height:22px;flex:none;border-radius:11px;display:flex;align-items:center;justify-content:center;font-size:11.5px;font-weight:600;line-height:14px}
.ind-done{background:var(--surface-2)}
.ind-current{background:var(--fg);color:#0B0E13}
.ind-blocked{border:1px solid var(--border);color:var(--subtle)}
.rail-foot{margin-top:auto;padding-top:20px;border-top:1px solid var(--border);font-size:13px;color:var(--muted)}
.topbar{display:none}
.main{flex:1;padding:72px 96px 80px}
.column{max-width:640px;display:flex;flex-direction:column;gap:32px}
.head{display:flex;flex-direction:column;gap:12px}
.eyebrow{font-family:"DM Mono",ui-monospace,monospace;font-size:12px;line-height:16px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.eyebrow.ok{color:var(--ok)}
h1{margin:0;font-size:36px;line-height:42px;font-weight:600;letter-spacing:-0.025em}
.lede{font-size:16px;line-height:24px;color:var(--muted)}
.card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:20px;display:flex;flex-direction:column;gap:12px}
.card.flush{padding:0;gap:0}
.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--border)}
.card-title{font-size:14px;font-weight:600;line-height:20px}
.keys{list-style:none;margin:0;padding:0}
.key-row{display:flex;align-items:flex-start;gap:12px;padding:16px 20px}
.key-row+.key-row{border-top:1px solid var(--border)}
.key-row>svg{margin-top:4px}
.key-text{flex:1;display:flex;flex-direction:column;gap:3px}
.key-text .mono{font-size:13.5px;line-height:20px}
.hint{font-size:13.5px;line-height:20px;color:var(--muted)}
.hint a{color:var(--fg)}
.pill{flex:none;height:24px;padding:0 10px;border-radius:12px;background:var(--surface-2);color:var(--bad);font-size:12px;font-weight:600;display:flex;align-items:center}
.key-ok{font-size:13px;font-weight:500;color:var(--ok)}
.stack{display:flex;flex-direction:column;gap:16px}
.stack-tight{display:flex;flex-direction:column;gap:8px}
.line{font-size:15px;line-height:22px}
.line.muted{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:14px}
.link,.link-inline{color:var(--accent);font-size:14px;font-weight:500;text-decoration:none;display:inline-flex;align-items:center;gap:6px}
.link:hover,.link-inline:hover{text-decoration:underline}
.notice{display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:10px;background:var(--surface);border:1px solid var(--border);font-size:14px;line-height:20px;color:var(--muted)}
.notice p{flex:1}
.notice.warn{border-color:color-mix(in srgb,var(--warn) 40%,transparent)}
.disc summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;gap:8px;font-size:14px;font-weight:500;color:var(--muted);line-height:20px}
.disc summary::-webkit-details-marker{display:none}
.disc[open] summary{color:var(--fg)}
.chev{transition:transform .15s}.disc[open] .chev{transform:rotate(90deg)}
.disc-body{padding:14px 0 6px 20px;display:flex;flex-direction:column;gap:10px}
.numbered{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:8px;color:var(--muted);font-size:14px}
.command{display:flex;align-items:center;gap:12px;padding:8px 8px 8px 14px;border-radius:10px;background:var(--rail);border:1px solid var(--border)}
.command code{flex:1;font-size:12.5px;overflow-wrap:anywhere}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;height:44px;padding:0 20px;border-radius:10px;font:600 14.5px/20px "DM Sans",ui-sans-serif,system-ui,sans-serif;letter-spacing:-0.01em;text-decoration:none;cursor:pointer;border:0;white-space:nowrap}
.btn-primary{background:var(--fg);color:#0B0E13}
.btn-primary:hover{background:#fff}
.btn-secondary{background:var(--surface-2);color:var(--fg);border:1px solid var(--border);font-weight:500}
.btn-secondary:hover{border-color:#353C47}
.btn-sm{height:36px;padding:0 14px;font-size:13.5px;gap:8px}
.btn[disabled]{opacity:.6;cursor:default}
.start{align-self:flex-start}
.end{align-self:flex-end}
.subflow{display:flex;align-items:center;gap:10px;font-size:13px;line-height:18px}
.subflow>span{display:inline-flex;align-items:center;gap:6px}
.sub-current{color:var(--fg);font-weight:600}.sub-done{color:var(--muted);font-weight:500}.sub-todo{color:var(--subtle);font-weight:500}
.sub-line{width:20px;height:1px;background:var(--border)}
.dot{width:6px;height:6px;border-radius:3px;background:var(--subtle)}.dot.on{background:var(--fg)}
.token-card{gap:8px}
.token-card label,.form label{font-size:13px;font-weight:600;line-height:18px;display:flex;flex-direction:column;gap:8px;flex:1}
input{height:44px;padding:0 14px;border-radius:10px;border:1px solid var(--border);background:var(--rail);color:var(--fg);font:13px "DM Mono",ui-monospace,monospace;width:100%}
input::placeholder{color:var(--subtle)}
input:focus{outline:none;border-color:#3A4150}
.field-error{display:flex;align-items:center;gap:8px;font-size:13.5px;line-height:20px;color:var(--bad)}
.card-actions{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:10px}
.form{gap:14px;padding:16px;border-radius:12px}
.two{display:flex;gap:14px}
.manual{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:24px;counter-reset:m}
.manual>li{counter-increment:m;position:relative;padding-left:34px;display:flex;flex-direction:column;gap:12px}
.manual>li::before{content:counter(m);position:absolute;left:0;top:0;width:22px;height:22px;border-radius:6px;background:var(--surface-2);border:1px solid var(--border);font:11.5px/20px "DM Mono",monospace;color:var(--muted);text-align:center}
.manual-title{font-size:14.5px;font-weight:600;line-height:22px}
.row-actions{display:flex;gap:12px;flex-wrap:wrap}
.optional{display:flex;flex-direction:column;gap:8px;padding-top:8px}
.optional ul{list-style:none;margin:0;padding:0;border-top:1px solid var(--border)}
.optional li{display:flex;gap:16px;padding:12px 0;border-bottom:1px solid var(--border)}
.optional li:last-child{border-bottom:0}
.opt-title{width:130px;flex:none;font-size:14px;font-weight:600;line-height:20px}
.opt-body{font-size:14px;line-height:20px;color:var(--muted)}
.chips{display:flex;gap:6px}
.chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px 0 8px;border-radius:15px;border:1px solid var(--border);font-size:12.5px;font-weight:500;color:var(--muted)}
.chip.blocked{color:var(--subtle)}
.chip.current,.chip.error{background:var(--surface-2);border-color:transparent;color:var(--fg);font-weight:600}
.chip-n{width:16px;height:16px;border-radius:8px;background:var(--fg);color:#0B0E13;font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center}
@media (max-width:899px){
.shell{flex-direction:column}
.rail{display:none}
.topbar{display:flex;flex-direction:column;gap:16px;padding:20px 20px 16px;background:var(--rail);border-bottom:1px solid var(--border)}
.topbar-row{display:flex;align-items:center;justify-content:space-between}
.topbar .logo{width:30px;height:30px;border-radius:8px}
.topbar .muted{font-size:13px}
.main{padding:28px 20px 40px}
.column{gap:28px}
h1{font-size:28px;line-height:34px}
.lede{font-size:15px;line-height:23px}
.card-head{flex-direction:column;align-items:stretch}
.card-actions{flex-direction:column;align-items:stretch}
.card-actions .btn,.row-actions .btn,.start,.end{height:40px;width:100%;align-self:stretch}
.row-actions{flex-direction:column}
.two{flex-direction:column}
.disc-body{padding-left:0}
.optional li{flex-direction:column;gap:2px}
}
`

const SCRIPT = `
document.addEventListener("click", async (event) => {
	const copy = event.target.closest("[data-copy]")
	if (copy) {
		await navigator.clipboard.writeText(copy.dataset.copy)
		const label = copy.querySelector("span")
		const before = label.textContent
		label.textContent = "Copied"
		setTimeout(() => { label.textContent = before }, 1500)
	}
})
document.querySelectorAll("form").forEach((form) => form.addEventListener("submit", () => {
	const button = form.querySelector("[data-busy]")
	if (button) { button.disabled = true; button.textContent = button.dataset.busy }
}))
document.addEventListener("click", async (event) => {
	const button = event.target.closest("#recheck")
	if (!button) return
	button.disabled = true
	const checks = await fetch("/setup/keys").then((res) => res.json()).catch(() => null)
	if (checks && checks.memory === "ok" && checks.model === "ok") return location.reload()
	const html = await fetch(location.pathname).then((res) => res.text()).catch(() => "")
	const next = new DOMParser().parseFromString(html, "text/html").getElementById("key-check")
	if (next) document.getElementById("key-check").replaceWith(next)
	else button.disabled = false
})
`
