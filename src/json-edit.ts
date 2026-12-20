import { UnrecognizedConfigError } from "./errors.ts";

/**
 * Replace the value of a top-level string key in a JSON document by editing
 * only the byte span of that value. Every other byte of the document is kept
 * exactly as it was: indentation, key order, unicode escapes, trailing newline.
 *
 * If the key is absent, it is inserted before the root object's closing brace.
 * The result is always re-parsed before being returned, so a caller can never
 * receive text that is not valid JSON.
 */
export function setTopLevelString(raw: string, key: string, value: string): string {
  const encodedValue = JSON.stringify(value);
  const span = findTopLevelStringValueSpan(raw, key);

  if (span) {
    if (!span.isString) {
      throw new UnrecognizedConfigError(
        `top-level "${key}" is not a string, so Switchyard does not recognise this config`,
      );
    }
    const next = raw.slice(0, span.start) + encodedValue + raw.slice(span.end);
    assertValidJson(next, key);
    return next;
  }

  const next = insertTopLevelKey(raw, key, encodedValue);
  assertValidJson(next, key);
  return next;
}

interface ValueSpan {
  start: number;
  end: number;
  isString: boolean;
}

/** Walk the raw text with a string-aware depth counter and locate `key` at depth 1. */
function findTopLevelStringValueSpan(raw: string, key: string): ValueSpan | null {
  const n = raw.length;
  let i = 0;

  const skipWs = () => {
    while (i < n && isWhitespace(raw[i])) i++;
  };

  skipWs();
  if (raw[i] !== "{") {
    throw new UnrecognizedConfigError("config root is not a JSON object");
  }
  i++;

  while (i < n) {
    skipWs();
    if (i >= n) break;
    const ch = raw[i];
    if (ch === "}") return null;
    if (ch === ",") {
      i++;
      continue;
    }
    if (ch !== '"') {
      throw new UnrecognizedConfigError("config is not a recognised JSON object layout");
    }

    const keyStart = i;
    const keyEnd = scanString(raw, i);
    if (keyEnd < 0) throw new UnrecognizedConfigError("unterminated string in config");
    let parsedKey: string;
    try {
      parsedKey = JSON.parse(raw.slice(keyStart, keyEnd)) as string;
    } catch {
      throw new UnrecognizedConfigError("invalid key string in config");
    }
    i = keyEnd;
    skipWs();
    if (raw[i] !== ":") throw new UnrecognizedConfigError("expected ':' after key in config");
    i++;
    skipWs();

    const valueStart = i;
    const value = scanValue(raw, i);
    if (!value) throw new UnrecognizedConfigError("unterminated value in config");
    i = value.end;

    if (parsedKey === key) {
      return { start: valueStart, end: value.end, isString: value.isString };
    }
  }
  return null;
}

function scanValue(raw: string, start: number): { end: number; isString: boolean } | null {
  const ch = raw[start];
  if (ch === '"') {
    const end = scanString(raw, start);
    return end < 0 ? null : { end, isString: true };
  }
  if (ch === "{" || ch === "[") {
    const end = scanContainer(raw, start);
    return end < 0 ? null : { end, isString: false };
  }
  // number, true, false, null
  let i = start;
  while (i < raw.length && !isWhitespace(raw[i]) && raw[i] !== "," && raw[i] !== "}" && raw[i] !== "]") {
    i++;
  }
  return i === start ? null : { end: i, isString: false };
}

function scanString(raw: string, start: number): number {
  let i = start + 1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === '"') return i + 1;
    i++;
  }
  return -1;
}

function scanContainer(raw: string, start: number): number {
  let depth = 0;
  let i = start;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"') {
      const end = scanString(raw, i);
      if (end < 0) return -1;
      i = end;
      continue;
    }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return -1;
}

function insertTopLevelKey(raw: string, key: string, encodedValue: string): string {
  const closeIdx = findRootCloseBrace(raw);
  if (closeIdx < 0) {
    throw new UnrecognizedConfigError("config root object is not closed; not a recognised config");
  }

  const indent = detectIndent(raw) ?? "  ";
  let before = raw.slice(0, closeIdx);
  const trailingWs = before.match(/\s*$/)?.[0] ?? "";
  const body = before.slice(0, before.length - trailingWs.length);
  const isEmpty = body.trimEnd().endsWith("{");
  const newline = raw.includes("\r\n") ? "\r\n" : "\n";
  const tail = raw.slice(closeIdx);

  if (isEmpty) {
    // "{\n}" or "{}" -> put the key on its own indented line.
    const head = body + newline + indent + JSON.stringify(key) + ": " + encodedValue + newline;
    return head + tail;
  }
  const head = body + "," + newline + indent + JSON.stringify(key) + ": " + encodedValue + trailingWs;
  return head + tail;
}

function findRootCloseBrace(raw: string): number {
  let depth = 0;
  let i = 0;
  let lastClose = -1;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"') {
      const end = scanString(raw, i);
      if (end < 0) return -1;
      i = end;
      continue;
    }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0 && ch === "}") {
        lastClose = i;
        break;
      }
    }
    i++;
  }
  return lastClose;
}

function detectIndent(raw: string): string | null {
  const match = raw.match(/\n([ \t]+)"/);
  return match ? match[1] : null;
}

function assertValidJson(text: string, key: string): void {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("root is not an object");
    }
  } catch {
    throw new UnrecognizedConfigError(`editing "${key}" would not produce valid JSON; leaving the file untouched`);
  }
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}
