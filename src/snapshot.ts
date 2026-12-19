#!/usr/bin/env bun
import { addSnapshot, listVersions, resetToSnapshot, removeSnapshot } from './config/versions';

const arg = process.argv[2];

switch (arg) {
  case '--list': {
    console.log('=== Histórico de Snapshots ===');
    const versions = listVersions();
    if (versions.length === 0) console.log('Nenhum snapshot encontrado.');
    else versions.forEach((v) => {
      console.log(`\n${v.id}: ${v.description}`);
      console.log(`   Data: ${v.timestamp}`);
      console.log(`   Domains: ${(v.domains || []).join(', ') || '(none)'}`);
    });
    break;
  }
  case '--remove': {
    const removeId = process.argv[3];
    if (!removeId) { console.error('Usage: bun snapshot.ts --remove <versionId>'); process.exit(1); }
    console.log(removeSnapshot(removeId) ? `✅ ${removeId} removido.` : `❌ Falha ao remover ${removeId}.`);
    break;
  }
  case '--rollback': {
    const rollbackId = process.argv[3];
    if (!rollbackId) { console.error('Usage: bun snapshot.ts --rollback <versionId> [--domains a,b] [--confirm]'); process.exit(1); }
    const domainsArg = process.argv.find(a => a.startsWith('--domains='))?.split('=')[1] || (process.argv.includes('--domains') ? process.argv[process.argv.indexOf('--domains') + 1] : undefined);
    const domains = domainsArg ? domainsArg.split(',').map(s=>s.trim()).filter(Boolean) : undefined;
    const confirm = process.argv.includes('--confirm');
    if (!confirm) { console.error('Rollback requer --confirm (sobrescreve dados do domínio).'); process.exit(1); }
    const r = resetToSnapshot(rollbackId, domains);
    if (r.ok) console.log(`✅ Rollback aplicado: ${r.restored.join(', ')}`);
    else { console.error(`❌ ${r.error}`); process.exit(1); }
    break;
  }
  default: {
    const description = process.argv.slice(2).join(' ') || 'Snapshot automático';
    const domainsArg = process.argv.find(a => a.startsWith('--domains='))?.split('=')[1] || (process.argv.includes('--domains') ? process.argv[process.argv.indexOf('--domains') + 1] : undefined);
    const domains = domainsArg ? domainsArg.split(',').map(s=>s.trim()).filter(Boolean) : undefined;
    const versionId = addSnapshot(description, domains);
    console.log(`✅ Snapshot ${versionId} criado.`);
    console.log(`   Descrição: ${description}`);
    console.log(`   Domains: ${(domains || ['(all registered)']).join(', ')}`);
    break;
  }
}
