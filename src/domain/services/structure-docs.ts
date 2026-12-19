import * as fs from "fs";
import * as path from "path";
import { getDomainDir } from "../../config/raggai-paths.ts";

export interface GenerateStructureOptions {
  domain: string;
  manifest: Record<string, string>;
  outDir?: string;
  projectDir?: string;
}

function isMarkdown(p: string) {
  return /\.(md|mdx|markdown)$/i.test(p);
}

function extractHeadings(content: string): { level: number; text: string }[] {
  const out: { level: number; text: string }[] = [];
  let inFence = false;
  for (const line of content.split("\n")) {
    const t = line.trim();
    if (/^(```|~~~)/.test(t)) { inFence = !inFence; continue; }
    if (inFence) continue;
    const m = t.match(/^(#{1,6})\s+(.+)$/);
    if (m) out.push({ level: m[1].length, text: m[2].trim() });
  }
  return out;
}

function renderTree(paths: string[]): string {
  const root: any = {};
  for (const p of paths) {
    const segs = p.split("/").filter(Boolean);
    let cur = root;
    for (const seg of segs) {
      if (!cur[seg]) cur[seg] = {};
      cur = cur[seg];
    }
  }
  const lines: string[] = [];
  const walk = (node: any, prefix: string, name: string) => {
    if (name) lines.push(prefix + name + (Object.keys(node).length ? "/" : ""));
    const keys = Object.keys(node).sort();
    keys.forEach((k, i) => {
      const isLast = i === keys.length - 1;
      const childPrefix = name ? prefix + (isLast ? "  " : "│ ") : "";
      walk(node[k], childPrefix, k);
    });
  };
  const topKeys = Object.keys(root).sort();
  topKeys.forEach((k, i) => {
    const isLast = i === topKeys.length - 1;
    walk(root[k], "", k);
  });
  return lines.join("\n");
}

export function generateStructureDocs(opts: GenerateStructureOptions): { structurePath: string; architecturePath: string } {
  const outDir = opts.outDir || getDomainDir(opts.domain);
  fs.mkdirSync(outDir, { recursive: true });
  const base = opts.projectDir ? (opts.projectDir.endsWith("/") ? opts.projectDir : opts.projectDir + "/") : "";
  const rel = (p: string) => (base && p.startsWith(base) ? p.slice(base.length) : p);
  const absFiles = Object.keys(opts.manifest).sort();
  const files = absFiles.map(rel).sort();
  const mdFiles = absFiles.filter(isMarkdown);

  // STRUCTURE.md
  const structLines: string[] = [];
  structLines.push(`# Structure — ${opts.domain}`);
  structLines.push("");
  structLines.push("## File tree");
  structLines.push("```");
  structLines.push(renderTree(files));
  structLines.push("```");
  structLines.push("");
  structLines.push("## Document outlines");
  for (const f of mdFiles) {
    let content = "";
    try { content = fs.readFileSync(f, "utf-8"); } catch { content = ""; }
    const headings = extractHeadings(content);
    structLines.push(`### ${path.basename(f)}`);
    structLines.push(`Path: \`${rel(f)}\``);
    if (headings.length === 0) {
      structLines.push("_No headings._");
    } else {
      for (const h of headings) {
        structLines.push(`${"  ".repeat(Math.max(0, h.level - 1))}- ${h.text}`);
      }
    }
    structLines.push("");
  }
  const structurePath = path.join(outDir, "STRUCTURE.md");
  fs.writeFileSync(structurePath, structLines.join("\n"), "utf-8");

  // ARCHITECTURE.md
  const archLines: string[] = [];
  archLines.push(`# Architecture — ${opts.domain}`);
  archLines.push("");
  archLines.push("## Files by directory");
  const byDir: Record<string, string[]> = {};
  for (const f of files) {
    const d = path.dirname(f);
    if (!byDir[d]) byDir[d] = [];
    byDir[d].push(path.basename(f));
  }
  const dirs = Object.keys(byDir).sort();
  for (const d of dirs) {
    archLines.push(`- \`${d}\` (${byDir[d].length} files)`);
  }
  archLines.push("");
  archLines.push("## Markdown documents");
  archLines.push(`- Count: ${mdFiles.length}`);
  archLines.push("");
  archLines.push("## Code files");
  const codeFiles = files.filter((f) => !isMarkdown(f));
  archLines.push(`- Count: ${codeFiles.length}`);
  archLines.push("");
  archLines.push("_Dependency and layer details are available in the knowledge graph (method: import, structure, architecture)._");
  const architecturePath = path.join(outDir, "ARCHITECTURE.md");
  fs.writeFileSync(architecturePath, archLines.join("\n"), "utf-8");

  return { structurePath, architecturePath };
}