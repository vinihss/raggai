import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';
import { describeOpenCodeGlobalInstall, installGlobalOpenCode } from "./src/config/opencode-install";

const PROJECT_DIR = path.resolve('.');
const DATA_DIR = path.join(PROJECT_DIR, 'data');

const SKIP_PATH = process.argv.includes('--no-path');
const FORCE = process.argv.includes('--force');
const SKIP_OPENCODE = process.argv.includes('--no-opencode');

function run(cmd: string, args: string[]): Promise<number> {
  return new Promise((res) => {
    const p = spawn(cmd, args, { cwd: PROJECT_DIR, stdio: 'inherit' });
    p.on('close', (code) => res(code ?? 0));
  });
}

function linkRaggaiOnPath(): void {
  const source = path.join(PROJECT_DIR, 'bin', 'raggai');
  if (!fs.existsSync(source)) {
    console.error('❌ bin/raggai not found:', source);
    process.exit(1);
  }
  const binDir = process.env.RAGGAI_BIN_DIR
    || process.env.XDG_BIN_HOME
    || path.join(os.homedir(), '.local', 'bin');
  const dest = path.join(binDir, 'raggai');
  fs.mkdirSync(binDir, { recursive: true });

  let existing: fs.Stats | null = null;
  try { existing = fs.lstatSync(dest); } catch { existing = null; }

  if (existing) {
    const ours = existing.isSymbolicLink() && (() => {
      try { return fs.realpathSync(dest) === fs.realpathSync(source); } catch { return false; }
    })();
    if (ours) {
      console.log('[3] PATH: raggai já aponta para esta instalação:', dest);
    } else if (FORCE) {
      fs.rmSync(dest, { force: true, recursive: existing.isDirectory() });
      fs.symlinkSync(source, dest);
      console.log('[3] PATH: substituiu arquivo existente (--force):', dest);
    } else {
      console.error(`❌ ${dest} já existe e não aponta para esta instalação.`);
      console.error('   Use --force para substituir, ou ajuste RAGGAI_BIN_DIR/XDG_BIN_HOME.');
      process.exit(1);
    }
  } else {
    fs.symlinkSync(source, dest);
    console.log('[3] PATH: symlink criado:', dest, '->', source);
  }

  const pathEntries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  if (!pathEntries.includes(binDir)) {
    console.log('   ⚠️  ' + binDir + ' não está no PATH. Adicione ao seu shell profile:');
    console.log('       export PATH="' + binDir + ':$PATH"');
  }
}

async function main() {
  console.log("⚙️ Instalação raggai (MCP + skill + CLI)\n");

  console.log("[1] Criando pastas de dados locais...");
  fs.mkdirSync(DATA_DIR, { recursive: true });

  console.log("[2] bun install...");
  const installCode = await run('bun', ['install']);
  if (installCode !== 0) { console.error("❌ Falha install"); process.exit(1); }

  if (SKIP_PATH) {
    console.log("[3] PATH: pulado (--no-path)");
  } else {
    linkRaggaiOnPath();
  }

  if (SKIP_OPENCODE) {
    console.log("[4] OpenCode: pulado (--no-opencode)");
  } else {
    console.log("[4] Registrando MCP + skill no OpenCode (global)...");
    const result = installGlobalOpenCode();
    for (const line of describeOpenCodeGlobalInstall(result)) console.log(`   - ${line}`);
  }

  console.log("\n✅ Feito.");
  console.log("📋 Próximos passos:");
  console.log("  - Valide:  raggai doctor");
  console.log("  - Em um projeto:  raggai init opencode");
  console.log("  - Servidor MCP (stdio): bun run src/mcp.ts");
}

main().catch((e) => { console.error(e); process.exit(1); });
