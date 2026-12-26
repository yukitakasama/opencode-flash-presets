import { build } from 'esbuild';
import { chmod, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
const root = process.cwd();
await rm(path.join(root, 'dist'), { recursive: true, force: true });
await mkdir(path.join(root, 'dist'), { recursive: true });
const external = ['@opencode/plugin', '@opencode/plugin/*', '@opentui/*', 'solid-js', 'solid-js/*', 'jsonc-parser'];
for (const [entry, out] of [['src/server/index.ts','dist/server.js'],['src/rpc.ts','dist/rpc.js'],['src/tui/index.tsx','dist/tui.js'],['src/cli/config.ts','dist/cli-config.js'],['src/test-api.ts','dist/internal.js']]) {
  await build({ entryPoints: [path.join(root, entry)], outfile: path.join(root, out), bundle: true, platform: 'node', format: 'esm', target: 'node22', external, sourcemap: true, jsx: 'automatic', jsxImportSource: '@opentui/solid', logLevel: 'info' });
}
await chmod(path.join(root, 'dist/cli-config.js'), 0o755);