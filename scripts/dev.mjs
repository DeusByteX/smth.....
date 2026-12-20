import { spawn } from 'node:child_process';
import { createServer } from 'vite';

const server = await createServer();
await server.listen();
server.printUrls();

const buildProc = spawn('node', ['scripts/build-electron.mjs'], { stdio: 'inherit', shell: true });
await new Promise((resolve, reject) => {
  buildProc.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build-electron exited ${code}`))));
});

const electronProc = spawn('npx', ['electron', '.'], {
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, VITE_DEV_SERVER_URL: 'http://localhost:5173' },
});

electronProc.on('exit', () => {
  server.close();
  process.exit(0);
});
