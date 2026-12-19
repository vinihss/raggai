import * as fs from 'fs';
import * as path from 'path';
import { getRaggaiHome, getDomainDir, loadDomainsRegistry } from './raggai-paths';

export interface VersionEntry {
  id: string;
  timestamp: string;
  description: string;
  domains: string[];
  note?: string;
}

export interface VersionManifest {
  versions: VersionEntry[];
  lastCleaned: string;
}

function versionsDir() { return path.join(getRaggaiHome(), 'versions'); }
function manifestPath() { return path.join(versionsDir(), 'manifest.json'); }
function ensureDir() { fs.mkdirSync(versionsDir(), { recursive: true }); }

function readManifest(): VersionManifest {
  ensureDir();
  if (fs.existsSync(manifestPath())) {
    try { return JSON.parse(fs.readFileSync(manifestPath(), "utf-8")); } catch {}
  }
  const m: VersionManifest = { versions: [], lastCleaned: new Date().toISOString() };
  fs.writeFileSync(manifestPath(), JSON.stringify(m, null, 2));
  return m;
}

function writeManifest(manifest: VersionManifest) {
  ensureDir();
  fs.writeFileSync(manifestPath(), JSON.stringify(manifest, null, 2));
}

function resolveDomains(domains?: string[]): string[] {
  const names = (domains && domains.length ? domains : Object.keys(loadDomainsRegistry().domains || {}))
    .map(s => s.trim()).filter(Boolean);
  return [...new Set(names)];
}

export function addSnapshot(description: string, domains?: string[]): string {
  const manifest = readManifest();
  const newId = `v${manifest.versions.length + 1}`;
  const selected = resolveDomains(domains);
  const entry: VersionEntry = {
    id: newId,
    timestamp: new Date().toISOString(),
    description: description || `Automatic snapshot at ${new Date().toLocaleString()}`,
    domains: selected,
    note: description,
  };
  const targetDir = path.join(versionsDir(), newId);
  fs.mkdirSync(targetDir, { recursive: true });
  for (const d of selected) {
    const src = getDomainDir(d);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(targetDir, 'domains', d);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true, force: true });
  }
  // Legacy fallback: if no domain dirs existed but old ./data/layers exists, capture it.
  const legacy = path.resolve('./data/layers');
  if (selected.length === 0 && fs.existsSync(legacy)) {
    fs.cpSync(legacy, path.join(targetDir, 'layers'), { recursive: true, force: true });
  }
  manifest.versions.push(entry);
  if (manifest.versions.length > 20) {
    const removed = manifest.versions.shift();
    if (removed) {
      const oldDir = path.join(versionsDir(), removed.id);
      if (fs.existsSync(oldDir)) fs.rmSync(oldDir, { recursive: true, force: true });
    }
  }
  writeManifest(manifest);
  return newId;
}

export function listVersions(): VersionEntry[] { return readManifest().versions; }
export function getVersion(id: string): VersionEntry | null { return readManifest().versions.find(v => v.id === id) || null; }
export function getVersionsDir() { return versionsDir(); }

export function resetToSnapshot(versionId: string, domains?: string[]): { ok: boolean; restored: string[]; error?: string } {
  const version = getVersion(versionId);
  if (!version) return { ok: false, restored: [], error: `Version ${versionId} not found.` };
  const versionDir = path.join(versionsDir(), versionId);
  if (!fs.existsSync(versionDir)) return { ok: false, restored: [], error: `Snapshot data for ${versionId} not found.` };

  const selected = resolveDomains(domains && domains.length ? domains : version.domains);
  const restored: string[] = [];
  for (const d of selected) {
    const src = path.join(versionDir, 'domains', d);
    if (!fs.existsSync(src)) continue;
    const dst = getDomainDir(d);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    // Replace domain dir contents safely.
    fs.rmSync(dst, { recursive: true, force: true });
    fs.mkdirSync(dst, { recursive: true });
    fs.cpSync(src, dst, { recursive: true, force: true });
    restored.push(d);
  }

  if (!restored.length) {
    // Legacy layout fallback
    const legacy = path.join(versionDir);
    const hasLegacyLayers = fs.existsSync(path.join(legacy, 'vector_store')) || fs.existsSync(path.join(legacy, 'graph_store.json'));
    if (hasLegacyLayers && selected.length === 1) {
      const d = selected[0];
      const dst = getDomainDir(d);
      fs.rmSync(dst, { recursive: true, force: true });
      fs.mkdirSync(dst, { recursive: true });
      fs.cpSync(legacy, dst, { recursive: true, force: true });
      restored.push(d);
    }
  }

  if (!restored.length) return { ok: false, restored, error: 'No matching domain data found in snapshot (select domain(s) explicitly).' };
  return { ok: true, restored };
}

export function removeSnapshot(versionId: string): boolean {
  const manifest = readManifest();
  const version = manifest.versions.find(v => v.id === versionId);
  if (!version) { console.error(`Version ${versionId} not found.`); return false; }
  const versionDir = path.join(versionsDir(), versionId);
  if (fs.existsSync(versionDir)) fs.rmSync(versionDir, { recursive: true, force: true });
  manifest.versions = manifest.versions.filter(v => v.id !== versionId);
  writeManifest(manifest);
  return true;
}
