import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(webRoot, "..");
const mediaPort = process.env.SMASH_GRIND_MEDIA_PORT || "5191";
const vodsPort = process.env.SMASH_GRIND_VODS_PORT || "5192";
const framedataPort = process.env.SMASH_GRIND_FRAMEDATA_PORT || "5193";
const mediaProxy = {
  "/api/vods": {
    target: `http://127.0.0.1:${vodsPort}`,
    timeout: 0,
    proxyTimeout: 0,
  },
  "/api/framedata": {
    target: `http://127.0.0.1:${framedataPort}`,
  },
  "/api": {
    target: `http://127.0.0.1:${mediaPort}`,
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5190,
    strictPort: true,
    fs: {
      allow: [repoRoot],
    },
    proxy: mediaProxy,
  },
  preview: {
    host: "127.0.0.1",
    port: 5190,
    strictPort: true,
    proxy: mediaProxy,
  },
});
