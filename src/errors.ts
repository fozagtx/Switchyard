/** Errors that should reach the user as a clean message and a non-zero exit. */
export class SwitchyardError extends Error {
  constructor(message: string, readonly exitCode = 1) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnknownAgentError extends SwitchyardError {}

export class NotInstalledError extends SwitchyardError {}

export class UnrecognizedConfigError extends SwitchyardError {}

export class PermissionProblemError extends SwitchyardError {}

export class LockHeldError extends SwitchyardError {}

export class SnapshotNotFoundError extends SwitchyardError {}
