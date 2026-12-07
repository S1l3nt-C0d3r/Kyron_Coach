import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const backendDir = path.resolve('backend');
let server;
let baseUrl;
let dataDir;
let coachA;
let coachB;

async function freePort() {
  const probe = createServer();
  await new Promise((resolve, reject) => probe.listen(0, '127.0.0.1', resolve).once('error', reject));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function waitForHealth() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Kyron API did not become healthy in 30 seconds.');
}

async function request(pathname, options = {}, token) {
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(`${baseUrl}${pathname}`, { ...options, headers });
}

before(async () => {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  dataDir = await mkdtemp(path.join(os.tmpdir(), 'kyron-phase0-'));
  server = spawn(process.execPath, ['dist/index.js'], {
    cwd: backendDir,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      DATA_DIR: dataDir,
      JWT_SECRET: 'ci-test-jwt-secret-which-is-long-enough-123456789',
      COACH_SIGNUP_SECRET: 'ci-coach-invitation-secret-123456',
      AKILES_INTEGRATION_KEY: 'ci-akiles-integration-key-123456789',
      INGESTION_SECRET: 'ci-ingestion-secret-123456789',
      ENABLE_SCHEDULED_INGESTION: 'false',
      CORS_ORIGIN: 'http://127.0.0.1:5173',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  server.stdout.on('data', chunk => { logs += chunk.toString(); });
  server.stderr.on('data', chunk => { logs += chunk.toString(); });
  server.on('exit', code => { if (code && code !== 0) console.error(logs); });
  await waitForHealth();
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise(resolve => server.once('exit', resolve));
    server.kill('SIGTERM');
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
  }
  if (dataDir) await rm(dataDir, { recursive: true, force: true });
});

test('Kyron authentication, private coach workspaces and Akiles connector protection', async () => {
  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ok');

  assert.equal((await request('/api/athletes')).status, 401, 'athlete API must reject anonymous requests');
  assert.equal((await request('/api/auth/register', { method: 'POST', body: JSON.stringify({ name: 'Bad Signup', email: 'bad@example.com', password: 'long-password-123', signupCode: 'wrong' }) })).status, 403);

  const registerA = await request('/api/auth/register', { method: 'POST', body: JSON.stringify({ name: 'Coach One', email: 'coach.one@example.com', password: 'strong-password-123', signupCode: 'ci-coach-invitation-secret-123456' }) });
  assert.equal(registerA.status, 201);
  coachA = await registerA.json();
  assert.ok(coachA.token);

  const registerB = await request('/api/auth/register', { method: 'POST', body: JSON.stringify({ name: 'Coach Two', email: 'coach.two@example.com', password: 'strong-password-456', signupCode: 'ci-coach-invitation-secret-123456' }) });
  assert.equal(registerB.status, 201);
  coachB = await registerB.json();
  assert.ok(coachB.token);
  assert.notEqual(coachA.coach.id, coachB.coach.id);

  const createAthlete = await request('/api/athletes', { method: 'POST', body: JSON.stringify({ name: 'Private Athlete', age: 21, weightClass: '70 kg', category: 'Amateur', status: 'Active', power: 7, speed: 8, endurance: 6 }) }, coachA.token);
  assert.equal(createAthlete.status, 201);
  const athlete = await createAthlete.json();

  const listA = await request('/api/athletes', {}, coachA.token);
  assert.equal((await listA.json()).length, 1);
  const listB = await request('/api/athletes', {}, coachB.token);
  assert.deepEqual(await listB.json(), []);
  assert.equal((await request(`/api/athletes/${athlete.id}`, {}, coachB.token)).status, 404);
  assert.equal((await request(`/api/athletes/${athlete.id}/notes`, {}, coachB.token)).status, 404);

  const note = await request(`/api/athletes/${athlete.id}/notes`, { method: 'POST', body: JSON.stringify({ message: 'Private coaching note' }) }, coachA.token);
  assert.equal(note.status, 201);
  assert.equal((await request(`/api/athletes/${athlete.id}/notes`, {}, coachA.token)).status, 200);

  const saveState = await request('/api/app-state/sessions', { method: 'PUT', body: JSON.stringify({ data: [{ id: 'session-a', title: 'Private session', date: '2026-12-07', athleteIds: [] }] }) }, coachA.token);
  assert.equal(saveState.status, 200);
  const stateA = await request('/api/app-state', {}, coachA.token);
  assert.equal((await stateA.json()).collections.sessions.length, 1);
  const stateB = await request('/api/app-state', {}, coachB.token);
  assert.equal((await stateB.json()).collections.sessions.length, 0);

  const passportSave = await request('/api/passport', { method: 'PUT', body: JSON.stringify({ headline: 'Boxing Coach', discipline: 'Boxing', experienceYears: 8, biography: 'Coach bio', specialties: ['Fundamentals'] }) }, coachA.token);
  assert.equal(passportSave.status, 200);
  const passportRecord = await request('/api/passport/records', { method: 'POST', body: JSON.stringify({ type: 'certification', title: 'Level 1 Coaching', issuer: 'Test Federation' }) }, coachA.token);
  assert.equal(passportRecord.status, 201);
  const passportB = await request('/api/passport', {}, coachB.token);
  assert.deepEqual((await passportB.json()).records, [], 'coach Passport records must be private');
  const share = await request('/api/passport/shares', { method: 'POST', body: JSON.stringify({ recipientName: 'Areté', recipientType: 'arete', scopes: ['profile', 'records'], validDays: 7 }) }, coachA.token);
  assert.equal(share.status, 201);
  const shareData = await share.json();
  const sharedPassport = await request(`/api/passport/shared/${shareData.shareToken}`);
  assert.equal(sharedPassport.status, 200);
  assert.equal((await sharedPassport.json()).records.length, 1);
  assert.equal((await request(`/api/passport/shares/${shareData.id}`, { method: 'DELETE' }, coachA.token)).status, 200);
  assert.equal((await request(`/api/passport/shared/${shareData.shareToken}`)).status, 404, 'revoked share token must stop working');

  const login = await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'coach.one@example.com', password: 'strong-password-123' }) });
  assert.equal(login.status, 200);
  assert.equal((await request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'coach.one@example.com', password: 'wrong-password' }) })).status, 401);

  assert.equal((await request('/api/integrations/coaches')).status, 401, 'Akiles integration must require the shared key');
  const connector = await fetch(`${baseUrl}/api/integrations/coaches`, { headers: { Authorization: 'Bearer ci-akiles-integration-key-123456789' } });
  assert.equal(connector.status, 200, 'existing Akiles connector route must remain available');

  const forbiddenOrigin = await fetch(`${baseUrl}/api/health`, { headers: { Origin: 'https://untrusted.example' } });
  assert.equal(forbiddenOrigin.status, 403);
});
