/**
 * MCP-safe logger: stdout is reserved for JSON-RPC transport.
 * ALL output goes to stderr.
 */
function write(level: "INFO" | "WARN" | "ERROR", args: unknown[]) {
  const line = args
    .map((a) => {
      if (typeof a === "string") return a;
      try { return JSON.stringify(a); } catch { return String(a); }
    })
    .join(" ");
  console.error(`[raggai][${level}] ${line}`);
}

export const log = {
  info: (...args: unknown[]) => write("INFO", args),
  warn: (...args: unknown[]) => write("WARN", args),
  error: (...args: unknown[]) => write("ERROR", args),
};
