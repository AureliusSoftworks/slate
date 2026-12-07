import { spawn, execSync } from "node:child_process";
import { mkdirSync } from "node:fs";

mkdirSync(new URL("../data", import.meta.url), { recursive: true });
execSync("npm run build -w @slate/shared && npm run build -w @slate/api", {
  stdio: "inherit",
});

const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
const api = spawn("node", ["apps/api/dist/server.js"], { stdio: "inherit", env });
const web = spawn("npm", ["run", "dev", "-w", "@slate/web"], { stdio: "inherit", env });

function stop() {
  api.kill("SIGINT");
  web.kill("SIGINT");
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
