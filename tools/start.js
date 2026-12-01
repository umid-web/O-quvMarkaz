// One-step start for a fresh download: packages, .env, API and web app.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = join(root, 'Back-end', '.env');
const stop = (message) => { console.error(message); process.exit(1); };

if (Number(process.versions.node.split('.')[0]) < 24) stop(`Node.js 24 yoki yangisi kerak (sizda ${process.version}).`);

if (!existsSync(join(root, 'node_modules', 'vite', 'package.json'))) {
  console.log('Paketlar o‘rnatilmoqda (internet kerak)...');
  const result = spawnSync('npm ci', { cwd: root, stdio: 'inherit', shell: true });
  if (result.status !== 0) stop('Paketlarni o‘rnatib bo‘lmadi.');
}

if (!existsSync(envFile)) {
  const password = randomBytes(9).toString('base64url');
  const example = readFileSync(`${envFile}.example`, 'utf8');
  writeFileSync(envFile, example.replace(/^BOOTSTRAP_ADMIN_PASSWORD=.*$/m, `BOOTSTRAP_ADMIN_PASSWORD=${password}`), { mode: 0o600 });
  console.log(`\nBirinchi kirish uchun:\n  login: admin\n  parol: ${password}\nParol Back-end/.env faylida ham saqlandi.\n`);
}

// Lets the installed Windows app start the server from this folder.
if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
  const dir = join(process.env.LOCALAPPDATA, 'UmidjonOquvMarkaz');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'server_dir.txt'), root.split(sep).join('/').replace(/[/]$/, ''));
}

if (process.argv.includes('--setup-only')) process.exit(0);

process.loadEnvFile(envFile);
// Phones reach this server over Wi-Fi, so it must not listen on loopback only.
process.env.API_HOST = '0.0.0.0';
const port = Number(process.env.API_PORT || 3001);

if (process.platform === 'win32' && spawnSync('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=EduControlAPI']).status !== 0) {
  console.log('Telefonlar ulanishi uchun Windows firewall ruxsati so‘raladi. "Ha" ni bosing.');
  const rule = `advfirewall firewall add rule name=EduControlAPI dir=in action=allow protocol=TCP localport=${port} remoteip=localsubnet profile=any`;
  const result = spawnSync('powershell', ['-NoProfile', '-Command', `Start-Process netsh -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '${rule}'`]);
  if (result.status !== 0) console.log('Firewall ruxsati berilmadi: APK ulana olmasligi mumkin.');
}
const alive = (host = '127.0.0.1') => fetch(`http://${host}:${port}/api/health`, { signal: AbortSignal.timeout(1000) })
  .then(async (response) => response.ok && (await response.json()).status === 'ok').catch(() => false);

let api;
if (await alive()) console.log('Server allaqachon ishlayapti.');
else {
  api = spawn(process.execPath, ['Back-end/index.js'], { cwd: root, stdio: 'inherit' });
  for (let i = 0; i < 40 && api.exitCode === null && !(await alive()); i += 1) await new Promise((done) => { setTimeout(done, 500); });
  if (!(await alive())) { api.kill(); stop('Server ishga tushmadi. Yuqoridagi xabarni o‘qing.'); }
}

for (const { address, family, internal } of Object.values(networkInterfaces()).flat()) {
  if (family !== 'IPv4' || internal || address.startsWith('169.254.')) continue;
  if (await alive(address)) console.log(`Telefon uchun server manzili: http://${address}:${port}`);
  else console.log(`${address} da server ochilmadi. Eski serverni to‘xtatib, start.bat ni qayta oching.`);
}

const web = spawn(process.execPath, ['Front-end/dev-server.js'], { cwd: root, stdio: 'inherit' });
web.on('exit', (code) => {
  // When Vite was already open it exits at once; the API must stay up.
  if (code === 0 && api) return;
  api?.kill();
  process.exitCode = code ?? 1;
});
