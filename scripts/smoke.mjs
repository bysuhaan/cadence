// Run only on a new disposable local Compose instance. Creates four sample members.
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
assert.equal(process.argv[2], '--fresh-local', 'Explicitly pass --fresh-local for an empty test workspace');
const env = parseEnv(readFileSync('.env', 'utf8'));
const api = 'http://127.0.0.1:4000/api/auth/';
const call = async (route, body, headers = {}, status = 200, method = 'POST') => {
  const response = await fetch(api + route, {
    method, headers: body ? { 'Content-Type': 'application/json', ...headers } : headers,
    body: body ? JSON.stringify(body) : undefined, redirect: 'error'
  });
  assert.equal(response.status, status, route + ' returned ' + response.status);
  return response;
};
for (const path of ['/prototype', '/login', '/health']) {
  const result = await fetch('http://127.0.0.1:3000' + path);
  assert.equal(result.status, 200, path);
}
const login = await call('login', { email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD });
const owner = { cookie: login.headers.get('set-cookie').split(';')[0] };
for (const name of ['Taylor', 'Morgan', 'Sam', 'Alex']) {
  const email = name.toLowerCase() + '@example.com';
  const { inviteCode } = await (await call('invites', { email }, owner, 201)).json();
  const password = randomBytes(22).toString('hex');
  await call('register', { inviteCode, name, email, password }, {}, 201);
  await call('login', { email, password });
}
for (const deviceType of ['extension', 'tray']) {
  const { code } = await (await call('pairing-code', { deviceType }, owner)).json();
  const { deviceToken } = await (await call('pair', { code, deviceType, deviceName: 'Local test' }, {}, 201)).json();
  const device = { 'X-Device-Token': deviceToken };
  await call('me', null, device, 200, 'GET');
  await call('device', null, device, 200, 'DELETE');
  await call('me', null, device, 401, 'GET');
}
console.log('Web, API, five accounts, pairing and revocation passed.');

