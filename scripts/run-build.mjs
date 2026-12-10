#!/usr/bin/env node
/**
 * Run the production build without depending on pnpm or npm being on PATH.
 *
 * Always prefers the locally installed `node_modules/.bin/vinext`, so
 * `npm test`, CI and GUI-launched shells behave the same.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const vinextBin = join(process.cwd(), "node_modules", ".bin", "vinext");

if (!existsSync(vinextBin)) {
  console.error("未找到 node_modules/.bin/vinext，请先运行 pnpm install（或 npm install）。");
  process.exit(1);
}

const child = spawn(vinextBin, ["build"], {
  stdio: "inherit",
  cwd: process.cwd(),
  env: { ...process.env, WRANGLER_LOG_PATH: process.env.WRANGLER_LOG_PATH ?? ".wrangler/wrangler.log" },
});

child.on("error", (error) => {
  console.error(`无法启动构建：${error.message}`);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
