const WebSocket = require('ws');
const { endpoints } = require('../wled');
const { events } = require('../config');
// One upstream connection shared by all dashboards, leaving sockets available for HA.
function setupWledWsProxy(server) {
  const wss = new WebSocket.Server({ noServer: true, maxPayload: 1024 });
  let upstream, retry, latest;
  function connect() {
    if (!wss.clients.size || upstream) return;
    upstream = new WebSocket(endpoints().ws, { handshakeTimeout: 5000, perMessageDeflate: false, maxPayload: 1024 * 1024 });
    upstream.on('open', () => upstream.send('{"lv":true}'));
    upstream.on('message', (data, binary) => {
      if (!binary) latest = data.toString();
      for (const client of wss.clients) {
        if (client.readyState === WebSocket.OPEN && client.bufferedAmount < 256 * 1024) client.send(data, { binary });
      }
    });
    upstream.on('error', () => upstream?.terminate());
    upstream.on('close', () => { upstream = null; latest = null; if (wss.clients.size) retry = setTimeout(connect, 3000); });
  }
  const onConfigChange = () => { latest = null; upstream?.terminate(); };
  events.on('change', onConfigChange);
  server.on('upgrade', (req, socket, head) => {
    if (process.env.API_TOKEN && !(req.headers['sec-websocket-protocol'] || '').split(',').map(p => p.trim()).includes('racklight-auth.' + Buffer.from(process.env.API_TOKEN).toString('base64url'))) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return socket.destroy(); }
    if (new URL(req.url, 'http://localhost').pathname !== '/api/wled-ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, client => {
      wss.emit('connection', client, req);
      if (latest) client.send(latest);
      // Preview socket is read-only. Commands go through validated REST endpoints.
      client.on('error', () => client.terminate());
      client.on('close', () => {
        if (!wss.clients.size) { clearTimeout(retry); upstream?.terminate(); }
      });
      connect();
    });
  });
  server.on('close', () => { events.off('change', onConfigChange); clearTimeout(retry); for (const c of wss.clients) c.terminate(); upstream?.terminate(); wss.close(); });
}
module.exports = { setupWledWsProxy };
