import { describe, expect, test } from "bun:test";
import { raggaiTool } from "./tool-exports";

describe("raggaiTool validation", () => {
  test("rejects missing required string", async () => {
    const t = raggaiTool({
      name: "x",
      description: "d",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      execute: async () => ({ ok: true }),
    }) as any;
    await expect(t.execute({})).rejects.toThrow(/query/);
  });

  test("rejects wrong type", async () => {
    const t = raggaiTool({
      name: "x",
      description: "d",
      inputSchema: { type: "object", properties: { limit: { type: "number" } } },
      execute: async () => ({ ok: true }),
    }) as any;
    await expect(t.execute({ limit: "4" })).rejects.toThrow(/number/);
  });
});
