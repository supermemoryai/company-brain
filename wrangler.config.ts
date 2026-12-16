import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { defineWranglerConfig } from "wrangler/experimental-config"

// Wrangler checks that the assets directory exists before it runs the build command that fills it.
function ensureAssetsDirectory(path: string): string {
	mkdirSync(join(import.meta.dirname, path), { recursive: true })
	return path
}

export default defineWranglerConfig({
	minify: true,
	build: {
		command: "bun run build:web",
		watchDir: ["src", "web"],
	},
	assetsDirectory: ensureAssetsDirectory("./dist/web"),
	types: {
		generate: false,
	},
})
