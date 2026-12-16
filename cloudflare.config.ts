import { bindings, defineConfig, defineContainer, exports } from "cf/config"

const workersPaid = false

const sandbox = defineContainer({
	name: "company-brain-Sandbox",
	image: { dockerfile: "./sandbox/Dockerfile" },
	instanceType: "basic",
	maxInstances: 10,
})

export default defineConfig({
	worker: {
		name: "company-brain",
		entrypoint: "src/worker.ts",
		compatibilityDate: "2025-06-22",
		compatibilityFlags: [
			"nodejs_compat",
			"nodejs_compat_populate_process_env",
			"enable_ctx_exports",
		],
		observability: {
			enabled: true,
		},
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: [
				"/brain/*",
				"/slack/*",
				"/auth/*",
				"/setup",
				"/setup/*",
				"/health",
			],
		},
		env: {
			CONTAINER_SANDBOX: bindings.text(workersPaid ? "on" : "off"),
			SANDBOX_TRANSPORT: bindings.text("rpc"),
			ASSETS: bindings.assets(),
			AI: bindings.ai(),
			CF_VERSION_METADATA: bindings.versionMetadata(),
			DB: bindings.d1({ name: "company-brain" }),
			BRAIN_KV: bindings.kv(),
			COMPANY_BRAIN_AGENT: bindings.durableObject({
				worker: "company-brain",
				exportName: "CompanyBrainAgent",
			}),
			Sandbox: bindings.durableObject({
				worker: "company-brain",
				exportName: "Sandbox",
			}),
			GMAIL_FETCH_RATE_LIMITER: bindings.rateLimit({
				namespace: "1101",
				simple: { limit: 150, period: 10 },
			}),
			GRANOLA_FETCH_RATE_LIMITER: bindings.rateLimit({
				namespace: "1102",
				simple: { limit: 25, period: 10 },
			}),
		},
		exports: {
			CompanyBrainAgent: exports.durableObject({ storage: "sqlite" }),
			Sandbox: exports.durableObject(
				workersPaid
					? { storage: "sqlite", container: sandbox }
					: { storage: "sqlite" },
			),
		},
	},
	containers: workersPaid ? [sandbox] : [],
})
