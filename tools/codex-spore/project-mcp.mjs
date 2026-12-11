#!/usr/bin/env node
// Derive MCP tool names from the canonical soil:agents WIT. This script only
// projects names and signatures; it does not own identity, authorization, or
// dispatch and never creates a second tool registry.
import fs from "node:fs";

const file = process.argv[2];
const text = fs.readFileSync(file, "utf8");
const interfaces = [...text.matchAll(/interface\s+([a-zA-Z0-9_-]+)\s*\{([\s\S]*?)^\}/gm)];
const prefix = { observe: "agents", control: "agents", dispatch: "agents", metrics: "agents" };
const verb = {
  agents: "list",
  get: "get",
  transcript: "transcript",
  send: "send",
  interrupt: "interrupt",
  dispatch: "create",
  stats: "stats",
  models: "models",
};
const tools = [];
for (const [, name, body] of interfaces) {
  if (name === "cli") continue;
  for (const match of body.matchAll(/^\s*([a-zA-Z0-9_-]+)\s*:\s*func\s*\(([^)]*)\)\s*->\s*([^;]+);/gm)) {
    const [, fn, argsText, result] = match;
    tools.push({
      tool: `${prefix[name] || name}_${verb[fn] || fn.replace(/-/g, "_")}`,
      source: `soil:agents/${name}@0.1.0.${fn}`,
      arguments: argsText.trim() ? argsText.split(",").map((arg) => arg.trim().split(":")[0].trim()).filter(Boolean) : [],
      result: result.trim(),
      authority: name === "control" || name === "dispatch" ? "write" : "read",
    });
  }
}
const unique = [...new Map(tools.map((tool) => [tool.tool, tool])).values()].sort((a, b) => a.tool.localeCompare(b.tool));
process.stdout.write(`${JSON.stringify({ schema: "fpl.wit-mcp-projection@1", source: file, tools: unique }, null, 2)}\n`);
