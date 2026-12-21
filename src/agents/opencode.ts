import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { SLASH_COMMAND_MARKER, type Agent, type AgentRead } from "../agent-types.ts";
import { SwitchyardError } from "../errors.ts";
import { setTopLevelString } from "../json-edit.ts";
import { opencodeSessions } from "./opencode-sessions.ts";

/**
 * OpenCode: ~/.config/opencode/opencode.json (JSON, not TOML).
 * The model is the top-level "model" key, a "provider/model" string.
 */
export const agent: Agent = {
  name: "opencode",
  aliases: ["oc"],
  processNames: ["opencode"],

  sessions: opencodeSessions,

  slashCommandPath(home: string): string {
    return join(home, ".config", "opencode", "commands", "sw.md");
  },

  slashCommandText(): string {
    return [
      "---",
      "description: Show or switch the model of every coding agent (Switchyard)",
      "---",
      SLASH_COMMAND_MARKER,
      "!`sw $ARGUMENTS`",
      "",
      "Show the output above to the user exactly as printed. Run nothing else.",
      "",
    ].join("\n");
  },

  configPath(home: string): string {
    return join(home, ".config", "opencode", "opencode.json");
  },

  async read(home: string): Promise<AgentRead> {
    const path = this.configPath(home);
    let raw: string;
    try {
      raw = await readFile(path, "utf8");
    } catch {
      return {
        installed: false,
        recognized: false,
        model: null,
        provider: null,
        keySource: null,
        nexusRouted: false,
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        installed: true,
        recognized: false,
        model: null,
        provider: null,
        keySource: null,
        nexusRouted: false,
      };
    }

    if (!isRecord(parsed)) {
      return {
        installed: true,
        recognized: false,
        model: null,
        provider: null,
        keySource: null,
        nexusRouted: false,
      };
    }

    const model = typeof parsed.model === "string" ? parsed.model : null;
    const provider = model && model.includes("/") ? model.slice(0, model.indexOf("/")) : null;

    const providerV1 = isRecord(parsed.provider) ? parsed.provider : {};
    const providerV2 = isRecord(parsed.providers) ? parsed.providers : {};
    const nexusProviderIds = [
      ...Object.keys(providerV1),
      ...Object.keys(providerV2),
    ].filter((id) => id.startsWith("nexus-"));
    const nexusRouted = nexusProviderIds.length > 0 || (provider !== null && provider.startsWith("nexus-"));

    let keySource = "none";
    if (provider) {
      const entry = isRecord(providerV1[provider])
        ? providerV1[provider]
        : isRecord(providerV2[provider])
          ? providerV2[provider]
          : null;
      const options = entry && isRecord(entry.options) ? entry.options : null;
      const settings = entry && isRecord(entry.settings) ? entry.settings : null;
      const apiKey = options?.apiKey ?? settings?.apiKey;
      if (typeof apiKey === "string" && apiKey.length > 0) {
        const envRef = apiKey.match(/^\{env:([^}]+)\}$/);
        if (envRef) {
          keySource = `env ${envRef[1]}`;
        } else if (options?.apiKey === apiKey) {
          keySource = `opencode.json provider.${provider}.options.apiKey`;
        } else {
          keySource = `opencode.json providers.${provider}.settings.apiKey`;
        }
      }
    }

    return {
      installed: true,
      recognized: model !== null,
      model,
      provider,
      keySource,
      nexusRouted,
    };
  },

  setModel(raw: string, model: string): string {
    if (!/^[^/\s]+\/\S+$/.test(model)) {
      throw new SwitchyardError(
        `OpenCode needs a provider/model name, not "${model}"; run sw oc to pick from the list. Nothing was written`,
      );
    }
    return setTopLevelString(raw, "model", model);
  },

  listModels(raw: string): string[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
    if (!isRecord(parsed)) return [];
    const out = new Set<string>();
    if (typeof parsed.model === "string") out.add(parsed.model);
    for (const bag of [parsed.provider, parsed.providers]) {
      if (!isRecord(bag)) continue;
      for (const [providerId, entry] of Object.entries(bag)) {
        if (!isRecord(entry) || !isRecord(entry.models)) continue;
        for (const modelId of Object.keys(entry.models)) {
          out.add(`${providerId}/${modelId}`);
        }
      }
    }
    return [...out];
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
