import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";

/** Chrome resolves localhost to ::1 first; Vite's 127.0.0.1 bind is IPv4-only. */
function listenIpv6Loopback(): Plugin {
  let extra: http.Server | undefined;

  const attach = (server: ViteDevServer | { httpServer?: http.Server | null }) => {
    const main = server.httpServer;
    if (!main) return;
    const start = () => {
      const addr = main.address();
      const port = typeof addr === "object" && addr ? addr.port : 5190;
      extra = http.createServer((req, res) => {
        main.emit("request", req, res);
      });
      extra.on("upgrade", (req, socket, head) => {
        main.emit("upgrade", req, socket, head);
      });
      extra.on("error", (err) => {
        console.warn(`[ipv6-loopback] ${err.message}`);
      });
      extra.listen(port, "::1");
    };
    if (main.listening) start();
    else main.once("listening", start);
    return () => {
      extra?.close();
      extra = undefined;
    };
  };

  return {
    name: "ipv6-loopback",
    configureServer(server) {
      return attach(server);
    },
    configurePreviewServer(server) {
      return attach(server);
    },
  };
}

const webRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(webRoot, "..");
const mediaPort = process.env.SMASH_GRIND_MEDIA_PORT || "5191";
const vodsPort = process.env.SMASH_GRIND_VODS_PORT || "5192";
const framedataPort = process.env.SMASH_GRIND_FRAMEDATA_PORT || "5193";
const boxxPort = process.env.SMASH_GRIND_BOXX_PORT || "5194";
const coachPort = process.env.SMASH_GRIND_COACH_PORT || "5195";
const mediaProxy = {
  "/api/vods": {
    target: `http://127.0.0.1:${vodsPort}`,
    timeout: 0,
    proxyTimeout: 0,
  },
  "/api/framedata": {
    target: `http://127.0.0.1:${framedataPort}`,
  },
  "/api/boxx": {
    target: `http://127.0.0.1:${boxxPort}`,
    timeout: 0,
    proxyTimeout: 0,
  },
  "/api/coach": {
    target: `http://127.0.0.1:${coachPort}`,
    timeout: 0,
    proxyTimeout: 0,
  },
  "/api": {
    target: `http://127.0.0.1:${mediaPort}`,
    timeout: 0,
    proxyTimeout: 0,
  },
};

export default defineConfig({
  plugins: [react(), listenIpv6Loopback()],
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
