import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";

const state = ".sites-runtime/e2e-" + randomUUID();
const cli =
  "node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js";
const config =
  "--local --config dist/server/wrangler.json --persist-to " + state;
const baseURL = "http://127.0.0.1:18741";
export default defineConfig({
  testDir: "./tests/browser",
  workers: 1,
  use: {
    baseURL,
    channel: process.env.PW_CHANNEL || undefined,
    viewport: { width: 390, height: 844 },
  },
  webServer: [
    {
      command:
        cli +
        " d1 execute DB " +
        config +
        " --file drizzle/0000_chilly_tag.sql && " +
        cli +
        " dev " +
        config +
        " --ip 127.0.0.1 --port 18741 --inspector-port 0 --var TRUST_SITES_AUTH:1",
      url: baseURL + "/api/account",
      timeout: 60000,
    },
    {
      command:
        cli +
        " dev --local --config dist/server/wrangler.json --persist-to " +
        state +
        "-guest --ip 127.0.0.1 --port 18742 --inspector-port 0",
      url: "http://127.0.0.1:18742/api/account",
      timeout: 60000,
    },
  ],
});
