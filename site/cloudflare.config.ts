import { defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "kyvault-site",
		compatibilityDate: "2026-11-01",
		workersDev: false,
		previewUrls: false,
		domains: [
			"ky.webkubor.online",
		],
	},
});
