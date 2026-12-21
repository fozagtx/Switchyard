import { readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { Agent } from "./agent-types.ts";

/**
 * Agent registry. Every module in src/agents/ that exports `agent` is picked
 * up automatically, so adding a third agent is one new file and nothing else.
 */
export async function loadAgents(): Promise<Agent[]> {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "agents");
  const files = (await readdir(dir))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts") && !f.endsWith(".test.ts"))
    .sort();
  const agents: Agent[] = [];
  for (const file of files) {
    const mod = (await import(pathToFileURL(join(dir, file)).href)) as { agent?: Agent };
    if (mod.agent && typeof mod.agent.name === "string") agents.push(mod.agent);
  }
  return agents;
}

/**
 * Find an agent by its name, one of its aliases ("cc", "oc"), or a prefix of
 * its name that matches exactly one agent ("o" for opencode).
 */
export async function findAgent(name: string): Promise<{ agent: Agent | null; agents: Agent[] }> {
  const agents = await loadAgents();
  return { agent: resolveAgent(agents, name), agents };
}

export function resolveAgent(agents: Agent[], input: string): Agent | null {
  const key = input.toLowerCase();
  if (key.length === 0) return null;
  const exact = agents.find((a) => a.name === key || a.aliases.includes(key));
  if (exact) return exact;
  const byPrefix = agents.filter((a) => a.name.startsWith(key));
  return byPrefix.length === 1 ? byPrefix[0] : null;
}

/** "claude (cc), opencode (oc)" for error messages. */
export function describeAgents(agents: Agent[]): string {
  return agents
    .map((a) => (a.aliases.length > 0 ? `${a.name} (${a.aliases[0]})` : a.name))
    .join(", ");
}
