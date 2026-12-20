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

export async function findAgent(name: string): Promise<{ agent: Agent | null; agents: Agent[] }> {
  const agents = await loadAgents();
  return { agent: agents.find((a) => a.name === name) ?? null, agents };
}
