import { describe, expect, test } from "bun:test";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { addSnapshot, listVersions, resetToSnapshot } from "./versions";

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "raggai-ver-")); }

describe("versions (domain-scoped)", () => {
  test("snapshot and rollback a specific domain", () => {
    const home = tmp();
    const prev = process.env.RAGGAI_HOME;
    process.env.RAGGAI_HOME = home;
    try {
      const ddir = path.join(home, "domains", "d1");
      fs.mkdirSync(ddir, { recursive: true });
      fs.writeFileSync(path.join(home, "domains.toml"), `\n[domains.d1]\nname="d1"\ntype="custom"\npath="${ddir}"\n`);
      fs.writeFileSync(path.join(home, "config.toml"), `defaultDomain="d1"\n`);
      fs.writeFileSync(path.join(ddir, "graph_store.json"), JSON.stringify({ nodes:[{key:"A"}], edges:[] }));

      const id = addSnapshot("snap", ["d1"]);
      expect(listVersions().length).toBe(1);

      // mutate
      fs.writeFileSync(path.join(ddir, "graph_store.json"), JSON.stringify({ nodes:[], edges:[] }));
      const r = resetToSnapshot(id, ["d1"]);
      expect(r.ok).toBe(true);
      expect(r.restored).toContain("d1");
      const restored = JSON.parse(fs.readFileSync(path.join(ddir, "graph_store.json"), "utf-8"));
      expect(restored.nodes.length).toBe(1);
    } finally {
      if (prev === undefined) delete process.env.RAGGAI_HOME; else process.env.RAGGAI_HOME = prev;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
