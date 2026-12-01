import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('hosted demo serves the web app and API from one origin', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'edu-web-'));
  mkdirSync(join(dir, 'web', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'web', 'index.html'), '<title>app</title>');
  writeFileSync(join(dir, 'web', 'assets', 'a.js'), 'export {}');
  writeFileSync(join(dir, 'secret.txt'), 'secret');
  const env = {
    ...process.env, NODE_ENV: 'production', API_HOST: '127.0.0.1', PORT: '0', WEB_DIR: join(dir, 'web'),
    RENDER_EXTERNAL_URL: 'https://demo.onrender.com', SQLITE_FILE: join(dir, 'db.sqlite'),
    BOOTSTRAP_ADMIN_USERNAME: 'admin', BOOTSTRAP_ADMIN_PASSWORD: 'demo-password-1', TELEGRAM_BOT_TOKEN: '',
  };
  delete env.API_PORT;
  delete env.APP_ORIGINS;
  const child = spawn(process.execPath, ['Back-end/index.js'], { env });
  t.after(async () => {
    if (child.exitCode === null) { child.kill(); await once(child, 'exit'); }
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  let output = '';
  const base = await new Promise((done, failed) => {
    const read = (chunk) => {
      output += chunk;
      const match = /listening on (http:\S+)/.exec(output);
      if (match) done(match[1]);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('exit', () => failed(new Error(output)));
  });

  for (const path of ['/', '/admin/students']) {
    const page = await fetch(base + path);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(await page.text(), '<title>app</title>');
  }
  const asset = await fetch(`${base}/assets/a.js`);
  assert.equal(asset.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(asset.headers.get('content-encoding'), 'gzip');
  assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  // fetch() normalizes dot segments, so send the raw path.
  const raw = await new Promise((done, failed) => {
    request(`${base}/`, { path: '/../secret.txt' }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => done(body));
    }).on('error', failed).end();
  });
  assert.equal(raw, '<title>app</title>');

  const login = (origin) => fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ username: 'admin', password: 'demo-password-1' }),
  });
  const allowed = await login('https://demo.onrender.com');
  assert.equal(allowed.status, 200);
  assert.match(allowed.headers.get('set-cookie'), /Secure/);
  assert.equal((await login('https://other.onrender.com')).status, 403);
});
