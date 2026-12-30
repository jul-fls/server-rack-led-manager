const { execFile } = require('child_process');
const net = require('net');
const ops = require('./operations');
const settings = require('./config');
let running = false;
function probe(eq) {
  const host = eq.monitor?.host || eq.ip;
  if (!require('./metadata').hostValid(host)) return Promise.resolve({ online: false, diagnostic: 'Hôte invalide' });
  if (eq.monitor?.method === 'tcp') return new Promise(resolve => {
    const socket = net.connect({ host, port: eq.monitor.port || 22 });
    let done = false;
    const finish = (online, diagnostic = '') => { if (!done) { done = true; socket.destroy(); resolve({ online, diagnostic }); } };
    socket.setTimeout(2500); socket.on('connect', () => finish(true)); socket.on('timeout', () => finish(false, 'TCP timeout')); socket.on('error', () => finish(false, 'TCP indisponible'));
  });
  return new Promise(resolve => execFile('ping', process.platform === 'win32' ? ['-n', '1', '-w', '2000', host] : ['-n', '-c', '1', '-W', '2', host], { timeout: 3500, windowsHide: true, maxBuffer: 8192 }, error => resolve({ online: !error, diagnostic: error ? error.code === 'ENOENT' ? 'Commande ping absente' : 'ICMP indisponible ou refusé' : '' })));
}
async function runOnce(check = probe) {
  if (running) return;
  running = true;
  try {
    const eqs = settings.config.equipments.filter(eq => eq.monitor?.enabled);
    for (let i = 0; i < eqs.length; i += 5) await Promise.all(eqs.slice(i, i + 5).map(async eq => {
      try {
        const before = ops.view(eq.id), result = await check(eq);
        // Ignore a probe if its target or settings were modified while it was in flight.
        const current = settings.config.equipments.find(e => e.id === eq.id);
        if (!current || JSON.stringify(current.monitor) !== JSON.stringify(eq.monitor) || current.ip !== eq.ip) return;
        await ops.pingResult(eq.id, result.online, result.diagnostic);
        const after = ops.view(eq.id);
        if (before.status !== after.status) await ops.indicator(eq.id);
      } catch (error) { console.error('Monitor:', eq.id, error.message); }
    }));
  } finally { running = false; }
}
function start() { const timer = setInterval(() => runOnce(), 30000); timer.unref(); return () => clearInterval(timer); }
module.exports = { start, runOnce, probe };
