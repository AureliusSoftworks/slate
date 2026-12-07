import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";

mkdirSync(new URL("../data", import.meta.url), { recursive: true });

const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1" };
const api = spawn("node", ["apps/api/dist/server.js"], { stdio: "inherit", env });
const web = spawn("npm", ["run", "start", "-w", "@slate/web"], { stdio: "inherit", env });
const stop = () => {
  api.kill("SIGINT");
  web.kill("SIGINT");
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
