import { availableProviders } from "@/lib/brain/turn/brain-model"
import { providerForModelKey } from "./secrets"

export type KeyState = "ok" | "missing" | "wrong_provider" | "unrecognized"

export type KeyChecks = {
	memory: KeyState
	model: KeyState
	provider: string | null
}

const PROVIDER_NAMES: Record<string, string> = {
	anthropic: "Anthropic",
	openai: "OpenAI",
	google: "Google",
	xai: "xAI",
	openrouter: "OpenRouter",
}

// Format-only: a key's prefix says which service it belongs to, without calling that service.
export function checkKeys(env: Env): KeyChecks {
	const memoryKey = env.SUPERMEMORY_API_KEY?.trim()
	const memory: KeyState = !memoryKey
		? "missing"
		: providerForModelKey(memoryKey)
			? "wrong_provider"
			: "ok"

	const modelKey = env.MODEL_API_KEY?.trim()
	if (modelKey) {
		if (modelKey.startsWith("sm_")) {
			return { memory, model: "wrong_provider", provider: null }
		}
		const provider = providerForModelKey(modelKey)
		return provider
			? { memory, model: "ok", provider: PROVIDER_NAMES[provider] ?? provider }
			: { memory, model: "unrecognized", provider: null }
	}
	const providers = availableProviders(env)
	return providers.length > 0
		? {
				memory,
				model: "ok",
				provider: providers.map((p) => PROVIDER_NAMES[p] ?? p).join(", "),
			}
		: { memory, model: "missing", provider: null }
}

export function keysReady(checks: KeyChecks): boolean {
	return checks.memory === "ok" && checks.model === "ok"
}
