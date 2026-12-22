import { describeOpenCodeGlobalInstall, installGlobalOpenCode } from "./src/config/opencode-install";

// Thin compatibility wrapper: the unified installer lives in install.ts.
async function main() {
  console.log("⚙️ raggai OpenCode registration (MCP + skill)\n");
  try {
    const result = installGlobalOpenCode();
    for (const line of describeOpenCodeGlobalInstall(result)) console.log(`✅ ${line}`);
    console.log("\n🎉 Registration complete.");
  } catch (error) {
    console.error(`❌ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("❌", error);
  process.exit(1);
});
