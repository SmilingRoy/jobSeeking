#!/usr/bin/env node
/**
 * Build the static GitHub Pages bundle.
 *
 * Prefers the local Vite binary from node_modules so the build works even when
 * pnpm is not on PATH (CI, fresh shells, GUI-launched processes). Falls back to
 * `pnpm exec vite` only when the local binary is unavailable.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const viteBin = join(process.cwd(), "node_modules", ".bin", "vite");
const viteArgs = ["build", "--config", "vite.github-pages.config.ts"];

const hasLocalVite = existsSync(viteBin);
const command = hasLocalVite ? viteBin : "pnpm";
const args = hasLocalVite ? viteArgs : ["exec", "vite", ...viteArgs];

const child = spawn(command, args, {
  stdio: "inherit",
  cwd: process.cwd(),
  env: process.env,
});

child.on("error", (error) => {
  console.error(`无法启动构建（${command}）：${error.message}`);
  console.error("请先运行 pnpm install，或确认 node_modules/.bin/vite 存在。");
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
