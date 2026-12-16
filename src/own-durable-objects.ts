import { exports } from "cloudflare:workers"

// Our Durable Object namespaces come from this worker's own exports, so they resolve to it under any deployed name.
export function withOwnDurableObjects(env: Env): Env {
	env.COMPANY_BRAIN_AGENT = exports.CompanyBrainAgent
	env.Sandbox = exports.Sandbox
	return env
}
