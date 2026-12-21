import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { SLASH_COMMAND_MARKER, type Agent, type AgentRead } from "../agent-types.ts";
import { setTopLevelString } from "../json-edit.ts";
import { claudeSessions } from "./claude-sessions.ts";
import { hasNexusSnapshot } from "../nexus.ts";

/**
 * Claude Code: ~/.claude/settings.json (JSON).
 * The model is the top-level "model" key. Discovery showed this is the file
 * Nexus rewrites and snapshots, not ~/.claude.json (see docs/discovery.md).
 */
export const agent: Agent = {
  name: "claude",
  aliases: ["cc", "claude-code"],
  processNames: ["claude"],

  sessions: claudeSessions,

  slashCommandPath(home: string): string {
    return join(home, ".claude", "commands", "sw.md");
  },

  slashCommandText(): string {
    return [
      "---",
      "description: Show or switch the model of every coding agent (Switchyard)",
      'argument-hint: "[agent] [model]"',
      "allowed-tools: Bash(sw *)",
      "disable-model-invocation: true",
      "---",
      SLASH_COMMAND_MARKER,
      "!`sw $ARGUMENTS`",
      "",
      "Show the output above to the user exactly as printed. Run nothing else.",
      "",
    ].join("\n");
  },

  configPath(home: string): string {
    return join(home, ".claude", "settings.json");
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

    const env = isRecord(parsed.env) ? parsed.env : {};
    const baseUrl = typeof env.ANTHROPIC_BASE_URL === "string" ? env.ANTHROPIC_BASE_URL : "";
    let host = "";
    try {
      host = baseUrl ? new URL(baseUrl).hostname : "";
    } catch {
      host = "";
    }
    const fireworksBase = host === "api.fireworks.ai";

    const headers = typeof env.ANTHROPIC_CUSTOM_HEADERS === "string" ? env.ANTHROPIC_CUSTOM_HEADERS : "";
    const pluginDirs = typeof env.CLAUDE_CODE_PLUGIN_DIRS === "string" ? env.CLAUDE_CODE_PLUGIN_DIRS : "";
    const modelPicker = isRecord(parsed.modelPicker) ? parsed.modelPicker : {};

    const managed =
      (await hasNexusSnapshot(home, "claude")) ||
      modelPicker.fireconnectManaged === true ||
      /x-fireworks-api-key/i.test(headers) ||
      pluginDirs.includes("/.nexus/") ||
      env.ANTHROPIC_API_KEY === "fireconnect";
    const nexusRouted = fireworksBase && managed;

    const provider = fireworksBase ? "fireworks" : host || "anthropic";

    let keySource: string;
    if (/x-fireworks-api-key/i.test(headers)) {
      keySource = "settings.json env (X-Fireworks-Api-Key)";
    } else if (typeof env.ANTHROPIC_API_KEY === "string" && env.ANTHROPIC_API_KEY.length > 0) {
      keySource = "settings.json env (ANTHROPIC_API_KEY)";
    } else {
      keySource = "Claude Code login";
    }

    const model = typeof parsed.model === "string" ? parsed.model : null;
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
    const picker = isRecord(parsed.modelPicker) ? parsed.modelPicker : {};
    if (Array.isArray(picker.options)) {
      for (const opt of picker.options) {
        if (isRecord(opt) && typeof opt.model === "string") out.add(opt.model);
      }
    }
    return [...out];
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
