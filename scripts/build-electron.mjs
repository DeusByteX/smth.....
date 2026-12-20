import esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

const sharedConfig = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: true,
  external: ['electron', 'node:sqlite', '@vscode/ripgrep'],
  alias: {
    '@shared': path.join(root, 'src/shared'),
    '@engine': path.join(root, 'src/engine'),
  },
};

await esbuild.build({
  ...sharedConfig,
  entryPoints: [path.join(root, 'src/main/index.ts')],
  outfile: path.join(root, 'dist-electron/main/index.js'),
});

await esbuild.build({
  ...sharedConfig,
  entryPoints: [path.join(root, 'src/preload/index.ts')],
  outfile: path.join(root, 'dist-electron/preload/index.js'),
});

console.log('Built Electron main & preload.');
