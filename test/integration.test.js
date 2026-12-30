const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const WebSocket = require('ws');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const configDirectory = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'racklight-test-'));
process.env.LED_CONFIG_PATH = path.join(configDirectory, 'config.json');
fs.copyFileSync(path.join(__dirname, 'fixtures/rack.json'), process.env.LED_CONFIG_PATH);
let mock, server, origin, state, posts, failure, activeSockets = 0;
function initial() { return { on: true, bri: 100, ps: -1, seg: [{ id: 0, start: 0, stop: 145, on: true, grp: 1, spc: 0, rev: false, mi: false, of: 0 }, { id: 4, start: 145, stop: 300, on: true, grp: 1, spc: 0, rev: false, mi: false, of: 0 }] }; }
test.before(async () => {
  mock = http.createServer(async (req, res) => {
    if (failure) { res.writeHead(503); return res.end('{}'); }
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ state, info: { name: 'Mock WLED', leds: { count: 300 } } }));
    let body = ''; for await (const chunk of req) body += chunk;
    const patch = JSON.parse(body); posts.push(patch);
    for (const [k,v] of Object.entries(patch)) if (!['seg', 'transition'].includes(k)) state[k] = v;
    for (const update of patch.seg || []) {
      const segment = state.seg.find(s => s.id === update.id);
      if (!segment) continue;
      for (const [k,v] of Object.entries(update)) if (k !== 'i') segment[k] = v;
      if (update.i) segment.frz = true;
    }
    res.end('{"success":true}');
  });
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
  process.env.WLED_API_URL = `http://127.0.0.1:${mock.address().port}/json/state`;
  const wss = new WebSocket.Server({ server: mock, path: '/ws' });
  wss.on('connection', socket => {
    activeSockets++;
    socket.on('close', () => activeSockets--);
    socket.send(JSON.stringify({ state, info: { name: 'Mock WLED' } }));
    socket.on('message', data => {
      if (JSON.parse(data).lv) socket.send(Buffer.from([76,1,255,0,0,0,255,0]));
    });
  });
  server = require('../server').listen(0, '127.0.0.1');
  require('../src/routes/ws').setupWledWsProxy(server);
  await once(server, 'listening'); origin = `http://127.0.0.1:${server.address().port}`;
});
test.beforeEach(() => { state = initial(); posts = []; failure = false; require('../src/routes/control').cancel(); });
test.after(async () => { require('../src/routes/control').cancel(); server.closeAllConnections(); await new Promise(r => server.close(r)); mock.closeAllConnections(); await new Promise(r => mock.close(r)); fs.rmSync(configDirectory, { recursive: true }); });
async function post(path, body = {}) { const response = await fetch(origin + '/api' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
test('dashboard, health and mapping are usable without contacting hardware', async () => {
  assert.equal((await fetch(origin + '/')).status, 200);
  const health = await (await fetch(origin + '/api/health')).json(); assert.equal(health.status, 'ok');
  const status = await (await fetch(origin + '/api/status')).json();
  assert.equal(status.config.left, 113); assert.equal(status.sideStart.right, 145);
  assert.equal(status.statesSource, 'last-successful-local-command');
  assert.equal(posts.length, 0);
});
test('pixel control respects existing segment IDs and uses segment-relative indices', async () => {
  const { updateWLEDPatch } = require('../src/wled');
  await updateWLEDPatch({ seg: { i: [10, 'FF0000', 147, '00FF00'] } });
  assert.deepEqual(posts[0], { transition: 0, seg: [{ id: 0, on: true, i: [10, 'FF0000'] }, { id: 4, on: true, i: [2, '00FF00'] }] });
  assert.equal(state.seg[1].start, 145); assert.equal(state.bri, 100);
});
test('wake up is sent separately and does not reset HA brightness', async () => {
  state.on = false;
  const result = await post('/rack-unit-u/20', { color: '#123456' });
  assert.equal(result.status, 200); assert.deepEqual(posts[0], { on: true }); assert.equal(state.bri, 100);
});
test('Home Assistant state changes are returned, never replaced with local guesses', async () => {
  state.on = false; state.bri = 42; state.ps = 7;
  const result = await (await fetch(origin + '/api/wled')).json();
  assert.equal(result.state.on, false); assert.equal(result.state.bri, 42); assert.equal(result.state.ps, 7);
});
test('release unfreezes every existing segment without changing its bounds, effects or brightness', async () => {
  state.seg[0].frz = true; state.seg[1].frz = true;
  assert.equal((await post('/wled/release')).status, 200);
  assert.deepEqual(posts[0], { seg: [{ id: 0, frz: false }, { id: 4, frz: false }] });
  assert.equal(state.bri, 100);
});
test('invalid units, fractional LED indices, colors and unbounded animations never reach WLED', async () => {
  for (const [path, body] of [
    ['/rack-unit-u/2garbage', { color: '#ffffff' }], ['/rack-unit-u/range/1-999', { color: '#ffffff' }],
    ['/rack-unit-u/1', { color: 'red' }], ['/rack-unit-u/1/blink', { times: 9999 }],
    ['/rack-unit-u/1/blink', { interval: 0 }], ['/wled/control', { brightness: 999 }],
    ['/wled/control', {}], ['/led/left', { leds: [{ index: 0.5, color: '#ffffff' }] }],
    ['/test/scan-u', { times: -1 }]
  ]) assert.equal((await post(path, body)).status, 400, path);
  assert.equal(posts.length, 0);
});
test('unsupported WLED segment transformations fail before modifying the strip', async () => {
  state.seg[0].rev = true;
  assert.equal((await post('/rack-unit-u/1', { color: '#ffffff' })).status, 400);
  assert.equal(posts.length, 0);
});
test('failed WLED writes do not update the local last-successful state', async () => {
  const before = JSON.stringify(require('../src/state').ledStates);
  failure = true;
  assert.equal((await post('/led/left', { leds: [{ index: 1, color: '#abcdef' }] })).status, 502);
  assert.equal(JSON.stringify(require('../src/state').ledStates), before);
  assert.equal((await fetch(origin + '/api/health')).status, 200);
});
test('external changes interrupt animations before the next write', async () => {
  const { animate, getJob } = require('../src/routes/control');
  let frames = 0, started;
  const firstFrame = new Promise(resolve => started = resolve);
  const pending = animate([async () => { frames++; state.bri = 50; started(); }], 10, 100);
  await firstFrame; await delay(20); state.bri = 80;
  await pending;
  assert.equal(frames, 1); assert.equal(getJob(), null); assert.equal(state.bri, 80);
});
test('stopping an animation prevents subsequent writes and frees WLED effects', async () => {
  const { animate } = require('../src/routes/control'); let frames = 0, started;
  const firstFrame = new Promise(resolve => started = resolve);
  const pending = animate([async () => { frames++; started(); }], 10, 100);
  await firstFrame; await delay(20);
  assert.equal((await post('/animations/stop')).status, 200);
  await pending; assert.equal(frames, 1);
  assert.equal(posts.at(-1).seg[0].frz, false);
});
test('completed animations release effects and restore original power', async () => {
  state.on = false;
  const { animate } = require('../src/routes/control');
  await animate([async () => { state.on = true; state.seg[0].frz = true; }], 1, 100);
  assert.equal(state.on, false); assert.equal(state.seg[0].frz, false);
});
test('multiple dashboards share a single read-only WLED socket', async () => {
  const address = origin.replace('http:', 'ws:') + '/api/wled-ws';
  const a = new WebSocket(address), b = new WebSocket(address);
  const binary = new Promise(resolve => a.on('message', (data, isBinary) => { if (isBinary) resolve(data); }));
  await Promise.all([once(a, 'open'), once(b, 'open')]);
  const frame = await binary;
  assert.deepEqual([...frame], [76,1,255,0,0,0,255,0]);
  assert.equal(activeSockets, 1);
  a.send('{"on":false}'); await delay(30); assert.equal(state.on, true);
  a.close(); b.close(); await Promise.all([once(a, 'close'), once(b, 'close')]); await delay(30);
  assert.equal(activeSockets, 0);
});

test('bulk updates are split into bounded sequential pixel batches', async () => {
  const { updateWLEDPatch } = require('../src/wled');
  const i = Array.from({ length: 292 }, (_, n) => [n, 'FFFFFF']).flat();
  await updateWLEDPatch({ seg: { i } });
  assert.ok(posts.length > 1);
  assert.ok(posts.every(p => p.seg.every(s => s.i.length <= 256)));
  assert.equal(posts.reduce((n, p) => n + p.seg.reduce((sum,s) => sum + s.i.length / 2, 0), 0), 292);
});
test('range and equipment commands honor bounds and side preferences', async () => {
  assert.equal((await post('/rack-unit-u/range/16-12', { color: '#123456' })).status, 200);
  assert.equal((await post('/equipment/equip6', { color: '#123456' })).status, 200);
  assert.ok(posts.at(-1).seg.every(s => s.id === 0));
  assert.equal((await post('/equipment/unknown', { color: '#123456' })).status, 404);
});

async function exportedConfig() { return (await fetch(origin + '/api/config')).json(); }
function restoreConfig(value) { require('../src/config').saveConfig(value); require('../src/state').resetState(); }
function smallConfig() {
  return { common: { rack_units_count: 10, rack_unit_size: 2,
    left: { length: 12 }, top: { length: 4 }, right: { length: 12, reverse: true }, bottom: { length: 4 }
  }, equipments: [{ id: 'new-router', name: 'New router', rack_units: [9,10], side: 'right' }] };
}
test('export downloads the complete active JSON configuration even with WLED offline', async () => {
  failure = true;
  const response = await fetch(origin + '/api/config');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition'), /attachment;.*racklight-config.json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const value = await response.json();
  assert.equal(value.common.rack_units_count, 42);
  assert.equal(value.equipments[0].id, 'equip6');
  assert.equal(posts.length, 0);
});
test('import persists configuration and updates geometry, state arrays and commands without restart', async () => {
  const original = await exportedConfig();
  try {
    failure = true;
    assert.equal((await post('/config', smallConfig())).status, 200);
    assert.equal(posts.length, 0);
    failure = false;
    const status = await (await fetch(origin + '/api/status')).json();
    assert.equal(status.rackUnitsCount, 10); assert.equal(status.rackUnitSize, 2); assert.equal(status.verticalHeight, 20);
    assert.equal(status.config.left, 12); assert.equal(status.states.left.length, 12);
    assert.equal(status.sideStart.right, 16); assert.equal(status.equipments[0].id, 'new-router');
    assert.equal((await post('/rack-unit-u/10', { color: '#ffffff' })).status, 200);
    assert.equal((await post('/rack-unit-u/11', { color: '#ffffff' })).status, 400);
    assert.equal((await post('/equipment/new-router', { color: '#ffffff' })).status, 200);
    assert.equal((await post('/equipment/equip6', { color: '#ffffff' })).status, 404);
    assert.deepEqual(JSON.parse(fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8')), await exportedConfig());
    const child = spawnSync(process.execPath, ['-e', "console.log(require('./src/config').RACK_UNITS_COUNT)"], { encoding: 'utf8' });
    assert.equal(child.status, 0); assert.equal(child.stdout.trim(), '10');
  } finally { restoreConfig(original); }
});
test('invalid imports preserve both the current file and the running geometry', async () => {
  const before = fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8');
  const revision = require('../src/config').revision;
  for (const invalid of [null, [], {}, { common: {} },
    { ...smallConfig(), equipments: [{ id: 'x', rack_units: [11] }] },
    { ...smallConfig(), equipments: [{ id: 'x', rack_units: [1] }, { id: 'x', rack_units: [2] }] },
    { ...smallConfig(), common: { ...smallConfig().common, left: { length: -1 } } }
  ]) assert.equal((await post('/config', invalid)).status, 400);
  assert.equal(fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8'), before);
  assert.equal(require('../src/config').revision, revision);
  assert.equal(require('../src/config').RACK_UNITS_COUNT, 42);
  assert.equal(posts.length, 0);
});
test('configuration cannot change during an animation', async () => {
  const { animate, cancel } = require('../src/routes/control');
  let started; const firstFrame = new Promise(resolve => started = resolve);
  const pending = animate([async () => started()], 3, 100);
  try {
    await firstFrame;
    assert.equal((await post('/config', smallConfig())).status, 409);
    assert.equal(require('../src/config').RACK_UNITS_COUNT, 42);
  } finally { cancel(); await pending; }
});
test('failed persistence leaves current configuration untouched and cleans the temporary file', async () => {
  const before = fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8');
  const rename = fs.renameSync;
  try {
    fs.renameSync = () => { const error = new Error('Read-only volume'); error.code = 'EACCES'; throw error; };
    assert.equal((await post('/config', smallConfig())).status, 500);
  } finally { fs.renameSync = rename; }
  assert.equal(fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8'), before);
  assert.equal(require('../src/config').RACK_UNITS_COUNT, 42);
  assert.deepEqual(fs.readdirSync(configDirectory), ['config.json']);
});
test('equipment CRUD persists edits without replacing other rack settings and rejects stale revisions', async () => {
  const original = await exportedConfig();
  const mutate = async (method, path, body) => {
    const response = await fetch(origin + '/api' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  try {
    const revision = require('../src/config').revision;
    const created = await mutate('POST', '/equipment', { revision, equipment: { id: 'new', name: 'New server', type: 'server', rack_units: [20,21,22], side: 'right', custom: 'preserved' } });
    assert.equal(created.status, 201);
    assert.equal((await mutate('PUT', '/equipment/new', { revision, equipment: { name: 'Stale' } })).status, 409);
    assert.equal((await mutate('POST', '/equipment', { equipment: { id: 'new', name: 'Duplicate', rack_units: [1] } })).status, 409);
    const edited = await mutate('PUT', '/equipment/new', { equipment: { name: 'Renamed', rack_units: [23,24], side: 'left' } });
    assert.equal(edited.status, 200);
    assert.equal(edited.body.equipment.custom, 'preserved');
    const saved = await exportedConfig();
    assert.deepEqual(saved.common, original.common);
    assert.equal(saved.equipments.find(e => e.id === 'new').name, 'Renamed');
    assert.equal((await mutate('PUT', '/equipment/new', { equipment: { rack_units: [999] } })).status, 400);
    assert.equal((await mutate('DELETE', '/equipment/new', {})).status, 200);
    assert.equal((await mutate('DELETE', '/equipment/new', {})).status, 404);
    assert.deepEqual((await exportedConfig()).equipments, original.equipments);
    assert.equal(posts.length, 0);
  } finally { restoreConfig(original); }
});
test('moving equipment preserves height and side, persists and rejects collisions, bounds and stale revisions', async () => {
  const original = await exportedConfig();
  try {
    const revision = require('../src/config').revision;
    assert.equal((await post('/equipment/equip6/move', { delta: -5, revision })).status, 200);
    const moved = (await exportedConfig()).equipments.find(e => e.id === 'equip6');
    assert.deepEqual(moved.rack_units, [30,31]); assert.equal(moved.side, 'left');
    assert.deepEqual(JSON.parse(fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8')).equipments.find(e => e.id === 'equip6'), moved);
    assert.equal((await post('/equipment/equip6/move', { delta: 1, revision })).status, 409);
    const current = require('../src/config').revision;
    assert.equal((await post('/equipment/equip6/move', { delta: 99, revision: current })).status, 400);
    assert.equal((await post('/equipment/equip6/move', { delta: 0.5, revision: current })).status, 400);
    assert.equal((await post('/equipment/equip6/move', { delta: 1 })).status, 400);
    await post('/equipment', { equipment: { id: 'right-only', name: 'Right', rack_units: [28,29], side: 'right' } });
    assert.equal((await post('/equipment/equip6/move', { delta: -2, revision: require('../src/config').revision })).status, 200);
    await post('/equipment', { equipment: { id: 'left-only', name: 'Left', rack_units: [26,27], side: 'left' } });
    const before = fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8');
    assert.equal((await post('/equipment/equip6/move', { delta: -2, revision: require('../src/config').revision })).status, 409);
    assert.equal(fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8'), before);
    assert.equal(posts.length, 0);
  } finally { restoreConfig(original); }
});
test('horizontal drops persist the chosen side without changing height and check destination-side collisions', async () => {
  const original = await exportedConfig();
  const move = (side, delta = 0) => post('/equipment/equip6/move', { delta, side, revision: require('../src/config').revision });
  try {
    assert.equal((await move('right')).status, 200);
    let eq = (await exportedConfig()).equipments.find(e => e.id === 'equip6');
    assert.equal(eq.side, 'right'); assert.deepEqual(eq.rack_units, [35,36]);
    await post('/equipment', { equipment: { id: 'left-blocker', name: 'Left', side: 'left', rack_units: [35,36] } });
    const before = fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8');
    assert.equal((await move('left')).status, 409);
    assert.equal((await move('both')).status, 409);
    assert.equal((await move('invalid')).status, 400);
    assert.equal(fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8'), before);
    assert.equal((await move('both', -2)).status, 200);
    eq = (await exportedConfig()).equipments.find(e => e.id === 'equip6');
    assert.equal(eq.side, 'both'); assert.deepEqual(eq.rack_units, [33,34]);
    assert.equal(JSON.parse(fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8')).equipments.find(e => e.id === 'equip6').side, 'both');
    assert.equal(posts.length, 0);
  } finally { restoreConfig(original); }
});
test('resizing either edge preserves the opposite edge and side, persists and rejects collisions or invalid heights', async () => {
  const original = await exportedConfig();
  const resize = (id, edge, minU, maxU, delta, revision = require('../src/config').revision) => post(`/equipment/${id}/resize`, { edge, minU, maxU, delta, revision });
  try {
    const stale = require('../src/config').revision;
    assert.equal((await resize('equip6', 'top', 35,36,2)).status, 200);
    assert.equal((await resize('equip6', 'bottom', 35,38,-2)).status, 200);
    assert.equal((await resize('equip6', 'top', 33,38,-4)).status, 200);
    let eq = (await exportedConfig()).equipments.find(e => e.id === 'equip6');
    assert.deepEqual(eq.rack_units, [33,34]); assert.equal(eq.side, 'left');
    assert.deepEqual(JSON.parse(fs.readFileSync(process.env.LED_CONFIG_PATH, 'utf8')).equipments.find(e => e.id === 'equip6').rack_units, [33,34]);
    assert.equal((await resize('equip6', 'top', 33,34,-2)).status, 400);
    assert.equal((await resize('equip6', 'bottom', 33,34,-99)).status, 400);
    assert.equal((await resize('equip6', 'top', 33,34,0.5)).status, 400);
    assert.equal((await resize('equip6', 'top', 32,34,1)).status, 400);
    assert.equal((await resize('equip6', 'top', 33,34,1,stale)).status, 409);
    await post('/equipment', { equipment: { id:'left-block', name:'Left', side:'left', rack_units:[31,32] } });
    assert.equal((await resize('equip6', 'bottom', 33,34,-2)).status, 409);
    await post('/equipment', { equipment: { id:'right-block', name:'Right', side:'right', rack_units:[35] } });
    assert.equal((await resize('equip6', 'top', 33,34,1)).status, 200);
    await post('/equipment', { equipment: { id:'split', name:'Split', side:'left', rack_units:[5,6,9,10] } });
    assert.equal((await resize('split', 'top', 5,6,1)).status, 200);
    eq = (await exportedConfig()).equipments.find(e => e.id === 'split');
    assert.deepEqual(eq.rack_units, [5,6,7,9,10]);
    assert.equal((await resize('split', 'top', 5,7,2)).status, 409);
    assert.equal(posts.length, 0);
  } finally { restoreConfig(original); }
});
