#!/usr/bin/env node
const action = process.argv[2] || "favorite-status";
const bridge = process.env.FAVORITE_BRIDGE_URL || "http://127.0.0.1:4318";
const args = process.argv.slice(3);
const limitIndex = args.indexOf("--limit");
const limit = limitIndex >= 0 ? Number(args[limitIndex + 1]) : 0;
const thresholdIndex = args.indexOf("--threshold");
const threshold = thresholdIndex >= 0 ? Number(args[thresholdIndex + 1]) : undefined;
let response;
if (action === "favorite-start") {
  response = await fetch(`${bridge}/commands/start`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ limit, action: "favorite_start", ...(Number.isFinite(threshold) ? { threshold } : {}) }),
  });
} else if (action === "favorite-stop" || action === "stop") {
  response = await fetch(`${bridge}/commands/stop`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
} else if (action === "favorite-status") {
  response = await fetch(`${bridge}/favorite/status`);
} else {
  throw new Error("用法：favorite-control.mjs favorite-start [--limit N] [--threshold S] | favorite-stop | favorite-status");
}
const payload = await response.json();
if (!response.ok) throw new Error(payload.error || `bridge HTTP ${response.status}`);
console.log(JSON.stringify(payload, null, 2));
