import type { RunningProcess } from "./running.ts";

/**
 * Every agent is described the same way once it has been read.
 * A per-agent module fills this in; nothing outside the module needs to know
 * that agent's file format. Adding a third agent means one new module in
 * src/agents/ and no change anywhere else.
 */
export interface AgentRead {
  /** False when the agent's config file does not exist. */
  installed: boolean;
  /** False when the config exists but Switchyard cannot read a model out of it. */
  recognized: boolean;
  model: string | null;
  provider: string | null;
  /** Where the agent's key comes from, by location only. Never a key value. */
  keySource: string | null;
  nexusRouted: boolean;
}

/** One running session of an agent, read from the agent's own session records. */
export interface SessionInfo {
  pid: number;
  folder: string | null;
  /** "busy" while it works on a turn, "idle" while it waits for input, null when unknown. */
  state: "busy" | "idle" | null;
  /** The model this session last answered with. A config change does not alter it. */
  modelInUse: string | null;
  /** Null when session records could not be read. Never fake a zero. */
  subagentsRunning: number | null;
  subagentsTotal: number | null;
  /** True when metadata was inferred from the working folder, not a process-linked record. */
  inferred?: boolean;
}

export interface Agent {
  /** Command name, e.g. "claude". */
  name: string;
  /** Short names that also select this agent, e.g. "cc". */
  aliases: string[];
  /** Process names that mean this agent is running. */
  processNames: string[];
  /** Absolute path to this agent's config file for a given home directory. */
  configPath(home: string): string;
  /** Read the agent's config from disk without modifying it. */
  read(home: string): Promise<AgentRead>;
  /**
   * Return the new file text with `model` written into it. Pure: no disk I/O.
   * Throws UnrecognizedConfigError when the layout is not one Switchyard knows.
   */
  setModel(raw: string, model: string): string;
  /**
   * Model names this agent's config already mentions (current model plus any
   * models declared in the config), for the interactive `use <agent>` picker.
   * Returns [] when the config cannot be read.
   */
  listModels(raw: string): string[];
  /**
   * Describe each running session. `processes` holds one process per session,
   * with cwd filled in. Read-only: never writes the agent's files.
   */
  sessions(home: string, processes: RunningProcess[]): Promise<SessionInfo[]>;
  /** Where `sw setup` installs this agent's /sw slash command. */
  slashCommandPath(home: string): string;
  /** Contents of this agent's /sw slash command file. */
  slashCommandText(): string;
}

/** Marker written into every slash command file `sw setup` installs. */
export const SLASH_COMMAND_MARKER = "<!-- installed by switchyard: sw setup -->";
