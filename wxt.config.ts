import { defineConfig } from "wxt";

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifest: {
    name: "Coursera to NotebookLM",
    description:
      "Extract Coursera video transcripts by week and inject them into Google NotebookLM as text sources.",
    permissions: ["activeTab", "scripting", "storage", "tabs"],
    host_permissions: [
      "*://coursera.org/*",
      "*://*.coursera.org/*",
      "*://*.notebooklm.google.com/*",
    ],
    action: {
      default_title: "Coursera to NotebookLM",
    },
  },
});
