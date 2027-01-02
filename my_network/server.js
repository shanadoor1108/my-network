// My Network: dashboard for home routers. Cudy (stock firmware), OpenWrt, Netlink fibre, TP-Link, ASUS and FRITZ!Box with a login, any other router without a password. Managed switches too.
// The same files run on Windows (http://localhost:3001) and as a Home Assistant app.
// Windows: passwords are kept only if you choose Save, encrypted by Windows for your account.
// Home Assistant: passwords are kept in this app's private data folder.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), util = require('util'), net = require('net'), dgram = require('dgram'), dns = require('dns'), os = require('os'), tls = require('tls'), https = require('https'), { spawn, execFile } = require('child_process');

const HA = !!process.env.HA_OPTIONS;
const OPT = HA ? JSON.parse(fs.readFileSync(process.env.HA_OPTIONS, 'utf8')) : {};
const HA_API = process.env.HA_API || 'http://supervisor/core/api', HA_WS = process.env.HA_WS || 'ws://supervisor/core/websocket';
const INGRESS = process.env.INGRESS_IP || '172.30.32.2';
const HOST = process.env.HOST || '127.0.0.1';      // this computer only
const PORT = Number(process.env.PORT || 3001);
const DATA = process.env.DATA_DIR || __dirname;
const file = n => path.join(DATA, n);
const LUCI = '/cgi-bin/luci/';
const NO_SESSION = '0'.repeat(32);
const POLL = { cudy: Number(process.env.POLL || 3500), openwrt: Number(process.env.POLL || 2000), other: Number(process.env.POLL || 3000), netlink: Number(process.env.POLL || 5000), tplink: Number(process.env.POLL || 5000), asus: Number(process.env.POLL || 4000), fritz: Number(process.env.POLL || 5000) };   // time between readings
const CHECK = Number(process.env.CHECK || 30000);  // time between internet, alert and timer checks
const sessions = new Map();                        // browser cookie -> Set of routers it logged in to

class LoggedOut extends Error {}
class Refused extends Error {}                     // message is safe to show
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

// ---------- HTML helpers ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const text = h => h.replace(/<[^>]+>/g, '')
  .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, x, n) => d ? String.fromCodePoint(+d) : x ? String.fromCodePoint(parseInt(x, 16)) : ENT[n] ?? m)
  .replace(/\s+/g, ' ').trim();
const lines = h => h.split(/<br\s*\/?>|(?<=<\/span>)\s*(?=<span)/i).map(text);      // firmware 2.4 | 2.5

// Cudy tables: <div id="cbi-table-ROW-FIELD"><p>value</p>
function table(html) {
  const rows = new Map();
  for (const [, row, field, value] of html.matchAll(/id="cbi-table-(\d+)-(\w+)"[^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/g)) {
    if (!rows.has(row)) rows.set(row, {});
    rows.get(row)[field] = lines(value);
  }
  return [...rows.values()];
}
// Status panel: heading pair plus "content / data" rows -> { Status: 'Connected', ... }
function panel(html) {
  const out = {};
  const th = [...html.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/g)].map(m => text(m[1]));
  if (th[0]) out[th[0]] = th[1] || '';
  for (const r of table(html)) if (r.content) out[r.content.join(' ')] = (r.data || []).join(' ');
  return out;
}
function rate(s) {                                 // "1.46 Kbps" -> bits per second
  const m = /([\d.]+)\s*([KMG]?)bps/i.exec(s || '');
  return m ? +m[1] * ({ '': 1, K: 1e3, M: 1e6, G: 1e9 })[m[2].toUpperCase()] : 0;
}

function amount(s) {                               // "10.88 GB" -> bytes
  const m = /^([\d.]+)\s*([KMGT]?)i?B$/i.exec((s || '').trim());
  return m ? +m[1] * 1024 ** ' KMGT'.indexOf(m[2].toUpperCase() || ' ') : null;
}

// ---------- Cudy ----------
async function cudyFetch(s, p, opts = {}) {
  const res = await fetch(s.base + p, {
    ...opts, redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { 'Accept-Language': 'en', ...(s.jar.size && { Cookie: [...s.jar].map(([k, v]) => `${k}=${v}`).join('; ') }), ...opts.headers }
  });
  for (const c of res.headers.getSetCookie()) {
    const [k, ...v] = c.split(';')[0].split('=');
    s.jar.set(k.trim(), v.join('='));
  }
  return { status: res.status, html: await res.text(), to: res.headers.get('location') };
}
const isLogin = r => r.status === 403 || /name="luci_password"/.test(r.html);

// Newer firmware: ask for a one-time code, hash the password with it, then encrypt with the router's key.
// If the reply is not understood, stop: never fall back to sending the plain password.
async function cudyEncrypt(s, password, user) {
  const r = await cudyFetch(s, LUCI + 'admin/login', { method: 'POST', body: new URLSearchParams({ username: user }) });
  let c = {};
  try { c = JSON.parse(r.html); } catch {}
  if (!c.salt || !c.nonce || !c.key || (c.cipher && c.cipher !== 'rsa-oaep')) throw new Refused('This Cudy firmware uses a login this dashboard does not know. The password was not sent.');
  const hash = c.kdfiter > 0
    ? (await util.promisify(crypto.pbkdf2)(password, Buffer.from(c.salt, 'hex'), Number(c.kdfiter), 32, 'sha256')).toString('hex')
    : sha(password + c.salt);
  return crypto.publicEncrypt({ key: Buffer.from(c.key, 'base64').toString(), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(sha(hash + c.nonce))).toString('base64');
}
async function cudyLogin(base, password, user) {
  const s = { base, jar: new Map() };
  const page = await cudyFetch(s, LUCI);
  if (!/name="luci_password"/.test(page.html)) throw new Refused('The Cudy did not show its login form. Someone may be logged in already; log out there or wait a minute.');
  const field = n => (new RegExp(`name="${n}"[^>]*value="([^"]*)"`).exec(page.html) || [])[1];
  const salt = field('salt'), token = field('token');
  let hash;
  if (salt) { hash = sha(password + salt); if (token) hash = sha(hash + token); }      // firmware 2.4
  else hash = await cudyEncrypt(s, password, user);                                          // firmware 2.5
  const body = new URLSearchParams({ _csrf: field('_csrf') || '', token: token || '', salt: salt || '', zonename: '', timeclock: '', luci_language: 'auto', luci_username: user, luci_password: hash });
  const r = await cudyFetch(s, LUCI, { method: 'POST', body });
  if (isLogin(r)) {
    const why = /class="text-danger"[^>]*>([\s\S]*?)<\//.exec(r.html);
    throw new Refused(why ? text(why[1]) : 'The Cudy did not accept this login.');
  }
  if (isLogin(await cudyFetch(s, LUCI + 'admin/system/status'))) throw new Refused('The Cudy did not keep the login open.');
  return s;
}

const SECRET = /pass|key|pwd|secret|psk/i;         // never sent to the page
const EXTRA = [['Internet', 'network/wan/status?detail=1&iface=wan'], ['IPv6', 'network/ipv6/status?detail=1'], ['Home network (LAN)', 'network/lan/status?detail=1'],
  ['Address server (DHCP)', 'services/dhcp/status?detail=1'], ['Wi-Fi 2.4 GHz', 'network/wireless/status?detail=1&iface=wlan00'], ['Wi-Fi 5 GHz', 'network/wireless/status?detail=1&iface=wlan10'],
  ['VPN', 'network/vpn/pptp/status?detail=1'], ['Mesh', 'network/mesh/status?detail=1'], ['System', 'system/status?detail=1']];
async function cudyStatus(s) {
  const get = async p => {
    const r = await cudyFetch(s, LUCI + 'admin/' + p);
    if (isLogin(r) || (r.status >= 300 && r.status < 400)) throw new LoggedOut();
    return r.status === 200 ? r.html : '';
  };
  // One at a time, to go easy on the router.
  if (!s.mid || Date.now() - s.mid.t > 12000) s.mid = { t: Date.now(), system: panel(await get('system/status')), wan: panel(await get('network/wan/status')) };
  const { system, wan } = s.mid;
  // Things that rarely change are read every 30 seconds only.
  if (!s.slow || Date.now() - s.slow.t > 30000) {
    const slow = { t: Date.now(), details: [] };
    slow.w2 = panel(await get('network/wireless/status?iface=wlan00'));
    slow.w5 = panel(await get('network/wireless/status?iface=wlan10'));
    for (const [title, p] of EXTRA) {
      let rows = {};
      try { rows = panel(await get(p)); } catch (e) { if (e instanceof LoggedOut) throw e; }
      const items = Object.entries(rows).filter(([k, v]) => k && v && !SECRET.test(k));
      if (items.length) slow.details.push({ title, items });
    }
    s.slow = slow;
  }
  const { w2, w5, details } = s.slow;
  // The Cudy's own counter, when the firmware shows it: "1.35 GB / 10.88 GB"
  const [up, down] = (details.find(g => g.title === 'Internet')?.items.find(i => i[0] === 'Upload / Download')?.[1] || '').split('/').map(amount);
  const total = up != null && down != null ? { up, down } : null;
  const list = table(await get('network/devices/devlist')).filter(r => r.ipmac);
  const devices = list.map(r => ({
    name: r.hostname?.[0] || 'Unknown', ip: r.ipmac[0], mac: (r.ipmac[1] || '').toUpperCase(),
    link: r.hostname?.[1] || '', signal: /\d/.test(r.signal?.[0] || '') ? r.signal[0] : '',
    time: /\d/.test(r.online?.[0] || '') ? r.online[0] : '',
    up: rate(r.speed?.[0]), down: rate(r.speed?.[1])
  }));
  const t = Date.now(), ms = s.t ? Math.min(t - s.t, 30000) : 0; s.t = t;
  for (const x of devices) x.ms = ms;
  return {
    ms, total, internet: wan.Status || 'Unknown', ip: wan['IP Address'] || '', protocol: wan.Protocol || '',
    uptime: system.Uptime || '', gateway: details.find(g => g.title === 'Internet')?.items.find(i => /gateway/i.test(i[0]))?.[1] || '', firmware: system['Firmware Version'] || '',
    wifi: [['2.4 GHz', w2], ['5 GHz', w5]].map(([band, w]) => ({ name: w.SSID || '–', band, channel: w.Channel || '–', status: w.Status || 'Unknown' })),
    down: devices.reduce((a, d) => a + d.down, 0), up: devices.reduce((a, d) => a + d.up, 0), devices, details
  };
}

// Speed of one LAN or WAN port, from its own counters.
function portRate(s, name, rx, tx) {
  const all = s.portSeen ??= new Map(), now = { t: Date.now(), rx, tx }, l = all.get(name); all.set(name, now);
  if (!l || !(now.t > l.t) || !Number.isFinite(rx + tx) || rx < l.rx || tx < l.tx) return { rx: null, tx: null };
  const per = x => (now[x] - l[x]) * 8000 / (now.t - l.t); return { rx: per('rx'), tx: per('tx') };
}
// ---------- OpenWrt ----------
async function ubus(s, object, method, args = {}) {
  const res = await fetch(s.base + '/ubus/', {
    method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: [s.sid || NO_SESSION, object, method, args] })
  });
  const m = await res.json();
  if (m.error?.code === -32002 || m.result?.[0] === 6) throw new LoggedOut();
  if (m.error || m.result?.[0] !== 0) throw new Error(`${object} ${method} failed`);
  return m.result[1] || {};
}
async function openwrtLogin(base, password, user) {
  // Another router can have the same address, for example through a VPN. Then the password must not be sent.
  const m = await fetch(base + '/ubus/', { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'call', params: [NO_SESSION, 'session', 'access', {}] }) }).then(r => r.json()).catch(e => { if (e instanceof SyntaxError) return null; throw e; });
  if (!m || !(m.result || m.error)) throw new Error('This is not an OpenWrt router, so the password was not sent.');
  try { return { base, sid: (await ubus({ base }, 'session', 'login', { username: user, password })).ubus_rpc_session, last: null, clients: new Map() }; }
  catch (e) { throw e instanceof LoggedOut ? new Refused('Wrong username or password.') : e; }
}
async function openwrtStatus(s) {
  const info = await ubus(s, 'system', 'info');            // throws LoggedOut if the session ended
  const soft = (...a) => ubus(s, ...a).catch(() => ({}));
  const devs = await soft('luci-rpc', 'getNetworkDevices');
  // Traffic and clients are read every time; the rest rarely changes.
  if (!s.slow || Date.now() - s.slow.t > 10000) {
    const [board, dump, radios, hints, leases, fw, nw] = await Promise.all([soft('system', 'board'), soft('network.interface', 'dump'), soft('luci-rpc', 'getWirelessDevices'), soft('luci-rpc', 'getHostHints'), soft('luci-rpc', 'getDHCPLeases'), soft('uci', 'get', { config: 'firewall' }), soft('uci', 'get', { config: 'network' })]);
    s.slow = { t: Date.now(), board, dump, radios, hints, leases, fw: fw.values || null, vlans: wrtVlans(nw.values) };
  }
  const { board, dump, radios, hints, leases, fw } = s.slow;
  if (!s.can) { const may = async (object, fn, scope = 'file') => (await soft('session', 'access', { scope, object, function: fn })).access !== false; s.can = { reboot: await may('/sbin/reboot', 'exec') || await may('system', 'reboot', 'ubus'), wifi: await may('/sbin/wifi', 'exec'), radio: await may('wireless', 'write', 'uci'), block: await may('firewall', 'write', 'uci') }; }
  const main = (dump.interface || []).find(i => i.up && i.route?.some(r => r.target === '0.0.0.0' && r.mask === 0));
  const name = main?.l3_device || 'br-lan', st = devs[name]?.stats;
  let down = null, up = null, ms = 0;
  if (st) {
    const now = { t: Date.now(), name, rx: st.rx_bytes, tx: st.tx_bytes }, l = s.last;
    if (l && l.name === name && now.t > l.t && now.rx >= l.rx && now.tx >= l.tx) {
      down = (now.rx - l.rx) * 8000 / (now.t - l.t); up = (now.tx - l.tx) * 8000 / (now.t - l.t); ms = now.t - l.t;
    }
    s.last = now;
  }
  const wifi = [], devices = [], clients = new Map(); let link = null;
  const sets = Object.entries(radios).map(([id, r]) => ({ id, band: ({ '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' })[r.config?.band] || id, on: !!r.up, uplink: (r.interfaces || []).some(n => n.config?.mode && n.config.mode !== 'ap') }));
  for (const r of Object.values(radios)) for (const n of r.interfaces || []) {
    const ssid = n.iwinfo?.ssid || n.config?.ssid || 'Hidden', ap = !n.config?.mode || n.config.mode === 'ap';
    const band = ({ '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' })[r.config?.band] || '';
    if (!ap && r.up && n.iwinfo?.signal) link = { signal: n.iwinfo.signal, rate: n.iwinfo.bitrate ? n.iwinfo.bitrate * 1000 : null };
    wifi.push({ name: ssid, uplink: !ap, band, channel: n.iwinfo?.channel || r.config?.channel || '–', status: r.up ? 'Enabled' : 'Disabled' });
    if (!ap || !n.ifname) continue;
    for (const c of (await soft('iwinfo', 'assoclist', { device: n.ifname })).results || []) {
      const mac = (c.mac || '').toUpperCase(), h = hints[mac] || {};
      const lease = (leases.dhcp_leases || []).find(x => (x.macaddr || '').toUpperCase() === mac) || {};
      // Speed per device: the extender receives what the device uploads.
      const now = { t: Date.now(), rx: c.rx?.bytes, tx: c.tx?.bytes }, l = s.clients.get(mac), gap = l ? now.t - l.t : 0;
      const per = k => gap > 0 && now[k] >= l[k] ? (now[k] - l[k]) * 8000 / gap : null;
      clients.set(mac, now);
      devices.push({ ms: gap, time: c.connected_time ?? '', name: lease.hostname || h.name || '', ip: lease.ipaddr || h.ipaddrs?.[0] || '', mac, link: band ? band + ' Wi-Fi' : 'Wi-Fi', signal: c.signal != null ? c.signal + ' dBm' : '', down: per('tx'), up: per('rx') });
    }
  }
  s.clients = clients;
  const m = info.memory, disk = info.root, details = [];
  const add = (title, items) => { items = items.filter(i => i[1] != null && i[1] !== ''); if (items.length) details.push({ title, items: items.map(([k, v]) => [k, String(v)]) }); };
  add('System', [['Name', board.hostname], ['Model', board.model], ['Processor', board.system], ['Firmware', board.release?.description], ['Kernel', board.kernel], ['Load (1, 5, 15 min)', info.load?.map(x => (x / 65536).toFixed(2)).join(', ')]]);
  for (const i of dump.interface || []) if (i.interface !== 'loopback') add('Network: ' + i.interface, [['Status', i.up ? 'Up' : 'Down'], ['Type', i.proto], ['Address', i['ipv4-address']?.map(a => a.address + '/' + a.mask).join(', ')],
    ['Gateway', i.route?.find(r => r.target === '0.0.0.0')?.nexthop], ['DNS', i['dns-server']?.join(', ')]]);
  for (const [k, d] of Object.entries(devs)) if (d.link?.speed > 0) add('Port: ' + k, [['Link', d.link.carrier ? 'Connected' : 'No cable'], ['Speed', d.link.speed + ' Mbps'], ['Mode', d.link.duplex], ['MAC address', d.mac]]);
  // The real sockets. A port sends what its device downloads; the internet port receives it.
  const real = Object.keys(devs).filter(k => /^(lan|wan)\d*$/i.test(k)), jacks = (real.length ? real : Object.keys(devs).filter(k => /^eth\d$/.test(k) && devs[k].link?.speed != null)).sort().map(k => {
    const d = devs[k], wan = /^wan/i.test(k), on = !!d.link?.carrier, v = portRate(s, k, d.stats?.rx_bytes, d.stats?.tx_bytes);
    return { name: k.replace(/^(lan|wan)(\d*)$/i, (m, a, n) => a.toUpperCase() + (n && ' ' + n)), kind: wan ? 'wan' : 'lan', on, speed: on && d.link.speed > 0 ? d.link.speed : null, down: on ? wan ? v.rx : v.tx : 0, up: on ? wan ? v.tx : v.rx : 0 }; });
  // Blocking works only where this device really is the way to the internet, not as a plain extender.
  const rules = Object.entries(fw || {}), routes = !!main && !/^br-lan/.test(name), blocks = fw && routes && s.can.block ? rules.filter(([k, x]) => /^mynet_[0-9a-f]{12}$/.test(k) && x.enabled !== '0').map(([k]) => k.slice(6).toUpperCase().match(/../g).join(':')) : null;
  const forwards = fw && rules.filter(([, x]) => x['.type'] === 'redirect' && x.target !== 'SNAT' && x.enabled !== '0').map(([, x]) => ({ name: String(x.name || ''), port: String(x.src_dport || 'all'), to: String(x.dest_ip || 'this router') }));
  const audit = { forwards, openWifi: Object.values(radios).some(r => r.config) ? Object.values(radios).flatMap(r => r.up ? r.interfaces || [] : []).filter(n => (!n.config?.mode || n.config.mode === 'ap') && n.config?.encryption === 'none').map(n => n.config.ssid || 'Hidden') : null };
  const finger = { 'Port forwards': forwards && forwards.map(x => x.port + ' to ' + x.to).sort().join(', '), 'Firewall rules': fw && rules.filter(([k, x]) => x['.type'] === 'rule' && !/^mynet_/.test(k)).map(([, x]) => String(x.name || 'rule') + ' ' + (x.enabled === '0' ? 'off' : 'on')).sort().join(', '), DNS: main?.['dns-server'] ? [...main['dns-server']].sort().join(', ') : null };
  return { ms, link, vlans: s.slow?.vlans ?? null, can: s.can, jacks, blocks, routes, audit, finger, sets, total: st ? { down: st.rx_bytes, up: st.tx_bytes, name } : null, gateway: main?.route?.find(r => r.target === '0.0.0.0')?.nexthop || '', model: board.model || 'OpenWrt', firmware: board.release?.description || '', uptime: info.uptime ?? null,
    memory: m ? Math.round((1 - (m.available ?? m.free) / m.total) * 100) : null,
    disk: disk?.total ? Math.round(disk.used / disk.total * 100) : null, load: info.load ? (info.load[0] / 65536).toFixed(2) : null, details, wifi, down, up, devices };
}

const later2 = ms => new Promise(r => setTimeout(r, process.env.POLL ? Math.min(ms, 60) : ms));
// Turns one OpenWrt radio on or off. The router undoes it by itself after 60 seconds unless we confirm,
// and we confirm only when the internet route is still there.
let radioBusy = false;
async function setRadio(s, id, on) {
  if (radioBusy) throw new Refused('Another Wi-Fi change is still running.'); radioBusy = true;
  try {
    const route = async () => ((await ubus(s, 'network.interface', 'dump')).interface || []).some(i => i.up && i.route?.some(r => r.target === '0.0.0.0' && r.mask === 0));
    const all = Object.entries((await ubus(s, 'uci', 'get', { config: 'wireless' })).values || {}), radio = all.find(([k, x]) => k === id && x['.type'] === 'wifi-device'), nets = all.filter(([, x]) => x['.type'] === 'wifi-iface' && x.device === id);
    if (!radio) throw new Refused('This Wi-Fi was not found on the router.');
    if (nets.some(([, x]) => x.mode && x.mode !== 'ap')) throw new Refused('This Wi-Fi is locked, because it carries your internet or links to another router.');
    if (on) {
      if (!nets.length) throw new Refused('No network is set up on this Wi-Fi yet. Set it up on the router’s own page first.');
      if (nets.some(([, x]) => !/psk|sae|wpa/.test(x.encryption || '') || (!/^wpa/.test(x.encryption) && String(x.key || '').length < 8))) throw new Refused('This Wi-Fi has no password set, so anyone could join. Set a password on the router’s own page first.');
    }
    const had = await route(), put = (section, disabled) => ubus(s, 'uci', 'set', { config: 'wireless', section, values: { disabled } });
    try {
      if (on && nets.every(([, x]) => x.disabled === '1')) for (const [k] of nets) await put(k, '0');
      await put(id, on ? '0' : '1');
    } catch (e) { await ubus(s, 'uci', 'revert', { config: 'wireless' }).catch(() => {}); throw e; }
    await ubus(s, 'uci', 'apply', { rollback: true, timeout: 60 });
    for (let i = 0; i < 8; i++) {
      await later2(5000);
      const good = await (async () => { if (had && !await route()) return false; return !!((await ubus(s, 'luci-rpc', 'getWirelessDevices'))[id]?.up) === on; })().catch(() => false);
      if (good) { await ubus(s, 'uci', 'confirm'); s.slow = null; return; }
    }
    await ubus(s, 'uci', 'rollback').catch(() => {}); s.slow = null;
    throw new Refused('The change did not work well, so the router put its old settings back.');
  } finally { radioBusy = false; }
}

// Blocks or unblocks devices with one named firewall rule each. The router undoes it by itself after
// 60 seconds unless we confirm, and we confirm only when the internet route is still there.
async function wrtBlock(s, macs, on) {
  if (radioBusy) throw new Refused('Another change is still running.'); radioBusy = true;
  try {
    const rules = async () => (await ubus(s, 'uci', 'get', { config: 'firewall' })).values || {}, idOf = m => 'mynet_' + m.replace(/:/g, '').toLowerCase(), old = await rules(); let n = 0;
    const route = async () => ((await ubus(s, 'network.interface', 'dump')).interface || []).some(i => i.up && i.route?.some(r => r.target === '0.0.0.0' && r.mask === 0)), had = await route();
    try {
      for (const m of macs) {
        const x = old[idOf(m)];
        if (on && !x) { await ubus(s, 'uci', 'add', { config: 'firewall', type: 'rule', name: idOf(m), values: { name: 'My Network block ' + m, src: '*', dest: '*', src_mac: m, proto: 'all', target: 'REJECT' } }); n++; }
        else if (on && x.enabled === '0') { await ubus(s, 'uci', 'set', { config: 'firewall', section: idOf(m), values: { enabled: '1' } }); n++; }
        else if (!on && x) { await ubus(s, 'uci', 'delete', { config: 'firewall', section: idOf(m) }); n++; }
      }
    } catch (e) { await ubus(s, 'uci', 'revert', { config: 'firewall' }).catch(() => {}); throw e; }
    if (n) {
      await ubus(s, 'uci', 'apply', { rollback: true, timeout: 60 }); let good = false;
      for (let i = 0; i < 6 && !good; i++) { await later2(4000); good = await route().then(x => x || !had, () => false); }
      if (!good) { await ubus(s, 'uci', 'rollback').catch(() => {}); s.slow = null; throw new Refused('The change did not work well, so the router put its old settings back.'); }
      await ubus(s, 'uci', 'confirm');
    }
    const now = await rules(); s.slow = null; return macs.map(m => !!now[idOf(m)] && now[idOf(m)].enabled !== '0');
  } finally { radioBusy = false; }
}

// ---------- any other router: no password, only what it shows to every device at home ----------
const SSDP = Number(process.env.SSDP_PORT || 1900), SCAN = process.env.POLL ? 500 : 45000, STAY = process.env.POLL ? 2500 : 180000;
const nap = ms => new Promise(r => setTimeout(r, ms)), num4 = a => a.split('.').reduce((n, x) => n * 256 + +x, 0), near24 = (a, b) => String(a).split('.').slice(0, 3).join('.') === b.split('.').slice(0, 3).join('.');
const tag = (xml, name) => { const m = new RegExp(`<(?:\\w+:)?${name}(?:\\s[^>]*)?>([^<]*)<`).exec(xml || ''); return m ? text(m[1]).slice(0, 200) : ''; };
const xmlText = async (url, opts = {}) => { const r = await fetch(url, { ...opts, redirect: 'error', signal: AbortSignal.timeout(5000) }); const t = await r.text(); if (!r.ok || t.length > 500000) throw new Error('UPnP answered ' + r.status); return t; };
// Asks the router itself where its UPnP description is. Answers from, or pointing to, anything else are ignored.
function askUpnp(ip) {
  return new Promise(done => {
    const s = dgram.createSocket('udp4'), end = v => { clearTimeout(t); try { s.close(); } catch {} done(v); }, t = setTimeout(end, process.env.POLL ? 600 : 2500, null);
    s.on('error', () => {});
    s.on('message', (m, from) => { try { const u = new URL(/^location:\s*(\S+)/im.exec(String(m))[1]); if (from.address === ip && u.hostname === ip && u.protocol === 'http:') end(u.href); } catch {} });
    for (const to of [ip, '239.255.255.250']) for (const st of ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:device:InternetGatewayDevice:2', 'upnp:rootdevice'])
      s.send(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ${st}\r\n\r\n`, SSDP, to, () => {});
  });
}
async function findUpnp(ip) {
  const at = await askUpnp(ip); if (!at) return null;
  const xml = await xmlText(at), services = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/g)].map(m => ({ type: tag(m[1], 'serviceType'), url: tag(m[1], 'controlURL') })), base = tag(xml, 'URLBase') || at;
  const pick = re => { const s = services.find(x => re.test(x.type)); if (!s) return null; const u = new URL(s.url, base); return u.hostname === ip && u.protocol === 'http:' ? { type: s.type, url: u.href } : null; };
  return { name: tag(xml, 'friendlyName').slice(0, 60), maker: tag(xml, 'manufacturer').slice(0, 60), model: (([a, b]) => b.includes(a) ? b : (a + ' ' + b).trim())([tag(xml, 'modelName'), tag(xml, 'modelNumber')]).slice(0, 60),
    common: pick(/:WANCommonInterfaceConfig:/), wan: pick(/:WANIPConnection:/) || pick(/:WANPPPConnection:/) };
}
// Only questions are asked. Nothing on the router is changed.
const askWan = (s, what) => xmlText(s.url, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${s.type}#${what}"` },
  body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${what} xmlns:u="${s.type}"></u:${what}></s:Body></s:Envelope>` });
const run = (cmd, args) => new Promise(done => execFile(cmd, args, { windowsHide: true, timeout: 8000 }, (e, out) => done(e ? null : String(out))));
function ownNet(ip) {
  for (const i of Object.values(os.networkInterfaces()).flat()) if (i.family === 'IPv4' && !i.internal) {
    const size = 2 ** (32 - i.netmask.split('.').reduce((n, x) => n + (+x).toString(2).replace(/0/g, '').length, 0));
    if (size > 2 && Math.floor(num4(i.address) / size) === Math.floor(num4(ip) / size)) return i;
  }
  return null;
}
// The list this computer keeps of who answers on the home network: [IP, MAC]
async function neighbours() {
  const out = process.env.ARP || process.platform === 'linux' ? await fs.promises.readFile(process.env.ARP || '/proc/net/arp', 'utf8').catch(() => '') : await run('arp', ['-a']) || '';
  return out.split('\n').map(l => { const m = /(\d+\.\d+\.\d+\.\d+)\s+(?:0x\w+\s+0x(\w+)\s+)?((?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2})/i.exec(l); return m && (m[2] == null || parseInt(m[2], 16) & 2) ? [m[1], m[3].replace(/-/g, ':').toUpperCase()] : null; })
    .filter(x => x && x[1] !== '00:00:00:00:00:00' && !(parseInt(x[1].slice(0, 2), 16) & 1));       // no empty or group addresses
}
// One tiny packet to each address makes this computer check who is there.
async function sweep(ip) {
  const s = dgram.createSocket('udp4'), base = ip.split('.').slice(0, 3).join('.') + '.'; s.on('error', () => {});
  for (let i = 1; i < 255; i++) { s.send(Buffer.alloc(1), 9, base + i, () => {}); if (i % 32 === 0) await nap(40); }
  await nap(200); s.close();
}
async function scan(s, ip) {
  const own = ownNet(ip); s.near = !!own || !!process.env.ARP; if (!s.near) return;
  if (!process.env.ARP) { await sweep(ip); await nap(s.seen.size ? 8000 : 1500); }     // later checks wait until old entries are gone
  const now = Date.now(), list = await neighbours();
  if (own) for (const i of Object.values(os.networkInterfaces()).flat()) if (i.family === 'IPv4' && !i.internal) list.push([i.address, i.mac.toUpperCase(), HA ? 'Home Assistant' : os.hostname()]);
  for (const [at, mac, name] of list) {
    if (near24(at, ip) && isMac(mac) && !name) noteOwner(at, mac);
    if (!near24(at, ip) || !isMac(mac)) continue;
    if (at === ip) { s.mac = mac; continue; }
    const old = s.seen.get(mac); if (old?.last === now) continue;
    s.seen.set(mac, { ...old, ip: at, last: now, ...(name && { name, asked: Infinity }) });
  }
  s.seen.delete(s.mac); for (const [mac, x] of s.seen) if (now - x.last > STAY) s.seen.delete(mac);
  // Most routers know the names of their devices.
  const names = new dns.promises.Resolver({ timeout: 1500, tries: 1 }); names.setServers([ip]);
  const todo = [...s.seen.values()].filter(x => now - (x.asked || 0) > (x.name ? 1800000 : 600000));
  for (let i = 0; i < todo.length; i += 16) await Promise.all(todo.slice(i, i + 16).map(async x => { x.asked = now; const n = (await names.reverse(x.ip).catch(() => []))[0]?.split('.')[0]; if (n && !/^\d+$/.test(n)) x.name = n.slice(0, 60); }));
}
const scanNow = (s, ip) => s.job ??= scan(s, ip).catch(e => console.error('Looking for devices:', e.message)).finally(() => { s.job = null; });
async function answers(ip, port) {
  const one = p => new Promise(done => { const c = net.connect({ host: ip, port: p }), end = v => { c.destroy(); done(v); }; c.setTimeout(2000, () => end(false)); c.on('connect', () => end(true)); c.on('error', e => end(e.code === 'ECONNREFUSED')); });
  const ports = port ? [+port] : [80, 443, 53]; if ((await Promise.all(ports.map(one))).includes(true)) return true;
  return /ttl=/i.test(await run('ping', process.platform === 'win32' ? ['-n', '1', '-w', '1500', ip] : ['-c', '1', '-W', '2', ip]) || '');
}
// Many routers count only to 4 GB and then start again. A restart also starts at zero, but then the connection is new.
const BIG = 2 ** 32, wrapped = (last, now, since, gap) => now < last && last > BIG / 2 && last < BIG && !(since != null && since * 1000 < gap + 5000);
// Devices that another router here already shows, with more detail.
function elsewhere(k) {
  const out = new Set(), add = r => { for (const d of active[r.id]?.data?.devices || []) out.add(d.mac); }, at = settings.routers.findIndex(r => r.id === k);
  settings.routers.forEach((r, i) => { if (r.id !== k && (r.kind !== 'other' || i < at)) add(r); }); return out;
}
async function otherStatus(s) {
  const r = router(s.k), [ip, port] = r.address.split(':'), t = Date.now();
  if (!s.upnp && t - (s.asked || 0) > (process.env.POLL ? 1500 : 120000)) { s.asked = t; s.upnp = await findUpnp(ip).catch(() => null); s.bad = 0; s.slow = null; }
  if (t - (s.scanned || 0) > SCAN) { s.scanned = t; const job = scanNow(s, ip); if (!s.first) { s.first = true; await job; } }
  let count = null;
  if (s.upnp?.common) try {
    const [rx, tx] = (await Promise.all(['Received', 'Sent'].map(async x => tag(await askWan(s.upnp.common, 'GetTotalBytes' + x), 'NewTotalBytes' + x)))).map(v => v === '' ? NaN : +v < 0 ? +v + BIG : +v);
    if (Number.isFinite(rx) && Number.isFinite(tx)) count = { t: Date.now(), rx, tx }; else s.upnp.common = null;
    s.bad = 0;
  } catch { if (++s.bad >= 3) s.upnp = null; }
  if (!s.slow || t - s.slow.t > 30000) {
    const w = s.upnp?.wan, q = async (x, what) => x ? askWan(x, what).catch(() => '') : '';
    const [st, ext, line] = await Promise.all([q(w, 'GetStatusInfo'), q(w, 'GetExternalIPAddress'), q(s.upnp?.common, 'GetCommonLinkProperties')]);
    s.slow = { t, state: tag(st, 'NewConnectionStatus'), uptime: tag(st, 'NewUptime'), ip: tag(ext, 'NewExternalIPAddress'), down: +tag(line, 'NewLayer1DownstreamMaxBitRate') || 0, up: +tag(line, 'NewLayer1UpstreamMaxBitRate') || 0 };
  }
  if (!count && t - (s.there || 0) > (process.env.POLL ? 300 : 15000)) { if (!await answers(ip, port)) throw new Error('no answer'); s.there = t; }
  if (s.found === undefined) { s.found = null; whichBrand(r.address).then(x => { s.found = x; }, () => {}); }
  const w = s.slow, since = w.uptime === '' || !Number.isFinite(+w.uptime) ? null : +w.uptime + (Date.now() - w.t) / 1000; let down = null, up = null;
  if (count) {                                       // speed over the last 10 seconds, because some routers count in steps
    const l = s.marks.at(-1), full = (m, x) => m[x] + m[x + 'w'] * BIG; count.rxw = l?.rxw || 0; count.txw = l?.txw || 0;
    if (l) for (const x of ['rx', 'tx']) if (count[x] < l[x]) { if (wrapped(l[x], count[x], since, count.t - l.t)) count[x + 'w']++; else s.marks = []; }
    s.marks.push(count); while (s.marks.length > 2 && count.t - s.marks[1].t >= 10000) s.marks.shift();
    const a = s.marks[0], per = x => Math.max(0, full(count, x) - full(a, x)) * 8000 / (count.t - a.t); if (count.t > a.t) { down = per('rx'); up = per('tx'); }
  }
  // Names and devices from router integrations in Home Assistant, if there are any.
  const skip = s.brand ? new Set() : elsewhere(s.k), names = new Map(found.trackers.filter(x => x.name).map(x => [x.mac, x.name])), devices = new Map();
  for (const [mac, x] of s.seen) devices.set(mac, { name: names.get(mac) || x.name || '', ip: x.ip });
  for (const x of found.trackers) if (x.home && x.ip && near24(x.ip, ip) && x.ip !== ip && !devices.has(x.mac)) devices.set(x.mac, { name: x.name, ip: x.ip });
  const near = !!s.near || devices.size > 0, mbps = v => v ? Math.round(v / 1e6) + ' Mbps' : '', u = s.upnp;
  const details = [{ title: 'Router', items: [['Name', u?.name], ['Maker', u?.maker], ['Model', u?.model], ['MAC address', s.mac]] },
    { title: 'Internet', items: [['Status', w.state], ['Address', w.ip], ['Line speed down', mbps(w.down)], ['Line speed up', mbps(w.up)]] },
    { title: 'What this router shares', items: [['Total speed', count ? 'Yes' : 'No. Turn on UPnP in the router to see it'], ['Devices', near ? 'Yes' : 'No. This app is on another network'], ['Speed per device', 'No']] }]
    .map(g => ({ ...g, items: g.items.filter(i => i[1]) })).filter(g => g.items.length);
  return { found: s.found, audit: { upnp: s.upnp?.wan ? true : null }, ms: 0, total: count ? { down: count.rx, up: count.tx, name: 'upnp', wrap: true, since } : null, counted: !!count, near, internet: w.state || (quality.online == null ? '' : quality.online ? 'Connected' : 'Down'),
    ip: w.ip, uptime: since, firmware: u?.model || u?.name || '', gateway: '', wifi: [], down, up, details,
    devices: [...devices].filter(([mac]) => !skip.has(mac) && mac !== s.mac).map(([mac, x]) => ({ name: x.name, ip: x.ip, mac, link: 'Home network', signal: '', time: '', up: null, down: null, ms: 0 })) };
}
// ---------- Netlink fibre routers (HGU) ----------
// Their login page asks for a code. You type it, or you allow this app to fill it in for a router of your own (off at first).
// The router remembers who logged in, so a login is needed again only after the router ends it.
const AUTO = Symbol('use the login that is still open, or log in'), FRESH = Symbol('always log in, so a new password is really checked');
class NeedsCode extends Refused {}
async function hgu(s, p, opts = {}) {
  const r = await fetch(s.base + p, { ...opts, redirect: 'manual', signal: AbortSignal.timeout(12000) });
  return { status: r.status, html: new TextDecoder('gbk').decode(await r.arrayBuffer()) };
}
const isHguLogin = h => /\/boaform\/admin\/formLogin/i.test(h);
// A status page, or LoggedOut when the router shows something else.
async function hguPage(s, p, mark) {
  const r = await hgu(s, '/' + p); if (r.status >= 500) throw new Error('answered ' + r.status);
  if (r.status !== 200 || isHguLogin(r.html) || !mark.test(r.html)) throw new LoggedOut(); return r.html;
}
const hguForms = new Map();                        // router -> the login form that is waiting for its code
async function hguCode(k) {
  const r = await hgu({ base: 'http://' + router(k).address }, '/admin/login.asp'); if (!isHguLogin(r.html)) throw new Refused('This router did not show the Netlink login page.');
  const field = n => (new RegExp(`name=['"]?${n}['"]?[^>]*value=['"]([^'"]*)['"]`, 'i').exec(r.html) || [])[1] || '';
  const code = /verificationenable\s*=\s*"0"/.test(r.html) ? '' : (/getElementById\(['"]check_code['"]\)\.value\s*=\s*['"]([^'"]{1,12})['"]/.exec(r.html) || [])[1];
  if (code == null) throw new Refused('This Netlink shows its code in a way this app does not know.');
  hguForms.set(k, { token: field('csrftoken'), needed: !!code, t: Date.now() }); return { code };
}
async function hguLogin(base, password, user, k, code) {
  if (code === AUTO || code === FRESH) {
    const s = { base, k, seen: new Map(), marks: [] }; if (code === AUTO && await hguPage(s, 'status_device_basic_info.asp', /Firmware Version/i).then(() => true, e => { if (e instanceof LoggedOut) return false; throw e; })) return s;
    // Two tries with a new code each. More could make the router lock the login.
    for (let i = 1; ; i++) {
      let c; try { c = (await hguCode(k)).code; } catch (e) { if (e instanceof Refused && /in a way/.test(e.message)) throw new NeedsCode(e.message); if (e instanceof Refused) throw new Error(e.message); throw e; }
      try { const done = await hguLogin(base, password, user, k, c); done.auto = Date.now(); return done; } catch (e) { if (!(e instanceof Refused) || i >= 2) throw e; }
    }
  }
  const s = { base, k, seen: new Map(), marks: [] }, inside = () => hguPage(s, 'status_device_basic_info.asp', /Firmware Version/i).then(() => true, e => { if (e instanceof LoggedOut) return false; throw e; });
  if (code === undefined) { if (await inside()) return s; throw new NeedsCode('The router asks for its code. Type the code you see here.'); }
  const f = hguForms.get(k); hguForms.delete(k); if (!f || Date.now() - f.t > 600000) throw new Refused('The code is too old. Type the new one.');
  if (f.needed && !code) throw new Refused('Type the code you see here.');
  await hgu(s, '/boaform/admin/formLogin', { method: 'POST', headers: { Referer: base + '/admin/login.asp' }, body: new URLSearchParams({ username1: user, psd1: password, verification_code: code, username: user, psd: password, sec_lang: '0', loginSelinit: '', ismobile: '', csrftoken: f.token }) });
  if (!await inside()) throw new Refused('The router did not accept this. Check the username, password and code.');
  return s;
}
const items = (html, list) => [...html.matchAll(new RegExp(list + '\\.push\\(new it_nr\\(([\\s\\S]*?)\\)\\);', 'g'))].map(m => Object.fromEntries([...m[1].matchAll(/new it\("(\w+)",\s*(?:"([^"]*)"|(-?[\d.]+))\)/g)].map(x => [x[1], text(x[2] ?? x[3])])));
const cells = html => Object.fromEntries([...html.matchAll(/<th[^<]*?(?:>|(?=\s[A-Z]))\s*([A-Z][^<>]*?)\s*<\/th>\s*<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => [text(m[1]), text(m[2])]));
const upMac = m => { const x = String(m || '').replace(/[^0-9a-f]/gi, '').toUpperCase(); return x.length === 12 ? x.match(/../g).join(':') : ''; };
const num1 = v => /\d/.test(v || '') ? parseFloat(/-?\d[\d.]*/.exec(v)[0]) : null;
// One conversation with the router at a time, so reading never mixes with a change.
const inTurn = (s, job) => { const p = (s.line || Promise.resolve()).then(job); s.line = p.catch(() => {}); return p; };
const attrOf = (tagText, n) => { const m = new RegExp('\\s' + n + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s"\'>]*))', 'i').exec(tagText); return m ? (m[1] ?? m[2] ?? m[3] ?? '').replace(/&(?:#(\d+)|(\w+));/g, (x, d, w) => d ? String.fromCodePoint(+d) : ENT[w] ?? x) : null; };
const hguToken = html => (/name=['"]?csrftoken['"]?[^>]*value=['"]([^'"]*)['"]/i.exec(html) || [])[1] || '';
async function hguSend(s, to, from, fields) {
  const r = await hgu(s, to, { method: 'POST', headers: { Referer: s.base + from }, body: new URLSearchParams(fields) });
  if (isHguLogin(r.html)) throw new LoggedOut(); if (r.status >= 400) throw new Refused('The router did not accept this.');
}
// Its Wi-Fi networks: number 0 and 1, usually 5 GHz and 2.4 GHz.
function hguNets(html) {
  const get = (n, i) => { const m = [...html.matchAll(new RegExp(n + '\\[' + i + '\\]\\s*=\\s*(?:\'((?:[^\'\\\\]|\\\\.)*)\'|(\\d+))', 'g'))].at(-1); return m ? m[1] ?? m[2] : null; };
  return [0, 1].map(i => ({ i, name: get('ssid_drv', i), band: { 1: '2.4 GHz', 2: '5 GHz' }[get('Band2G5GSupport', i)], off: get('wlanDisabled', i), channel: get('channel_drv', i) })).filter(n => n.band && n.off != null).map(n => ({ i: n.i, name: n.name || n.band, band: n.band, channel: n.channel || '–', on: n.off === '0' }));
}
// Fills in the router's own Wi-Fi form with the values it shows, as its page does.
function hguWifiForm(html, i, over = {}) {
  const out = {}, last = html.slice(html.lastIndexOf('<script')), set = (n, how) => (new RegExp('wlanSetup\\.' + n + '\\.' + how + '\\s*=\\s*"?(\\d+)').exec(last) || [])[1];
  const boxes = new Map([...html.matchAll(/<input\b[^>]*>/gi)].map(m => [attrOf(m[0], 'name'), m[0]])), value = n => attrOf(boxes.get(n) || '', 'value') || '', picks = {};
  for (const [, head, body] of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) { const n = attrOf(' ' + head, 'name'), all = [...body.matchAll(/<option\b([^>]*)>/gi)].map(m => ({ v: attrOf(' ' + m[1], 'value') || '', on: /\bselected\b/i.test(m[1]) })), at = set(n, 'selectedIndex'); picks[n] = set(n, 'value') ?? (at != null ? all[+at]?.v : null) ?? (all.find(o => o.on) || all[0])?.v ?? ''; }
  const ssid = over.ssid ?? value('ssid'), chan = over.chan ?? ([...html.matchAll(/defaultChan\s*=\s*(\d+)/g)].at(-1) || [])[1], band = +picks.band, two = value('Band2G5GSupport') === '1';
  if (value('wlan_idx') !== String(i)) throw new Refused('The router opened another Wi-Fi than the one you chose, so nothing was changed.');
  // Without these the Wi-Fi could not be turned on again in the same way.
  if (!ssid || /[^\x20-\x7e]/.test(ssid) || !Number.isInteger(band) || picks.band === '' || chan == null || !picks.regdomain_demo) throw new Refused('This router’s Wi-Fi page is different from the one this app knows, so nothing was changed.');
  const b = band + 1; let basic = b & 1 ? 15 : 0, oper = basic; if (b & 6) { oper |= 0xff0; if (!(b & 1)) basic = 0x1f0; } if (b & 8) { if (!(b & 3)) oper |= 0xfff; basic = b & 1 ? 15 : b & 2 ? 0x1f0 : 15; } oper |= basic;
  const same = { 'submit-url': value('submit-url') || '/admin/wlbasic.asp', save: 'Apply Changes' }, tail = { wlan_idx: String(i), Band2G5GSupport: value('Band2G5GSupport'), wlanBand2G5GSelect: value('wlanBand2G5GSelect'), dfs_enable: value('dfs_enable'), csrftoken: hguToken(html) };
  Object.assign(out, { band: picks.band, mode: picks.mode || '0', ssid }); for (const n of ['wlHide', 'wl_access', 'wl_wmm_func', 'shortGI0', 'powerincrease', 'powersaving']) if (/\schecked\b/i.test(boxes.get(n) || '')) out[n] = 'ON';
  Object.assign(out, { chanwid: picks.chanwid, ...(two && chan !== '0' && { ctlband: picks.ctlband }), chan, txpower: picks.txpower, wl_limitstanum: picks.wl_limitstanum || '0', wl_stanum: value('wl_stanum'), regdomain_demo: picks.regdomain_demo });
  return { on: { ...out, ...same, basicrates: String(basic), operrates: String(oper), ...tail }, off: { wlanDisabled: 'ON', wl_limitstanum: picks.wl_limitstanum || '0', wl_stanum: value('wl_stanum'), ...same, basicrates: '0', operrates: '0', ...tail } };
}
async function hguWifi(s, band, on) {
  const read = async () => hguNets(await hguPage(s, 'status_wlan_info_11n.asp', /RSSI/)).find(n => n.band === band), net = await read(); if (!net) throw new Refused('This router does not show this Wi-Fi.');
  if (net.on === on) return true;
  if (!on && ownMacs().some(m => s.mid?.wifi.has(m))) throw new Refused('My Network itself uses this router’s Wi-Fi. Turning it off could cut it off for good.');
  await hgu(s, '/boaform/formWlanRedirect?redirect-url=/wlbasic.asp&wlan_idx=' + net.i);
  const form = hguWifiForm(await hguPage(s, 'wlbasic.asp', /formWlanSetup/), net.i); let sent = null;
  try { await hguSend(s, '/boaform/admin/formWlanSetup', '/wlbasic.asp', on ? form.on : form.off); } catch (e) { if (e instanceof LoggedOut || e instanceof Refused) throw e; sent = e; }      // it can take long to answer
  for (const ms of [2000, 5000, 8000, 10000]) { await later2(ms); if ((await read().catch(() => null))?.on === on) return true; }
  if (sent) throw sent; return false;
}
// The router's own list of blocked devices. This app never turns that list on by itself:
// in white list mode an empty list would lock everybody out of the router.
const hguFilter = html => ({ on: /macFilterEnble\s*=\s*true/.test(html), black: /macFilterMode\s*=\s*false/.test(html), rules: [...html.matchAll(/push\(new it_nr\("([^"]*)"((?:,\s*new it\("\w+",\s*(?:"[^"]*"|-?\d+)\))*)\)\)/g)].map(m => ({ name: m[1], kv: [...m[2].matchAll(/new it\("(\w+)",\s*(?:"([^"]*)"|(-?\d+))\)/g)].map(x => [x[1], x[2] ?? +x[3]]) })).map(r => ({ ...r, mac: upMac(r.kv.find(x => x[0] === 'mac')?.[1]) })) });
const hguList = html => { const x = hguFilter(html); return x.on && x.black ? x.rules.map(r => r.mac).filter(Boolean) : null; };
const packed = v => typeof v === 'number' ? 'i' + v + 'e' : v.length + ':' + v;
async function hguBlock(s, macs, on) {
  const LIST = 'secu_macfilter_src.asp', page = () => hguPage(s, LIST, /formRteMacFilter/); let html = await page();
  for (const mac of macs) {
    const x = hguFilter(html), has = x.rules.filter(r => r.mac === mac); if (!x.on || !x.black) throw new Refused(hguWhy(s, x)); if (on === !!has.length) continue;
    if (on) await hguSend(s, '/boaform/admin/formRteMacFilter', '/secu_macfilter_src_add.asp', { mac: mac.replace(/:/g, '-').toLowerCase(), action: 'ad', 'submit-url': '/' + LIST, csrftoken: hguToken(await hguPage(s, 'secu_macfilter_src_add.asp', /formRteMacFilter/)) });
    else await hguSend(s, '/boaform/admin/formRteMacFilter', '/' + LIST, { macFilterEnble: 'on', macFilterMode: 'off', action: 'rm', bcdata: 'l' + has.map(r => 'd' + [['name', r.name], ...r.kv].map(([k, v]) => packed(k) + packed(v)).join('') + 'e').join('') + 'e', 'submit-url': s.base + '/' + LIST, csrftoken: hguToken(html) });
    await later2(1000); html = await page();
  }
  s.filter = hguFilter(html); const now = hguList(html) || []; return macs.map(m => now.includes(m));
}
const hguWhy = (s, x) => !x ? 'This Netlink has no list of blocked devices that this app knows.' : !x.on ? 'To block devices, turn on the router’s own block list once. Open ' + s.base + '/secu_macfilter_src.asp, choose Enable and keep BlackList. Never apply an empty Whitelist: it locks everybody out.' : 'The router’s MAC filter is not in BlackList mode. This app does not touch it, because a white list can lock everybody out.';
async function hguReboot(s) {
  const html = await hguPage(s, 'mgm_dev_reboot.asp', /formReboot/);
  try { await hguSend(s, '/boaform/admin/formReboot', '/mgm_dev_reboot.asp', { 'submit-url': '/mgm_dev_reboot.asp', csrftoken: hguToken(html) }); } catch (e) { if (e instanceof LoggedOut || e instanceof Refused) throw e; }      // no answer: it is already restarting
}
// Reads the safety pages. Nothing is changed.
const SERVICES = { telnet: 'Telnet', ftp: 'FTP', web: 'its web page', https: 'its web page (HTTPS)', ssh: 'SSH', tftp: 'TFTP' };
async function hguAudit(s) {
  const get = (p, mark) => hguPage(s, p, mark).catch(() => null), flag = (h, re) => h == null ? null : re.test(h), picked = (h, name) => h == null ? null : [...h.matchAll(/<input\b[^>]*>/gi)].some(m => attrOf(m[0], 'name') === name && attrOf(m[0], 'value') === '1' && /\schecked\b/i.test(m[0]));
  const acc = await get('rmtacc.asp', /formSAC/), level = await get('secu_firewall_level.asp', /filterLevel/), dos = await get('secu_firewall_dosprev.asp', /dosEnble/), upnp = await get('app_upnp.asp', /formUpnp/), dmz = await get('fw-dmz.asp', /dmzcap/), nat = await get('app_nat_vrtsvr_cfg.asp', /formVrtsrv/), mac = await get('secu_macfilter_src.asp', /formRteMacFilter/);
  s.filter = mac && hguFilter(mac);
  return { t: Date.now(), remote: acc && Object.keys(SERVICES).filter(x => new RegExp('\\bw_' + x + '\\.checked\\s*=\\s*(true|1)').test(acc) || [...acc.matchAll(/<input\b[^>]*>/gi)].some(m => attrOf(m[0], 'name') === 'w_' + x && /\schecked\b/i.test(m[0]))),
    low: flag(level, /filterLevel\s*=\s*0/), dosOff: flag(dos, /dosEnble\s*=\s*false/), upnp: picked(upnp, 'daemon'), dmz: picked(dmz, 'dmzcap'),
    forwards: nat && hguFilter(nat).rules.map(r => Object.fromEntries(r.kv)).filter(x => +x.enable === 1).map(x => ({ name: String(x.svrName || ''), port: x.wanStartPort === x.wanEndPort ? String(x.wanStartPort) : x.wanStartPort + '-' + x.wanEndPort, to: String(x.serverIp || '') })) };
}
// How busy each Wi-Fi device is. The Netlink counts packets for each one, not bytes, so this is a level from 0 to 3 and never a speed.
const busy = (n, sec) => { const v = n / sec; return v >= 100 ? 3 : v >= 10 ? 2 : v >= .3 ? 1 : 0; };
async function hguActivity(s) {
  const out = new Map(), t = Date.now(); if (t < (s.noCount || 0)) return out; const now = new Map();
  try {
    for (const n of s.mid.nets) if (n.on) for (const [row] of (await hguPage(s, 'admin/wlstatbl.asp?wlan_idx=' + n.i, /Tx Packets/i)).matchAll(/<tr class="tbl_body">[\s\S]*?<\/tr>/g)) {
      const c = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => text(m[1])), mac = upMac(c[0]); if (mac && /^\d+$/.test(c[1]) && /^\d+$/.test(c[2])) now.set(mac, { t: Date.now(), tx: +c[1], rx: +c[2] });
    }
  } catch { s.noCount = t + 600000; s.packs = null; return out; }      // this model has no such page, or the login ended: the next page tells
  return levels(s, now);
}
async function hguStatus(s) {
  const [ip] = router(s.k).address.split(':'), t = Date.now();
  // One page at a time, to go easy on the router. Only status pages are read.
  const pon = cells(await hguPage(s, 'status_epon.asp', /Rx Power/i)), rx = +pon['Rx Bytes'], tx = +pon['Tx Bytes'];
  const lan = await hguPage(s, 'status_ethernet_info.asp', /ethers/);
  if (!s.mid || t - s.mid.t > 15000) {
    const wl = await hguPage(s, 'status_wlan_info_11n.asp', /RSSI/);
    const wifi = new Map(); for (const [row] of wl.matchAll(/<tr class="tbl_body">[\s\S]*?<\/tr>/g)) { const c = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(m => text(m[1])), mac = upMac(c[0]); if (mac && /^-?\d+$/.test(c[4])) wifi.set(mac, +c[4]); }
    s.mid = { t, wifi, nets: hguNets(wl) };
    // Remembered for 10 minutes: a phone that just left the Wi-Fi still answers for a while and is not on a cable.
    s.onWifi ??= new Map(Object.entries(usage.known).filter(([, x]) => x.router === s.k && x.link === 'Wi-Fi').map(([mac, x]) => [mac, x.last])); for (const mac of wifi.keys()) s.onWifi.set(mac, t);
  }
  const active = await hguActivity(s);
  const ports = items(lan, 'ethers'), leases = new Map(items(lan, 'clts').map(c => [upMac(c.macAddr), { ip: c.ipAddr, name: /^(wlan|eth|br|usb)\d*$|^unknown$/i.test(c.devname) ? '' : c.devname }])), link = [...lan.matchAll(/(Port_\d+)\s*(?:<[^>]*>\s*)+(\w+)\s*(?:<[^>]*>\s*)+(\d+\s*M)?/g)].map(m => [m[1].replace('_', ' '), m[2] === 'up' ? 'Connected' + (m[3] ? ', ' + m[3].replace(/\s*M$/, ' Mbps') : '') : 'No cable']);
  const jacks = [{ name: 'Fibre', kind: 'fibre', on: /^registered/i.test(pon['Connect state'] || ''), speed: null, down: null, up: null }, ...link.map(([name, state]) => { const p = ports.find(x => x.ifname.replace('_', ' ') === name), on = state !== 'No cable', v = portRate(s, name, +p?.rx_bytes, +p?.tx_bytes); return { name: name.replace('Port', 'LAN'), kind: 'lan', on, speed: parseInt(/(\d+) Mbps/.exec(state)?.[1]) || null, down: on ? v.tx : 0, up: on ? v.rx : 0 }; })];
  if (!s.slow || t - s.slow.t > 60000) s.slow = { t, info: cells(await hguPage(s, 'status_device_basic_info.asp', /Firmware Version/i)), wan: items(await hguPage(s, 'status_net_connet_info.asp', /WAN Status/i), 'links') };
  if (t - (s.scanned || 0) > SCAN) { s.scanned = t; const job = scanNow(s, ip); if (!s.first) { s.first = true; await job; } }
  s.turns = (s.turns || 0) + 1; if (s.turns > 1 && t - (s.audit?.t || 0) > (process.env.POLL ? 900 : 600000)) s.audit = await hguAudit(s);
  const { wifi, nets } = s.mid, { info, wan } = s.slow, net = wan.find(w => w.strStatus === 'up' && w.gateway) || wan[0] || {}, ok = Number.isFinite(rx) && Number.isFinite(tx); let down = null, up = null;
  if (ok) {
    const now = { t: Date.now(), rx, tx }, l = s.marks.at(-1); if (l && (rx < l.rx || tx < l.tx)) s.marks = [];
    s.marks.push(now); while (s.marks.length > 2 && now.t - s.marks[1].t >= 10000) s.marks.shift();
    const a = s.marks[0]; if (now.t > a.t) { down = (rx - a.rx) * 8000 / (now.t - a.t); up = (tx - a.tx) * 8000 / (now.t - a.t); }
  }
  Object.assign(jacks[0], { down, up }); const a = s.audit, w = a?.forwards;
  const names = new Map(found.trackers.filter(x => x.name).map(x => [x.mac, x.name])), macs = new Set([...wifi.keys(), ...s.seen.keys()]), power = v => /-?\d/.test(v || '') ? (+/-?[\d.]+/.exec(v)[0]).toFixed(1) + ' dBm' : '', gb = v => v ? (v / 1e9).toFixed(1) + ' GB' : ''; macs.delete(s.mac);
  return { ms: 0, total: ok ? { down: rx, up: tx, name: 'pon' } : null, counted: ok, near: true, internet: net.strStatus === 'up' ? 'Connected' : wan.length ? 'Down' : '', ip: net.ipAddr || '', uptime: null, fibre: power(pon['Rx Power']), fibreMore: { sent: num1(pon['Tx Power']), temp: num1(pon.Temperature), volt: num1(pon.Voltage), current: num1(pon['Bias Current']), errors: num1(pon['Rx FEC Error Frame']) == null && num1(pon['Rx HEC Error Frame']) == null ? null : (num1(pon['Rx FEC Error Frame']) || 0) + (num1(pon['Rx HEC Error Frame']) || 0), lost: num1(pon['Tx Lose Frame']), state: /^registered/i.test(pon['Connect state'] || '') ? 'Connected' : pon['Connect state'] || '' }, gateway: '', firmware: info['Firmware Version'] || '', down, up, jacks, audit: a, blocks: s.filter?.on && s.filter.black ? s.filter.rules.map(r => r.mac).filter(Boolean) : null, wifi: nets.map(n => ({ name: n.name, band: n.band, channel: n.on ? n.channel : '–', status: n.on ? 'Enabled' : 'Disabled' })),
    finger: a && { 'Remote access': a.remote && (a.remote.join(', ') || 'closed'), Firewall: a.low == null ? null : a.low ? 'Low' : 'High', 'Attack protection': a.dosOff == null ? null : a.dosOff ? 'off' : 'on', UPnP: a.upnp == null ? null : a.upnp ? 'on' : 'off', DMZ: a.dmz == null ? null : a.dmz ? 'on' : 'off', 'Port forwards': w && (w.map(x => x.port + ' to ' + x.to).sort().join(', ') || 'none'), DNS: [net.dns1, net.dns2].filter(Boolean).sort().join(', ') || null },
    details: [{ title: 'Router', items: [['Model', info['Device model']], ['Hardware', info['Hardware Version']], ['Firmware', info['Firmware Version']]] },
      { title: 'Fibre', items: [['State', pon['Connect state']], ['Signal received', power(pon['Rx Power'])], ['Signal sent', power(pon['Tx Power'])], ['Temperature', /\d/.test(pon.Temperature || '') ? parseFloat(pon.Temperature).toFixed(0) + ' °C' : ''], ['Voltage', num1(pon.Voltage) == null ? '' : num1(pon.Voltage).toFixed(2) + ' V'], ['Laser current', num1(pon['Bias Current']) == null ? '' : num1(pon['Bias Current']).toFixed(1) + ' mA'], ['FEC errors', pon['Rx FEC Error Frame']], ['HEC errors', pon['Rx HEC Error Frame']], ['Lost when sending', pon['Tx Lose Frame']], ['Alarm', pon['EPON Alarm Info']]] },
      { title: 'Internet', items: [['Status', net.strStatus], ['Type', net.protocol], ['Address', net.ipAddr], ['DNS', [net.dns1, net.dns2].filter(Boolean).join(', ')]] },
      { title: 'LAN ports', items: link }, { title: 'Data since the router started', items: ports.flatMap(p => [[p.ifname.replace('_', ' ') + ' sent', gb(+p.tx_bytes)], [p.ifname.replace('_', ' ') + ' received', gb(+p.rx_bytes)]]) }]
      .map(g => ({ ...g, items: g.items.filter(i => i[1]) })).filter(g => g.items.length),
    devices: [...macs].map(mac => { const l = leases.get(mac), x = s.seen.get(mac); return { name: names.get(mac) || l?.name || x?.name || '', ip: x?.ip || l?.ip || '', mac, link: wifi.has(mac) ? 'Wi-Fi' : t - (s.onWifi.get(mac) || 0) < 600000 ? 'Home network' : 'Wired', signal: wifi.has(mac) ? wifi.get(mac) + ' dBm' : '', time: '', up: null, down: null, ms: 0, ...(active.has(mac) && { act: active.get(mac) }) }; }) };
}

// ---------- TP-Link, ASUS and FRITZ!Box with their own login ----------
// What the router tells to everybody (UPnP, who answers at home) is joined with what it shows after a login.
// Before a password is sent, the router must first show that it really is this brand.
class Later extends Refused {}                     // not a wrong password: the saved login stays in use
const hexRsa = (n, e, data, padding = crypto.constants.RSA_PKCS1_PADDING) => crypto.publicEncrypt({ key: crypto.createPublicKey({ key: { kty: 'RSA', n: Buffer.from(n.length % 2 ? '0' + n : n, 'hex').toString('base64url'), e: Buffer.from(e.length % 2 ? '0' + e : e, 'hex').toString('base64url') }, format: 'jwk' }), padding }, Buffer.from(data)).toString('hex');
const flag = v => /^(1|on|yes|true|enable|enabled)$/i.test(String(v ?? '')), pick2 = (v, re) => re.test(String(v ?? '')) ? String(v) : '', part = v => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? Math.round(Math.min(100, n <= 1 ? n * 100 : n)) : null; };
// Packets counted since the last reading, as a level from 0 to 3.
function levels(s, now) {
  const out = new Map(); for (const [mac, x] of now) { const l = s.packs?.get(mac), sec = l && (x.t - l.t) / 1000; out.set(mac, l && sec > 0 && x.tx >= l.tx && x.rx >= l.rx ? { down: busy(x.tx - l.tx, sec), up: busy(x.rx - l.rx, sec) } : { down: 0, up: 0 }); }
  s.packs = now; return out;
}
async function brandStatus(s, read) {
  const own = await read(s), base = await otherStatus(s).catch(() => null), list = new Map((base?.devices || []).map(d => [d.mac, d])), names = new Map(found.trackers.filter(x => x.name).map(x => [x.mac, x.name]));
  for (const d of own.devices) { if (!isMac(d.mac) || d.mac === s.mac) continue; const b = list.get(d.mac); list.set(d.mac, { signal: '', time: '', up: null, down: null, ms: 0, ...d, name: names.get(d.mac) || d.name || b?.name || '', ip: d.ip || b?.ip || '' }); }
  if (own.away) for (const m of own.away) if (!own.devices.some(d => d.mac === m)) list.delete(m);      // the router knows that it left
  const facts = own.details.map(g => ({ ...g, items: g.items.filter(i => i[1] != null && i[1] !== '').map(([k, v]) => [k, String(v)]) })).filter(g => g.items.length);
  const out = { ms: 0, total: null, counted: false, down: null, up: null, internet: '', ip: '', uptime: null, gateway: '', firmware: '', audit: { upnp: null }, ...base };
  for (const [k, v] of Object.entries(own)) if (v != null && v !== '' && !['devices', 'details', 'away'].includes(k)) out[k] = v;
  return { ...out, found: null, near: true, wifi: own.wifi || [], blocks: own.blocks ?? null, details: [...facts, ...(base?.details || []).filter(g => g.title === 'Internet' && !facts.some(f => f.title === 'Internet'))], devices: [...list.values()] };
}
const fresh = (k, more) => ({ k, seen: new Map(), marks: [], bad: 0, brand: true, found: null, ...more });

// TP-Link Archer and Mercusys. Newer firmware locks only the password, older firmware locks every message.
const tpGet = (base, p, body, headers = {}) => fetch(base + p, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { Referer: base + '/webpages/index.html', Origin: base, ...headers }, body });
const tpKeys = async (base, form) => { const r = await tpGet(base, LUCI + ';stok=/login?form=' + form + '&operation=read', 'operation=read', { 'Content-Type': 'application/x-www-form-urlencoded' }); try { return JSON.parse(await r.text()).data || {}; } catch { return {}; } };
const isPair = x => Array.isArray(x) && x.length > 1 && x.slice(0, 2).every(y => /^[0-9a-f]{2,1100}$/i.test(y)) && x[0].length >= 128;
const tpLock = (s, text) => { const c = crypto.createCipheriv('aes-128-cbc', s.key, s.iv); return c.update(text, 'utf8', 'base64') + c.final('base64'); };
const tpOpen = (s, text) => { const c = crypto.createDecipheriv('aes-128-cbc', s.key, s.iv); return JSON.parse(Buffer.concat([c.update(text, 'base64'), c.final()]).toString('utf8')); };
function tpBody(s, text, first) {
  const data = tpLock(s, text), sign = (first ? `k=${s.key}&i=${s.iv}&` : '') + `h=${s.hash}&s=${s.seq + data.length}`;
  return new URLSearchParams({ sign: sign.match(/.{1,53}/g).map(x => hexRsa(...s.rsa, x)).join(''), data }).toString();
}
async function tplinkLogin(base, password, user, k) {
  const keys = await tpKeys(base, 'keys'), s = fresh(k, { base, stok: '', cookie: '' });
  if (!isPair(keys.password)) throw new Later('This router does not answer like a TP-Link Archer or Mercusys. The password was not sent. Some models only allow their own app, or a page that starts with https.');
  let body = 'operation=login&password=' + hexRsa(keys.password[0], keys.password[1], password);
  if (keys.password[0].length < 512) {
    const a = await tpKeys(base, 'auth'); if (!isPair(a.key) || !Number.isFinite(+a.seq)) throw new Later('This TP-Link uses a login this app does not know. The password was not sent.');
    Object.assign(s, { key: crypto.randomBytes(8).toString('hex'), iv: crypto.randomBytes(8).toString('hex'), rsa: a.key, seq: +a.seq, hash: crypto.createHash('md5').update(user + password).digest('hex') }); body = tpBody(s, body + '&confirm=true', true);
  }
  const r = await tpGet(base, LUCI + ';stok=/login?form=login', body, { 'Content-Type': 'application/x-www-form-urlencoded' }); let d = {};
  try { d = JSON.parse(await r.text()); if (s.key && typeof d.data === 'string') d = tpOpen(s, d.data); } catch {}
  if (!d.data?.stok) {
    const why = [d.errorcode, d.data?.errorcode].join(' '), left = d.data?.attemptsAllowed;
    if (/conflict/i.test(why)) throw new Later('Someone else is logged in to this router. Close its own page or app, then try again.');
    if (/exceed|lock/i.test(why)) throw new Refused('The router is locked after too many wrong passwords. Wait, then try again.');
    if (!/fail|password|user|auth/i.test(why) && !d.success && d.success !== false) throw new Later('The TP-Link did not answer the login in a way this app knows.');
    throw new Refused('The TP-Link did not accept this password.' + (Number.isInteger(+left) && left !== '' && left != null ? ' Tries left: ' + +left + '.' : ''));
  }
  s.stok = pick2(d.data.stok, /^[\w-]{1,200}$/); s.cookie = (/sysauth=([^;,\s]+)/.exec(r.headers.getSetCookie().join('; ')) || [])[1] || ''; return s;
}
async function tpAsk(s, p, body, quiet) {
  const op = new URLSearchParams(body).toString(), text = JSON.stringify(body), r = await tpGet(s.base, LUCI + ';stok=' + s.stok + '/admin/' + p + '&' + op, s.key ? tpBody(s, text) : text, { 'Content-Type': 'application/json', ...(s.cookie && { Cookie: 'sysauth=' + s.cookie }) });
  if (r.status === 403) throw new LoggedOut(); if (quiet) return null; let d = await r.text();
  try { d = JSON.parse(d); if (s.key && typeof d.data === 'string' && d.data) d = tpOpen(s, d.data); } catch { throw new Error('TP-Link: unknown answer for ' + p); }
  if (d.success && 'data' in d) return d.data; if ((d.errorcode ?? d.data?.errorcode) === 'timeout') throw new LoggedOut(); throw new Error('TP-Link did not answer ' + p);
}
// Things that not every model has: asked again only after 10 minutes when the model does not know them.
async function tpSoft(s, name, p, body) { const no = s.no ??= {}; if (Date.now() < (no[name] || 0)) return null; try { return await tpAsk(s, p, body); } catch (e) { if (e instanceof LoggedOut) await tpAsk(s, 'status?form=all', READ);      // throws when the login really ended
  no[name] = Date.now() + 600000; return null; } }
const READ = { operation: 'read' }, tpBand = v => ({ 2: '2.4 GHz', 5: '5 GHz', 6: '6 GHz' })[(/^(?:iot_)?([256])/.exec(String(v || '')) || [])[1]] || '', rowsOf = x => Array.isArray(x) ? x : Array.isArray(x?.list) ? x.list : [];
const tpList = async s => rowsOf(await tpAsk(s, 'access_control?form=black_list', { operation: 'load' }));
async function tpAccess(s) { const on = await tpSoft(s, 'acl', 'access_control?form=enable', READ), mode = on && await tpSoft(s, 'acl', 'access_control?form=mode', READ); return !mode ? null : { on: flag(on.enable), black: /^black/i.test(mode.access_mode || ''), macs: (await tpList(s)).map(x => upMac(x.mac)).filter(Boolean) }; }
async function tplinkRead(s) {
  const all = await tpAsk(s, 'status?form=all', READ), t = Date.now(), devices = new Map(), away = new Set();
  const add = (x, link) => { const mac = upMac(x.macaddr || x.mac); if (mac) devices.set(mac, { mac, name: /^(unknown|--|)$/i.test(x.hostname || x.deviceName || '') ? '' : text(String(x.hostname || x.deviceName)).slice(0, 60), ip: pick2(x.ipaddr || x.ip, /^(?!0\.0\.0\.0)\d+\.\d+\.\d+\.\d+$/), link }); return mac; }, wl = v => tpBand(v) ? tpBand(v) + ' Wi-Fi' : 'Wi-Fi';
  for (const x of rowsOf(all.access_devices_wired)) add(x, 'Wired'); for (const x of rowsOf(all.access_devices_wireless_host)) add(x, wl(x.wire_type)); for (const x of rowsOf(all.access_devices_wireless_guest)) add(x, wl(x.wire_type) + ' (guest)');
  // The units of its speed values differ between models, so they are shown as lights and never as a speed.
  for (const x of rowsOf(await tpSoft(s, 'smart', 'smart_network?form=game_accelerator', { operation: 'loadDevice' }))) {
    const mac = upMac(x.mac), gone = String(x.onlineTime ?? x.online_time ?? '1') === '0'; if (!mac) continue; if (gone) { devices.delete(mac); away.add(mac); continue; }
    if (!devices.has(mac)) add(x, x.deviceTag === 'wired' ? 'Wired' : wl(x.deviceTag)); const d = devices.get(mac), lev = v => (v = +v || 0) >= 500000 ? 3 : v >= 20000 ? 2 : v >= 200 ? 1 : 0;
    const down = x.downloadSpeed ?? x.downSpeed, up = x.uploadSpeed ?? x.upSpeed; if (down != null || up != null) d.act = { down: lev(down), up: lev(up) }; const v = +x.signal; if (v < -10 && v > -110) d.signal = v + ' dBm'; const sec = +(x.onlineTime ?? x.online_time); if (sec > 0) d.time = Math.round(sec);
  }
  const count = new Map(); for (const x of rowsOf(await tpSoft(s, 'packets', 'wireless?form=statistics', { operation: 'load' }))) { const mac = upMac(x.mac); if (devices.has(mac) && Number.isFinite(+x.txpkts) && Number.isFinite(+x.rxpkts)) count.set(mac, { t: Date.now(), tx: +x.txpkts, rx: +x.rxpkts }); }
  for (const [mac, a] of levels(s, count)) devices.get(mac).act ??= a;
  if (!s.slow2 || t - s.slow2.t > (process.env.POLL ? 500 : 60000)) s.slow2 = { t, fw: await tpSoft(s, 'fw', 'firmware?form=upgrade', READ) || {}, ports: await tpSoft(s, 'ports', 'status?form=router', READ), acl: await tpAccess(s) };
  const { fw, ports, acl } = s.slow2, perf = all.cpu_usage == null || all.mem_usage == null ? await tpSoft(s, 'perf', 'status?form=perf', READ) || {} : all, up = pick2(all.wan_ipv4_uptime, /^\d+$/), ip = pick2(all.wan_ipv4_ipaddr, /^(?!0\.0\.0\.0)\d+\.\d+\.\d+\.\d+$/);
  const wifi = [['2g', '2.4 GHz'], ['5g', '5 GHz'], ['6g', '6 GHz']].filter(([b]) => all['wireless_' + b + '_enable'] != null).map(([b, band]) => ({ name: String(all['wireless_' + b + '_ssid'] || band), band, channel: pick2(all['wireless_' + b + '_current_channel'], /^\d+$/) || pick2(all['wireless_' + b + '_channel'], /^[1-9]\d*$/) || '–', status: flag(all['wireless_' + b + '_enable']) ? 'Enabled' : 'Disabled' }));
  const jacks = rowsOf(ports).map(p => { const m = /^(wan|lan)(\d*)$/i.exec(p.name || ''); if (!m) return null; const st = String(p.status || '').toLowerCase(), on = !['unconnected', 'unplugged'].includes(st) && (+p.speed > 0 || st === 'connected'); return { name: m[1].toUpperCase() + (m[2] && ' ' + m[2]), kind: m[1].toLowerCase(), on, speed: on && +p.speed > 0 ? +p.speed : null, down: on ? null : 0, up: on ? null : 0 }; }).filter(Boolean);
  s.acl = acl;
  return { internet: ip ? 'Connected' : '', ip, uptime: up === '' ? null : +up, memory: part(perf.mem_usage), cpu: part(perf.cpu_usage), firmware: [fw.model, fw.firmware_version].filter(x => typeof x === 'string').join(' · ').slice(0, 90), wifi, ...(jacks.length && { jacks }), blocks: acl?.on && acl.black ? acl.macs : null, away,
    details: [{ title: 'Router', items: [['Model', fw.model], ['Hardware', fw.hardware_version], ['Firmware', fw.firmware_version]] }, { title: 'Internet', items: [['Address', ip], ['Gateway', all.wan_ipv4_gateway], ['Type', all.wan_ipv4_conntype]] }], devices: [...devices.values()] };
}
async function tplinkWifi(s, band, on) {
  const form = 'wireless?form=wireless_' + { '2.4 GHz': '2g', '5 GHz': '5g', '6 GHz': '6g' }[band], now = async () => { const d = await tpAsk(s, form, READ); return flag(d.enable ?? d[form.split('=')[1] + '_enable']); };
  if (await now() === on) return true; await tpAsk(s, form, { operation: 'write', enable: on ? 'on' : 'off' }).catch(e => { if (e instanceof LoggedOut) throw e; });
  for (const ms of [2000, 4000, 8000]) { await later2(ms); if (await now().catch(() => null) === on) return true; } return false;
}
// The router's own block list. This app never turns that list on by itself: in white list mode it could lock everybody out.
async function tplinkBlock(s, macs, on) {
  const dash = m => m.replace(/:/g, '-'); s.no = {};
  for (const mac of macs) {
    const a = await tpAccess(s); s.acl = a; if (!a?.on || !a.black) throw new Refused(tplinkWhy(s)); if (a.macs.includes(mac) === on) continue; const list = await tpList(s), i = list.findIndex(x => upMac(x.mac) === mac);
    await tpAsk(s, 'access_control?form=black_list', on ? { operation: 'insert', new: JSON.stringify({ name: (clean(known(mac)?.name) || dash(mac)).slice(0, 60), mac: dash(mac) }), index: 0 } : { operation: 'remove', key: list[i].mac, index: i }); await later2(700);
  }
  s.slow2 = null; const now = (await tpList(s)).map(x => upMac(x.mac)); return macs.map(m => now.includes(m));
}
const tplinkWhy = s => !s.acl ? 'This TP-Link does not show its block list to apps.' : 'To block devices, turn on Access Control once on the router’s own page (Advanced, Security) and choose the Deny List. This app does not turn it on by itself, because the Allow List can lock everybody out.';

// ASUS
const asusHead = s => ({ 'User-Agent': 'asusrouter-mynetwork-DUTUtil-1.0', 'Content-Type': 'application/x-www-form-urlencoded', ...(s.token && { Cookie: 'asus_token=' + s.token }) });
const isAsus = async base => /asus/i.test(await fetch(base + '/Main_Login.asp', { redirect: 'manual', signal: AbortSignal.timeout(5000) }).then(r => r.ok ? r.text() : '').catch(() => ''));
async function asusLogin(base, password, user, k) {
  if (!/asus/i.test(await fetch(base + '/Main_Login.asp', { redirect: 'manual', signal: AbortSignal.timeout(8000) }).then(r => r.text()))) throw new Later('This router did not show the ASUS login page. The password was not sent.');
  const s = fresh(k, { base }), r = await fetch(base + '/login.cgi', { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), headers: asusHead(s), body: 'login_authorization=' + encodeURIComponent(Buffer.from(user + ':' + password).toString('base64')) }); let d = {}; try { d = JSON.parse(await r.text()); } catch {}
  s.token = pick2(d.asus_token, /^[\w.-]{8,200}$/); if (!s.token) throw new Refused(+d.error_status === 7 ? 'The ASUS is locked after too many wrong passwords. Wait a few minutes, then try again.' : 'The ASUS did not accept this login. If its page asks for a code, log in there once first.'); return s;
}
async function asusGet(s, hooks) {
  const r = await fetch(s.base + '/appGet.cgi', { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000), headers: asusHead(s), body: 'hook=' + encodeURIComponent(hooks.join(';')) }), t = await r.text(); if (r.status >= 300 || /"error_status"/.test(t)) throw new LoggedOut(); return t;
}
const nv = (...names) => names.map(n => `nvram_get(${n})`), clock3 = v => { const m = /^(\d+):(\d\d):(\d\d)$/.exec(v || ''); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0; };
const asusBands = d => [0, 1, 2, 3].filter(i => d[`wl${i}_ssid`]).map(i => ({ i, name: String(d[`wl${i}_ssid`]), band: { 1: '5 GHz', 2: '2.4 GHz', 4: '6 GHz' }[d[`wl${i}_nband`]] || (i ? '5 GHz' : '2.4 GHz'), on: String(d[`wl${i}_radio`]) !== '0', channel: (/\d+/.exec(d[`wl${i}_chanspec`] || '') || [])[0] }));
const WLS = [0, 1, 2, 3].flatMap(i => ['ssid', 'radio', 'nband', 'chanspec'].map(x => `wl${i}_${x}`));
async function asusRead(s) {
  const t = Date.now(), text1 = await asusGet(s, ['get_clientlist()', ...nv('productid', 'firmver', 'buildno', 'wan0_state_t', 'wan0_ipaddr', 'wan0_gateway', 'wan1_state_t', 'wan1_ipaddr', ...WLS)]); let d; try { d = JSON.parse(text1); } catch { throw new Error('ASUS: unknown answer'); }
  const more = await asusGet(s, ['cpu_usage(appobj)', 'memory_usage(appobj)', 'uptime()', 'netdev(appobj)']).catch(e => { if (e instanceof LoggedOut) throw e; return ''; }), val = re => { const m = re.exec(more); return m ? Number(m[1]) : NaN; };
  const devices = Object.entries(d.get_clientlist || {}).filter(([mac, x]) => upMac(mac) && x && typeof x === 'object' && String(x.isOnline) === '1' && String(x.amesh_isRe) !== '1').map(([mac, x]) => { const n = +x.isWL || 0, v = +x.rssi; return { mac: upMac(mac), name: text(String(x.nickName || x.name || '')).slice(0, 60), ip: pick2(x.ip, /^\d+\.\d+\.\d+\.\d+$/), link: !n ? 'Wired' : (n === 1 ? '2.4 GHz' : n > 3 ? '6 GHz' : '5 GHz') + ' Wi-Fi', signal: n && v < -10 && v > -110 ? v + ' dBm' : '', time: n && clock3(x.wlConnectTime) || '' }; });
  const away = Object.entries(d.get_clientlist || {}).filter(([, x]) => x && String(x.isOnline) === '0').map(([mac]) => upMac(mac)).filter(Boolean), wan = ['0', '1'].find(i => String(d[`wan${i}_state_t`]) === '2');
  // All processor cores together, since the last reading.
  let use = 0, all = 0; for (const m of more.matchAll(/"cpu\d+_(total|usage)"\s*:\s*"?(\d+)/g)) if (m[1] === 'total') all += +m[2]; else use += +m[2]; const last = s.cpu; s.cpu = { use, all }; const cpu = last && all > last.all ? part((use - last.use) / (all - last.all)) : null;
  const rx = val(/"INTERNET_rx"\s*:\s*"?(0x[0-9a-f]+)/i), tx = val(/"INTERNET_tx"\s*:\s*"?(0x[0-9a-f]+)/i), mem = [val(/"mem_used"\s*:\s*"?(\d+)/), val(/"mem_total"\s*:\s*"?(\d+)/)], up = val(/\((\d+) secs/), speed = portRate(s, 'internet', rx, tx), ip = wan ? pick2(d[`wan${wan}_ipaddr`], /^(?!0\.0\.0\.0)\d+\.\d+\.\d+\.\d+$/) : '';
  const has = Number.isFinite(rx + tx); if (cpu != null) s.cpuNow = cpu; const nets = asusBands(d);
  return { internet: wan ? 'Connected' : d.wan0_state_t ? 'Down' : '', ip, uptime: Number.isFinite(up) ? up : null, running: true, memory: mem[1] > 0 ? part(mem[0] / mem[1]) : null, cpu: s.cpuNow ?? null, firmware: [d.productid, d.firmver && d.buildno && d.firmver + '.' + d.buildno].filter(Boolean).join(' · ').slice(0, 90), ...(has && { total: { down: rx, up: tx, name: 'INTERNET', wrap: true, since: null }, counted: true, down: speed.rx, up: speed.tx }), away,
    wifi: nets.map(n => ({ name: n.name, band: n.band, channel: n.on && n.channel !== '0' && n.channel || '–', status: n.on ? 'Enabled' : 'Disabled' })), details: [{ title: 'Router', items: [['Model', d.productid], ['Firmware', d.firmver && d.firmver + '.' + d.buildno]] }, { title: 'Internet', items: [['Status', wan ? 'Connected' : ''], ['Address', ip], ['Gateway', wan === '0' ? d.wan0_gateway : '']] }], devices };
}
async function asusSet(s, body) { const r = await fetch(s.base + '/applyapp.cgi', { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000), headers: asusHead(s), body: encodeURIComponent(JSON.stringify({ action_mode: 'apply', ...body })) }), t = await r.text(); if (r.status >= 300 || /"error_status"/.test(t)) throw new LoggedOut(); }
async function asusWifi(s, band, on) {
  const read = async () => asusBands(JSON.parse(await asusGet(s, nv(...WLS)))).filter(n => n.band === band), list = await read(); if (!list.length) throw new Refused('This router does not show this Wi-Fi.'); if (list.every(n => n.on === on)) return true;
  await asusSet(s, { rc_service: 'restart_wireless', ...Object.fromEntries(list.map(n => [`wl${n.i}_radio`, on ? '1' : '0'])) });
  for (const ms of [3000, 5000, 8000]) { await later2(ms); if ((await read().catch(() => [{}])).every(n => n.on === on)) return true; } return false;
}

// FRITZ!Box: its official interface for apps. The password itself is never sent, only an answer made with it.
const TR = Number(process.env.FRITZ_PORT || 49000), md5 = x => crypto.createHash('md5').update(x).digest('hex');
const fritzPlan = async base => { const at = new URL(base).hostname, xml = await xmlText(`http://${at}:${TR}/tr64desc.xml`).catch(() => ''); return /AVM|FRITZ/i.test(xml) && /dslforum-org/.test(xml) ? new Map([...xml.matchAll(/<service>([\s\S]*?)<\/service>/g)].map(m => [tag(m[1], 'serviceType').split(':service:')[1], tag(m[1], 'controlURL')]).filter(x => x[0] && /^\/[\w/.-]+$/.test(x[1]))) : null; };
async function fritzFetch(s, p, opts = {}) {
  const go = () => { let auth = {}; if (s.ask) { const { realm, nonce, qop, opaque } = s.ask, nc = String(++s.nc).padStart(8, '0'), cn = crypto.randomBytes(8).toString('hex'), a1 = md5(`${s.user}:${realm}:${s.password}`), a2 = md5((opts.method || 'GET') + ':' + p), response = md5(qop ? `${a1}:${nonce}:${nc}:${cn}:auth:${a2}` : `${a1}:${nonce}:${a2}`);
    auth = { Authorization: `Digest username="${s.user.replace(/["\\]/g, '')}", realm="${realm}", nonce="${nonce}", uri="${p}", response="${response}"` + (qop ? `, qop=auth, nc=${nc}, cnonce="${cn}"` : '') + (opaque ? `, opaque="${opaque}"` : '') }; } return fetch(s.tr + p, { ...opts, redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { ...opts.headers, ...auth } }); };
  let r = await go(); if (r.status === 401) { const h = r.headers.get('www-authenticate') || '', get = n => (new RegExp('\\b' + n + '="([^"]*)"', 'i').exec(h) || [])[1] || ''; await r.arrayBuffer(); if (!/^digest/i.test(h) || !get('nonce') || /algorithm="?(?!MD5"?(,|\s|$))/i.test(h)) throw new LoggedOut(); s.ask = { realm: get('realm'), nonce: get('nonce'), qop: /qop/i.test(h), opaque: get('opaque') }; s.nc = 0; r = await go(); if (r.status === 401) { await r.arrayBuffer(); s.ask = null; throw new LoggedOut(); } }
  return r;
}
async function fritzDo(s, service, what, args = {}) {
  const url = s.plan.get(service), type = 'urn:dslforum-org:service:' + service; if (!url) throw new Error('FRITZ!Box has no ' + service);
  const r = await fritzFetch(s, url, { method: 'POST', headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `${type}#${what}` }, body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${what} xmlns:u="${type}">${Object.entries(args).map(([k, v]) => `<${k}>${String(v).replace(/[<>&]/g, '')}</${k}>`).join('')}</u:${what}></s:Body></s:Envelope>` }), xml = await r.text();
  if (!r.ok) { if (tag(xml, 'errorCode') === '606') throw new Refused('This FRITZ!Box user may not do this. In its settings, give the user the right to change FRITZ!Box settings.'); throw new Error('FRITZ!Box answered ' + r.status + ' for ' + what); } return xml;
}
async function fritzLogin(base, password, user, k) {
  const plan = await fritzPlan(base); if (!plan) throw new Later('This router did not answer like a FRITZ!Box. The password was not sent. In the FRITZ!Box, allow access for apps under Home Network, Network, Network Settings.');
  const s = fresh(k, { base, tr: `http://${new URL(base).hostname}:${TR}`, plan, user, password, nc: 0 });
  try { s.info = await fritzDo(s, 'DeviceInfo:1', 'GetInfo'); } catch (e) { throw e instanceof LoggedOut ? new Refused('The FRITZ!Box did not accept this username and password.') : e; } return s;
}
const fritzNets = async s => { const out = []; for (const i of [1, 2]) if (s.plan.has('WLANConfiguration:' + i)) { const x = await fritzDo(s, 'WLANConfiguration:' + i, 'GetInfo'), ch = +tag(x, 'NewChannel') || 0; out.push({ i, name: tag(x, 'NewSSID'), on: tag(x, 'NewEnable') === '1', channel: ch, band: ch ? ch >= 36 ? '5 GHz' : '2.4 GHz' : i === 1 ? '2.4 GHz' : '5 GHz' }); } return out; };
async function fritzHosts(s) { const p = tag(await fritzDo(s, 'Hosts:1', 'X_AVM-DE_GetHostListPath'), 'NewX_AVM-DE_HostListPath'); if (!/^\/[^\s"<>]+$/.test(p)) throw new Error('FRITZ!Box did not show its devices'); const r = await fritzFetch(s, p); if (!r.ok) throw new Error('FRITZ!Box answered ' + r.status); return [...(await r.text()).matchAll(/<Item>([\s\S]*?)<\/Item>/g)].map(m => ({ mac: upMac(tag(m[1], 'MACAddress')), ip: tag(m[1], 'IPAddress'), name: tag(m[1], 'HostName').slice(0, 60), on: tag(m[1], 'Active') === '1', type: tag(m[1], 'InterfaceType'), off: tag(m[1], 'X_AVM-DE_Disallow') === '1' })).filter(x => x.mac); }
async function fritzRead(s) {
  const t = Date.now(), hosts = await fritzHosts(s); if (!s.mid || t - s.mid.t > (process.env.POLL ? 500 : 15000)) s.mid = { t, nets: await fritzNets(s).catch(e => { if (e instanceof LoggedOut) throw e; return []; }) };
  if (!s.slow2 || t - s.slow2.t > 60000) { s.slow2 = { t, info: s.info || await fritzDo(s, 'DeviceInfo:1', 'GetInfo') }; s.info = null; } const info = s.slow2.info, model = tag(info, 'NewModelName'), version = tag(info, 'NewSoftwareVersion'), up = tag(info, 'NewUpTime');
  s.hosts = hosts; return { uptime: up === '' ? null : Math.round(+up + (t - s.slow2.t) / 1000), running: true, firmware: [model, version].filter(Boolean).join(' · '), blocks: s.plan.has('X_AVM-DE_HostFilter:1') ? hosts.filter(h => h.off).map(h => h.mac) : null, away: hosts.filter(h => !h.on).map(h => h.mac), wifi: s.mid.nets.map(n => ({ name: n.name, band: n.band, channel: n.on && n.channel ? String(n.channel) : '–', status: n.on ? 'Enabled' : 'Disabled' })), details: [{ title: 'Router', items: [['Model', model], ['Firmware', version]] }],
    devices: hosts.filter(h => h.on).map(h => ({ mac: h.mac, name: h.name, ip: h.ip, link: /802\.11/.test(h.type) ? 'Wi-Fi' : /ethernet/i.test(h.type) ? 'Wired' : h.type === 'HomePlug' ? 'Powerline' : 'Home network' })) };
}
async function fritzWifi(s, band, on) {
  const net = (await fritzNets(s)).find(n => n.band === band); if (!net) throw new Refused('This router does not show this Wi-Fi.'); if (net.on === on) return true; await fritzDo(s, 'WLANConfiguration:' + net.i, 'SetEnable', { NewEnable: on ? 1 : 0 });
  for (const ms of [2000, 4000, 8000]) { await later2(ms); if ((await fritzNets(s).catch(() => [])).find(n => n.i === net.i)?.on === on) return true; } return false;
}
async function fritzBlock(s, macs, on) {
  if (!s.plan.has('X_AVM-DE_HostFilter:1')) throw new Refused(fritzWhy(s)); const hosts = await fritzHosts(s);
  for (const mac of macs) { const h = hosts.find(x => x.mac === mac); if (!h || !/^\d+\.\d+\.\d+\.\d+$/.test(h.ip)) throw new Refused('The FRITZ!Box does not know the address of this device.'); if (h.off !== on) await fritzDo(s, 'X_AVM-DE_HostFilter:1', 'DisallowWANAccessByIP', { NewIPv4Address: h.ip, NewDisallow: on ? 1 : 0 }); }
  await later2(700); const now = await fritzHosts(s); return macs.map(m => !!now.find(x => x.mac === m)?.off);
}
const fritzWhy = () => 'This FRITZ!Box does not offer blocking to apps.';
// Which router answers here, without any password. Null when it is none of these.
async function whichBrand(address) {
  const base = 'http://' + address; if (await fetch(base + '/admin/login.asp', { signal: AbortSignal.timeout(5000) }).then(x => x.text()).then(isHguLogin, () => false)) return 'netlink';
  if (await tpKeys(base, 'keys').then(x => isPair(x.password), () => false)) return 'tplink'; if (await isAsus(base)) return 'asus'; return await fritzPlan(base).catch(() => null) ? 'fritz' : null;
}

// Finds the router this computer uses, and which type it is.
async function findRouter() {
  let ip = process.env.GATEWAY || null;
  if (!ip && process.platform === 'linux') { const m = /^\S+\t00000000\t([0-9A-F]{8})\t/m.exec(await fs.promises.readFile('/proc/net/route', 'utf8').catch(() => '')); if (m) ip = m[1].match(/../g).reverse().map(x => parseInt(x, 16)).join('.'); }
  else if (!ip) ip = /^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s/m.exec(await run('route', ['print', '-4', '0.0.0.0']) || '')?.[1];
  if (!ip || !homeAddress(ip)) throw new Refused('Your router was not found. Enter its address by hand.');
  const ask = (p, o) => fetch('http://' + ip + p, { ...o, signal: AbortSignal.timeout(5000) }).then(r => r.text()).catch(() => ''), page = await ask(LUCI), form = /name="luci_password"/.test(page);
  const kind = isHguLogin(await ask('/admin/login.asp')) ? 'netlink' : form && /cudy/i.test(page) ? 'cudy' : form && /"jsonrpc"/.test(await ask('/ubus/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"list","params":[]}' })) ? 'openwrt' : await whichBrand(ip) || 'other';
  const bare = ip.split(':')[0], u = await findUpnp(bare).catch(() => null), own = !['cudy', 'openwrt', 'netlink'].includes(kind) && [u?.model, u?.name].find(x => x && /[a-z]{2}/i.test(x));
  return { address: ip, kind, name: text40(own || '') || KINDS[kind].name, here: settings.routers.some(r => host(r) === bare) };
}

// ---------- files ----------
function load(name, fallback) {
  try { return { ...fallback, ...JSON.parse(fs.readFileSync(file(name), 'utf8')) }; }
  catch (e) { if (e.code !== 'ENOENT') { console.error(name + ' was unreadable; starting a new one'); try { fs.renameSync(file(name), file(name + '.bad')); } catch {} } return structuredClone(fallback); }
}
function store(name, data) {
  try { fs.writeFileSync(file(name + '.tmp'), JSON.stringify(data), { mode: 0o600 }); fs.renameSync(file(name + '.tmp'), file(name)); return true; }
  catch (e) { console.error('Could not save ' + name + ':', e.message); return false; }
}

// ---------- routers ----------
const KINDS = {
  cudy: { name: 'Cudy', login: cudyLogin, status: s => inTurn(s, () => cudyStatus(s)), logout: s => cudyFetch(s, LUCI + 'admin/logout'), user: 'admin' },
  openwrt: { name: 'OpenWrt', login: openwrtLogin, status: openwrtStatus, logout: s => ubus(s, 'session', 'destroy'), user: 'root' },
  other: { name: 'My router', login: async (base, password, user, k) => ({ k, seen: new Map(), marks: [], bad: 0 }), status: otherStatus, logout: async () => {}, user: '' },
  netlink: { name: 'Netlink', login: hguLogin, status: s => inTurn(s, () => hguStatus(s)), logout: async () => {}, user: 'admin', wifi: hguWifi, reboot: hguReboot, block: hguBlock, why: s => s.audit ? hguWhy(s, s.filter) : 'Reading the router’s block list…' },
  tplink: { name: 'TP-Link', login: tplinkLogin, status: s => inTurn(s, () => brandStatus(s, tplinkRead)), logout: s => tpAsk(s, 'system?form=logout', { operation: 'write' }, true), user: 'admin', wifi: tplinkWifi, reboot: s => tpAsk(s, 'system?form=reboot', { operation: 'write' }, true).catch(e => { if (e instanceof LoggedOut) throw e; }), block: tplinkBlock, why: tplinkWhy },
  asus: { name: 'ASUS', login: asusLogin, status: s => inTurn(s, () => brandStatus(s, asusRead)), logout: s => fetch(s.base + '/Logout.asp', { headers: asusHead(s), redirect: 'manual', signal: AbortSignal.timeout(5000) }), user: 'admin', wifi: asusWifi, reboot: s => asusSet(s, { rc_service: 'reboot' }).catch(e => { if (e instanceof LoggedOut) throw e; }) },
  fritz: { name: 'FRITZ!Box', login: fritzLogin, status: s => inTurn(s, () => brandStatus(s, fritzRead)), logout: async () => {}, user: '', wifi: fritzWifi, reboot: s => fritzDo(s, 'DeviceConfig:1', 'Reboot').catch(e => { if (e instanceof LoggedOut || e instanceof Refused) throw e; }), block: fritzBlock, why: fritzWhy }
};
const native = r => !!r && !!KINDS[r.kind]?.wifi;     // this app changes the router itself, with its login
const plainKind = r => !['cudy', 'openwrt'].includes(r.kind), BANDS = ['2.4 GHz', '5 GHz', '6 GHz'];
const open = k => router(k)?.kind === 'other';       // needs no login
const plainAddress = a => String(a || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
const settings = load('settings.json', { devices: {}, events: [], jobs: [], outages: [], tests: [], paused: {}, extras: [], rules: [], auto: { on: HA, time: '03:30' }, weekly: { on: true }, month: { limit: 0, day: 1, router: '' }, heal: { on: false, router: '', wait: 10 }, daily: { on: false, time: '21:00' }, mqtt: { on: false }, guard: { change: true, cameras: false, upload: 0, cable: true }, switches: [], homes: [], quiet: [], share: { on: false, name: '', port: 48100 }, fine: {}, finger: {}, services: {}, scan: null, changes: [] });
settings.guard.cable ??= true;
// A copy made for someone else (shared.txt) starts empty.
settings.routers ??= fs.existsSync(path.join(__dirname, 'shared.txt')) ? [] : [
  { id: 'cudy', kind: 'cudy', name: 'Cudy WR3000', address: plainAddress(HA ? OPT.cudy_address : process.env.CUDY || '192.168.10.1') },
  { id: 'tplink', kind: 'openwrt', name: 'TP-Link RE650', address: plainAddress(HA ? OPT.openwrt_address : process.env.TPLINK || '192.168.1.1') }].filter(r => r.address);
// The Configuration tab decides the address of the two built-in routers.
function optionAddress() { if (HA) for (const r of settings.routers) { const a = plainAddress({ cudy: OPT.cudy_address, tplink: OPT.openwrt_address }[r.id]); if (a) r.address = a; } }
optionAddress();
const saveSettings = () => store('settings.json', settings);
const router = id => settings.routers.find(r => r.id === id);
const host = r => r.address.split(':')[0];
// Logins are sent to these addresses, so only home network addresses are allowed.
function homeAddress(a) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?$/.exec(a);
  if (!m || m.slice(1, 5).some(x => +x > 255) || +(m[5] || 80) > 65535) return false;
  const [x, y] = [+m[1], +m[2]];
  return x === 10 || (x === 192 && y === 168) || (x === 172 && y >= 16 && y <= 31) || (x === 127 && !!process.env.ALLOW_LOOPBACK);
}

// ---------- saved logins ----------
const canSave = HA || process.platform === 'win32';
const logins = load('logins.json', {});            // router -> { user, secret } on Windows, { user, password } in Home Assistant
const savedBad = {};                               // router -> why the saved login was refused
const optionLogin = id => id === 'cudy' && OPT.cudy_password ? { user: OPT.cudy_username || 'admin', password: OPT.cudy_password }
  : id === 'tplink' && OPT.openwrt_password ? { user: OPT.openwrt_username || 'root', password: OPT.openwrt_password } : null;
const loginFor = id => (Object.hasOwn(logins, id) ? logins[id] : null) || optionLogin(id);
// Windows data protection: only this Windows account can decrypt. The text goes through stdin, never the command line.
function dpapi(action, base64) {
  return new Promise((done, fail) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Out.Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${action}($b,$null,'CurrentUser')))`], { windowsHide: true, timeout: 20000 });
    let out = ''; p.stdout.on('data', c => out += c); p.on('error', fail);
    p.on('close', code => code === 0 && out ? done(out) : fail(new Error('Windows could not ' + action.toLowerCase() + ' the saved login')));
    p.stdin.on('error', () => {}); p.stdin.end(base64);
  });
}
const autoAt = {}, WAIT = process.env.POLL ? 2000 : 60000;      // router -> when this app last logged in by itself
async function saveLogin(k, user, password, auto) {
  logins[k] = { ...(HA ? { user, password } : { user, secret: await dpapi('Protect', Buffer.from(password).toString('base64')) }), ...(auto && { auto: true }) };
  delete savedBad[k]; store('logins.json', logins);
}
const signIn = (k, password, user, code) => { const r = router(k); return KINDS[r.kind].login('http://' + r.address, password, user, k, code); };
const signOut = (k, s) => KINDS[router(k)?.kind || (s.jar ? 'cudy' : 'openwrt')].logout(s).catch(() => {});
async function useSaved(k, code) {
  if (open(k)) return signIn(k);
  const l = loginFor(k);
  if (!l) throw new Refused('No login is saved for this router.');
  let password = l.password;
  if (l.secret) try { password = Buffer.from(await dpapi('Unprotect', l.secret), 'base64').toString(); }
  catch { savedBad[k] = 'The saved login can’t be read. Please enter it again.'; throw new Refused(savedBad[k]); }
  const self = router(k)?.kind === 'netlink' && !!l.auto; if (self && code === undefined) code = AUTO;
  try { const s = await signIn(k, password, l.user, code); delete savedBad[k]; if (s.auto) { autoAt[k] = s.auto; console.log(clean(router(k).name) + ': logged in by itself'); } return s; }
  // Stop after one refusal, so a changed password can't lock the router.
  catch (e) {
    if (self && code === AUTO && e instanceof Refused && !(e instanceof NeedsCode)) { savedBad[k] = 'Automatic login stopped after 2 tries, so the router is not locked. Check the username and password, then log in again.'; alertUser('router', clean(router(k).name) + ' did not accept the saved login', 'Open My Network and enter its password again.'); throw new Refused(savedBad[k]); }
    if (e instanceof Refused && !(e instanceof Later) && router(k)?.kind !== 'netlink') { savedBad[k] = 'Saved login refused: ' + e.message; throw new Refused(savedBad[k]); } throw e; }
}

// ---------- Home Assistant ----------
async function ha(p, body) {
  const r = await fetch(HA_API + p, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(15000), headers: { Authorization: 'Bearer ' + process.env.SUPERVISOR_TOKEN, 'Content-Type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) });
  if (!r.ok) throw new Error('Home Assistant answered ' + r.status + ' for ' + p);
  return r.text();
}
// Finds the switches and buttons that the Cudy integration made.
const FIND = `{% set ns = namespace(o=[]) %}{% for s in (states.switch | list) + (states.button | list) if s.entity_id is search('_wifi_(2_4g|5g)_enabled$|_internet_access$|_blocked$|_allowed_on_network$|_block_internet$|^button\\..*_reboot$') %}{% set ns.o = ns.o + [[s.entity_id, s.state, (device_attr(s.entity_id, 'name_by_user') or device_attr(s.entity_id, 'name') or '') | string, (device_attr(s.entity_id, 'connections') | string) ~ ' ' ~ (device_attr(s.entity_id, 'identifiers') | string)]] %}{% endfor %}{{ ns.o | to_json }}`;
// All switches, choices and buttons on the same Home Assistant device as the Wi-Fi switches.
const FIND_ALL = ids => `{% set ns = namespace(o=[]) %}{% for e in ${JSON.stringify(ids)} %}{% for x in device_entities(device_id(e)) if x.split('.')[0] in ['switch', 'select', 'button'] and states[x] is not none %}{% set ns.o = ns.o + [[e, x, states(x), (state_attr(x, 'friendly_name') or x) | string, state_attr(x, 'options') or []]] %}{% endfor %}{% endfor %}{{ ns.o | to_json }}`;
// Other brands: devices whose web address is the router, or that have a restart button, and what router integrations track.
const FIND_ROUTERS = `{% set ns = namespace(d=[], b=[], o=[], t=[]) %}{% for s in (states.button | list) + (states.switch | list) %}{% set d = device_id(s.entity_id) %}{% if d and d not in ns.d %}{% set ns.d = ns.d + [d] %}{% endif %}{% if d and s.attributes.device_class is defined and s.attributes.device_class == 'restart' %}{% set ns.b = ns.b + [d] %}{% endif %}{% endfor %}{% for d in ns.d %}{% set u = (device_attr(d, 'configuration_url') or '') | string %}{% if u or d in ns.b %}{% set ns.o = ns.o + [[d, (device_attr(d, 'name_by_user') or device_attr(d, 'name') or '') | string, u, d in ns.b]] %}{% endif %}{% endfor %}{% for s in states.device_tracker if s.attributes.mac is defined or s.attributes.mac_address is defined %}{% set a = s.attributes %}{% set ns.t = ns.t + [[s.state, (a.get('mac') or a.get('mac_address') or '') | string, (a.get('ip') or a.get('ip_address') or '') | string, (a.get('host_name') or s.name or '') | string]] %}{% endfor %}{{ {'devices': ns.o, 'trackers': ns.t} | to_json }}`;
const FIND_ITEMS = ids => `{% set ns = namespace(o=[]) %}{% for d in ${JSON.stringify(ids)} %}{% for x in device_entities(d) if x.split('.')[0] in ['switch', 'select', 'button'] and states[x] is not none %}{% set ns.o = ns.o + [[d, x, states(x), (state_attr(x, 'friendly_name') or x) | string, state_attr(x, 'options') or [], (state_attr(x, 'device_class') or '') | string]] %}{% endfor %}{% endfor %}{{ ns.o | to_json }}`;
const found = { t: 0, boxes: {}, clients: {}, others: {}, choices: [], trackers: [], error: '' };   // boxes: prefix -> entities, clients: MAC -> switch
async function findControls() {
  if (!HA) return;
  try {
    const boxes = {}, clients = {}, twice = new Set(), list = JSON.parse(await ha('/template', { template: FIND }));
    for (const [id, state, name, ids] of list) {
      const w = /^switch\.(.+)_wifi_(2_4g|5g)_enabled$/.exec(id);
      if (w) { const b = boxes[w[1]] ??= { name, wifi: {} }; b.wifi[w[2] === '5g' ? '5 GHz' : '2.4 GHz'] = { id, state }; }
      const inv = /_(blocked|block_internet)$/.test(id), mac = (inv || /_(internet_access|allowed_on_network)$/.test(id)) && /([0-9a-f]{2}[:-]){5}[0-9a-f]{2}/i.exec(ids);
      if (mac) { const m = mac[0].replace(/-/g, ':').toUpperCase(); if (clients[m]) twice.add(m); clients[m] = { id, state, ...(inv && { inv }) }; }      // inv: on means blocked
    }
    for (const m of twice) delete clients[m];        // several switches for one address: they belong to the router, not to one device
    for (const [id, state] of list) { const b = /^button\.(.+)_reboot$/.exec(id); if (b && boxes[b[1]]) boxes[b[1]].reboot = { id, state }; }
    const firsts = Object.values(boxes).map(b => Object.values(b.wifi)[0].id).filter(x => /^[a-z0-9_.]+$/.test(x));
    if (firsts.length) for (const [from, id, state, name, options] of JSON.parse(await ha('/template', { template: FIND_ALL(firsts) }))) {
      const b = Object.values(boxes).find(x => Object.values(x.wifi).some(w => w.id === from)); if (!b || Object.values(b.wifi).some(w => w.id === id) || b.reboot?.id === id) continue;
      (b.items ??= []).push({ id, kind: id.split('.')[0], state, name: name.startsWith(b.name + ' ') ? name.slice(b.name.length + 1) : name, options: (Array.isArray(options) ? options : []).slice(0, 60).map(String) });
    }
    Object.assign(found, { t: Date.now(), boxes, clients, error: '' });
  } catch (e) { found.error = 'Home Assistant did not list its controls.'; console.error('Controls:', e.message); }
  const mine = settings.routers.filter(plainKind); if (!mine.length) { Object.assign(found, { others: {}, choices: [], trackers: [] }); return; }
  try {
    const { devices, trackers } = JSON.parse(await ha('/template', { template: FIND_ROUTERS })), others = {}, at = u => { try { return new URL(u).hostname; } catch { return ''; } };
    for (const r of mine) { const d = r.prefix ? devices.find(x => x[0] === r.prefix) : devices.filter(x => at(x[2]) === host(r)).sort((a, b) => b[3] - a[3])[0]; if (d && /^[a-z0-9_]{1,80}$/i.test(d[0])) others[r.id] = { device: d[0], name: d[1], wifi: {}, items: [] }; }
    const ids = [...new Set(Object.values(others).map(o => o.device))];
    if (ids.length) for (const [from, id, state, name, options, type] of JSON.parse(await ha('/template', { template: FIND_ITEMS(ids) }))) for (const o of Object.values(others)) {
      if (o.device !== from) continue;
      if (!o.reboot && id.startsWith('button.') && (type === 'restart' || /_(reboot|restart)$/.test(id))) { o.reboot = { id, state }; continue; }
      if (o.items.length < 40) o.items.push({ id, kind: id.split('.')[0], state, name: name.startsWith(o.name + ' ') ? name.slice(o.name.length + 1) : name, options: (Array.isArray(options) ? options : []).slice(0, 60).map(String) });
    }
    Object.assign(found, { others, choices: devices.filter(x => x[3] || mine.some(r => at(x[2]) === host(r))).map(x => ({ id: x[0], name: x[1] || x[0] })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 100),
      trackers: trackers.map(([state, mac, ip, name]) => ({ home: state === 'home', mac: mac.replace(/-/g, ':').toUpperCase(), ip, name: clean(name) })).filter(x => isMac(x.mac)) });
  } catch (e) { console.error('Other routers:', e.message); }
}
function boxOf(r) {
  if (plainKind(r)) return found.others[r.id];
  if (r.prefix) return found.boxes[r.prefix];
  const names = Object.keys(found.boxes);          // only guess when there is nothing to mix up
  return names.length === 1 && settings.routers.filter(x => x.kind === 'cudy').length === 1 ? found.boxes[names[0]] : undefined;
}
const pressable = e => !!e && e.state !== 'unavailable';        // a button that was never pressed is 'unknown'
const usable = e => !!e && !['unavailable', 'unknown'].includes(e.state);
async function turn(id, on) { await ha('/services/switch/turn_' + (on ? 'on' : 'off'), { entity_id: id }); }
// Ask the integration to read the router again, and report what it finds.
async function settled(pick, want) {
  for (const ms of [1500, 4000, 6000]) {
    await new Promise(r => setTimeout(r, process.env.POLL ? 50 : ms));
    const e = pick(); if (e) await ha('/services/homeassistant/update_entity', { entity_id: e.id }).catch(() => {});
    await findControls();
    if (pick()?.state === want) return true;
  }
  return false;
}
// A change on the router itself, with its open login.
async function onRouter(k, job) {
  const a = active[k], own = native(router(k)), net = router(k)?.kind === 'netlink'; if (!a?.data) throw new Refused('Log in to this router first.');
  try { return await (own ? inTurn(a.s, () => job(a.s)) : job(a.s)); }
  catch (e) { if (e instanceof LoggedOut) throw new Refused(net ? 'The router ended the login. Type its code again on the Dashboard, then try once more.' : own ? 'The router ended the login. Try again in a minute.' : 'This router did not allow it.'); throw e; }
}
async function setWifi(k, band, on) {
  if (native(router(k))) {
    if (!on && active[k]?.data?.devices.some(d => ownMacs().includes(d.mac) && d.link.startsWith(band))) throw new Refused('My Network itself uses this Wi-Fi. Turning it off could cut it off for good.');
    const done = await onRouter(k, s => KINDS[router(k).kind].wifi(s, band, on)), a = active[k]; if (a) { a.s.mid = null; for (const w of a.data?.wifi || []) if (w.band === band && done) w.status = on ? 'Enabled' : 'Disabled'; } return done;
  }
  const pick = () => boxOf(router(k) || {})?.wifi[band], e = pick();
  if (!usable(e)) throw new Refused('Home Assistant has no working switch for this Wi-Fi. Check the Cudy integration.');
  await turn(e.id, on);
  const done = await settled(pick, on ? 'on' : 'off');
  if (active[k]) active[k].s.slow = null;          // read the Wi-Fi page again
  return done;
}
const ownMacs = () => Object.values(os.networkInterfaces()).flat().map(i => (i?.mac || '').toUpperCase()).filter(m => m && m !== '00:00:00:00:00:00');
// Never blocked: this computer, your routers, and any address a router uses itself.
function keepers() {
  const macs = new Set(ownMacs()), ips = new Set(settings.routers.map(host));
  for (const r of settings.routers) { const a = active[r.id]; if (a?.s?.mac) macs.add(a.s.mac); for (const g of a?.data?.details || []) if (!/dhcp/i.test(g.title)) for (const [k, v] of g.items) { if (/address|gateway|\bip\b/i.test(k) && !/start|end|range|pool/i.test(k)) for (const x of String(v).split(/[\s,/]+/)) if (/^\d+\.\d+\.\d+\.\d+$/.test(x)) ips.add(x); else if (upMac(x)) macs.add(upMac(x)); } }
  return { has: (mac, ip) => macs.has(mac) || (!!ip && ips.has(ip)) || settings.devices[mac]?.type === 'router' };
}
// How this device can be blocked: a Home Assistant switch, or the router it is connected to.
function blockOf(mac) {
  const c = Object.hasOwn(found.clients, mac) ? found.clients[mac] : null; if (usable(c)) return { by: 'ha', off: c.state === (c.inv ? 'on' : 'off') };
  const k = known(mac)?.router, a = active[k]; return a?.data?.blocks && !a.error ? { by: 'router', k, off: a.data.blocks.includes(mac) } : null;
}
function whyNot(k) {                                 // shown when blocking is not possible yet
  const r = router(k), a = active[k]; if (!r) return 'The router of this device is no longer in the list.';
  if (KINDS[r.kind].why) return a?.data ? KINDS[r.kind].why(a.s) : 'Log in to this router first.';
  if (r.kind === 'openwrt') return !a?.data ? 'Log in to this router first.' : !a.data.routes ? 'This OpenWrt device only passes the network on. Block the device on your main router.' : 'This router’s login may not change its firewall.';
  if (!HA) return r.kind === 'cudy' ? 'Blocking on a Cudy works in the Home Assistant app, through its Cudy integration.' : 'Blocking on this router works in the Home Assistant app, if Home Assistant has an integration for its brand.';
  return r.kind === 'cudy' ? 'Home Assistant has no internet switch for this device yet. Turn on client controls in the options of the Cudy integration.' : 'Home Assistant has no block switch for this device. Add the integration for your router’s brand, see Controls.';
}
async function onItself(k, macs, pause) {
  const done = await onRouter(k, s => (KINDS[router(k).kind].block || wrtBlock)(s, macs, pause)), d = active[k]?.data;
  if (d?.blocks) d.blocks = [...d.blocks.filter(m => !macs.includes(m)), ...macs.filter((m, i) => done[i])]; return done.filter(x => x !== pause).length;
}
async function setPause(mac, pause) {
  if (pause && keepers().has(mac, known(mac)?.ip)) throw new Refused('This is one of your routers, or the computer My Network runs on. Blocking it would cut you off.');
  const b = blockOf(mac); if (!b) throw new Refused(whyNot(known(mac)?.router));
  if (b.by === 'router') return !await onItself(b.k, [mac], pause);
  const pick = () => found.clients[mac], e = pick(), on = e.inv ? pause : !pause;
  await turn(e.id, on); return settled(pick, on ? 'on' : 'off');
}

async function setItem(r, id, value) {
  const pick = () => boxOf(r)?.items?.find(x => x.id === id), e = pick();
  if (!e || !(e.kind === 'button' ? pressable(e) : usable(e))) throw new Refused('This control is not available right now.');
  if (e.kind === 'button') { await ha('/services/button/press', { entity_id: id }); return true; }
  if (e.kind === 'select') { if (!e.options.includes(String(value))) throw new Refused('This choice is not available.'); await ha('/services/select/select_option', { entity_id: id, option: String(value) }); return settled(pick, String(value)); }
  await turn(id, !!value); return settled(pick, value ? 'on' : 'off');
}
async function pauseGroup(group, pause, can) {
  const macs = Object.keys(settings.devices).filter(m => settings.devices[m].group === group && known(m) && can(known(m).router)), keep = keepers(), able = macs.filter(m => blockOf(m) && !(pause && keep.has(m, known(m).ip))), list = able.filter(m => blockOf(m).by === 'ha'), own = {};
  if (!able.length) throw new Refused(macs.length ? whyNot(known(macs[0]).router) : 'No device in this group.');
  for (const m of able) { const b = blockOf(m); if (b.by === 'router') (own[b.k] ??= []).push(m); } let late = 0; for (const [k, some] of Object.entries(own)) late += await onItself(k, some, pause);
  const want = m => (found.clients[m]?.inv ? pause : !pause) ? 'on' : 'off'; for (const m of list) await turn(found.clients[m].id, want(m) === 'on');
  const left = () => list.filter(m => found.clients[m]?.state !== want(m));
  if (list.length) for (const ms of [1500, 4000, 6000]) {
    await new Promise(r => setTimeout(r, process.env.POLL ? 50 : ms));
    await ha('/services/homeassistant/update_entity', { entity_id: left().map(m => found.clients[m]?.id).filter(Boolean) }).catch(() => {});
    await findControls(); if (!left().length) break;
  }
  const skipped = macs.length - able.length; late += left().length;
  return [late ? late + ' not confirmed yet.' : '', skipped ? skipped + ' can’t be blocked, for example because they are offline.' : ''].filter(Boolean).join(' ');
}

// ---------- alerts ----------
const clean = s => String(s || '').replace(/[^\p{L}\p{N} ._:’'-]/gu, '').slice(0, 60);      // names come from the network
const nameOf = (mac, d) => clean(settings.devices[mac]?.name || d?.name || usage.known[mac]?.name) || 'Unknown device';
const clock = (t = Date.now()) => new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function alertUser(type, title, text, actions) {
  settings.events.unshift({ t: Date.now(), type, title, text }); settings.events.length = Math.min(settings.events.length, 200); saveSettings();
  if (!HA || !(type === 'report' || (type === 'new' ? OPT.notify_new_devices : OPT.notify_problems))) return;
  const phone = String(OPT.notify_service || '').replace(/^notify\./, '');
  ha('/services/persistent_notification/create', { title, message: text, notification_id: 'my_network_' + crypto.randomBytes(6).toString('hex') }).catch(e => console.error('Alert:', e.message));
  if (/^[a-z0-9_]+$/.test(phone)) ha('/services/notify/' + phone, { title, message: text, ...(actions && { data: { actions } }) }).catch(e => console.error('Phone alert:', e.message));
}
function alertNew(list) {
  const line = d => `${nameOf(d.mac, d)}, IP ${clean(d.ip) || 'unknown'}, ${clean(d.link)}, MAC ${d.mac}, connected ${clock()}`;
  const id = list[0].mac.replace(/:/g, '');
  alertUser('new', list.length === 1 ? 'New device on your network' : list.length + ' new devices on your network', list.map(line).join('\n'),
    list.length === 1 ? [{ action: 'MYNET_TRUST_' + id, title: 'Trust' }, { action: 'MYNET_PAUSE_' + id, title: 'Block internet' }] : undefined);
}
// The Trust and Pause buttons on the phone alert.
function listen(wait = 5000) {
  if (!HA || typeof WebSocket === 'undefined') return;
  let ws; try { ws = new WebSocket(HA_WS); } catch { return; }
  ws.onmessage = async m => {
    let d; try { d = JSON.parse(m.data); } catch { return; }
    if (d.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: process.env.SUPERVISOR_TOKEN }));
    if (d.type === 'auth_ok') { wait = 5000; ws.send(JSON.stringify({ id: 1, type: 'subscribe_events', event_type: 'mobile_app_notification_action' })); }
    const a = d.type === 'event' && /^MYNET_(TRUST|PAUSE)_([0-9A-F]{12})$/.exec(d.event?.data?.action || '');
    if (!a) return;
    const mac = a[2].match(/../g).join(':'); if (!Object.hasOwn(usage.known, mac)) return;
    if (a[1] === 'TRUST') { (settings.devices[mac] ??= {}).trusted = true; saveSettings(); return; }
    try { await findControls(); const ok = await setPause(mac, true); alertUser('control', ok ? 'Internet blocked' : 'Block not confirmed', nameOf(mac)); }
    catch (e) { alertUser('control', 'Could not block ' + nameOf(mac), e instanceof Refused ? e.message : 'Home Assistant did not answer.'); }
  };
  ws.onerror = () => {}; ws.onclose = () => setTimeout(listen, wait, Math.min(wait * 2, 300000));
}

// ---------- daily totals ----------
const usage = load('usage.json', { days: {}, known: {} });
let dirty = false;
function save() { if (dirty && store('usage.json', usage)) dirty = false; }
setInterval(save, 30000);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { save(); process.exit(); });

const dayOf = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const isMac = m => /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(m || '');
// Older versions stored the connection type as part of the name.
for (const x of Object.values(usage.known)) { const m = !x.link && /^(.*?)\s*((?:2\.4G|5G|6G) (?:Wi-Fi|Guest Network)|Wired)$/.exec(x.name); if (m) { x.name = m[1]; x.link = m[2]; } }
// Add what the router's counter gained. It restarts at zero when the router reconnects.
function gained(k, r, total, now) {
  const all = usage.counter ??= {}, last = all[k];
  if (last && last.name === total.name && (last.day === dayOf(now) || now - last.t < 600000))
    for (const x of ['down', 'up']) r[x] += total[x] >= last[x] ? total[x] - last[x] : total.wrap && wrapped(last[x], total[x], total.since, now - last.t) ? total[x] - last[x] + BIG : total[x];
  all[k] = { ...total, t: now, day: dayOf(now) };
}
const plus = (o, x) => { o.down += (x.down || 0) * (x.ms || 0) / 8000; o.up += (x.up || 0) * (x.ms || 0) / 8000; };
const onOpenwrt = () => new Set(settings.routers.filter(r => r.kind === 'openwrt').flatMap(r => (active[r.id]?.data?.devices || []).map(d => d.mac)));
// More upload than usual can mean that a camera or computer is sending your data away.
const rush = {};
function watchUpload(d, now) {
  const most = settings.guard.upload; if (!(most > 0) || !(d.up > 0) || !d.ms) return; const x = rush[d.mac] ??= { from: now, up: 0 }; if (now - x.from > 3600000) { x.from = now; x.up = 0; } x.up += d.up * d.ms / 8000;
  if (x.up > most * 1e9 && x.day !== dayOf(now)) { x.day = dayOf(now); alertUser('security', nameOf(d.mac, d) + ' uploads a lot', 'About ' + (x.up / 1e9).toFixed(1) + ' GB within an hour. If you did not expect this, block it on the Security page.'); }
}
// Remembers the router's safety settings and tells you when they change.
function noteChange(k, now) {
  if (!now) return; const old = settings.finger[k], diff = Object.keys(now).filter(x => now[x] != null && old?.[x] !== now[x]), told = diff.filter(x => old?.[x] != null); if (!diff.length) return;
  const cut = v => clean(String(v).replace(/,/g, ' ·')).slice(0, 60) || 'none'; settings.finger[k] = { ...old, ...Object.fromEntries(diff.map(x => [x, now[x]])) }; saveSettings();
  if (told.length && settings.guard.change && !(Date.now() - (ownChange[k] || 0) < 180000)) alertUser('security', clean(router(k)?.name) + ': settings changed', told.map(x => x === 'Firewall rules' ? 'The list of firewall rules changed' : x + ': ' + cut(old[x]) + ' → ' + cut(now[x])).join('\n') + '\nIf this was not you or your provider, change the router’s password.');
}
const isCam = (mac, k) => { const o = settings.devices[mac] || {}; return o.type ? o.type === 'camera' : /cam|ezviz|hikvision|dahua|\bcs-|doorbell/i.test(o.name || k.name || ''); };
function count(k, data) {
  const now = Date.now(), day = usage.days[dayOf(now)] ??= {}, r = day[k] ??= { down: 0, up: 0, dev: {} };
  if (data.total) gained(k, r, data.total, now); else plus(r, data);
  // A device on an OpenWrt extender can also be in the Cudy list: count it on the extender only.
  const skip = router(k).kind === 'cudy' ? onOpenwrt() : new Set(), fresh = [];
  for (const d of data.devices) {
    if (!isMac(d.mac) || skip.has(d.mac)) continue;
    plus(r.dev[d.mac] ??= { down: 0, up: 0 }, d); watchUpload(d, now);
    const old = usage.known[d.mac], on = (usage.on ??= {})[d.mac] ??= [], last = on.at(-1);
    if (last && now - last[1] < 180000) last[1] = now; else on.push([now, now]);
    while (on.length > 100 || (on[0] && now - on[0][1] > 7 * 86400000)) on.shift();
    if (!old) fresh.push(d);
    usage.known[d.mac] = { name: d.name || old?.name || '', ip: d.ip || old?.ip || '', link: d.link, router: k, last: now, first: old ? old.first : now, ...(old?.isNew && { isNew: true }) };
  }
  for (const key of Object.keys(usage.days).sort().slice(0, -92)) delete usage.days[key];
  for (const [mac, x] of Object.entries(usage.known)) if (now - x.last > 30 * 86400000) { delete usage.known[mac]; delete usage.on?.[mac]; }
  // The first reading only learns what is already there.
  usage.baseline ??= {};
  if (usage.baseline[k]) { if (fresh.length) { for (const d of fresh) usage.known[d.mac].isNew = true; alertNew(fresh); } }
  else usage.baseline[k] = true;
  dirty = true;
}
const known = mac => Object.hasOwn(usage.known, mac) ? usage.known[mac] : null;
function sum(mac, days) {
  const out = { down: 0, up: 0 };
  for (const day of days) for (const r of Object.values(usage.days[day] || {})) if (Object.hasOwn(r.dev, mac)) { out.down += r.dev[mac].down; out.up += r.dev[mac].up; }
  return out;
}
const today = mac => sum(mac, [dayOf(Date.now())]);
const lastDays = (n, skip = 0) => [...Array(n)].map((_, i) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i - skip); return dayOf(d); });
function report(n, skip = 0) {
  const days = lastDays(n, skip);
  const macs = new Set(days.flatMap(d => Object.values(usage.days[d] || {}).flatMap(r => Object.keys(r.dev))));
  return { days: n, counted: days.filter(d => usage.days[d]).length,
    routers: settings.routers.map(r => ({ id: r.id, name: r.name, down: days.reduce((a, d) => a + (usage.days[d]?.[r.id]?.down || 0), 0), up: days.reduce((a, d) => a + (usage.days[d]?.[r.id]?.up || 0), 0) })),
    devices: [...macs].map(mac => ({ mac, name: settings.devices[mac]?.name || known(mac)?.name || mac, ...sum(mac, days) })).sort((a, b) => b.down - a.down).slice(0, 25) };
}

const historyOf = mac => ({ days: lastDays(14).map(day => ({ day, counted: !!usage.days[day], ...sum(mac, [day]) })), online: usage.on?.[mac] || [] });
// Signal of the Wi-Fi link that brings in the internet: one point every 5 minutes, for a week.
const linkNow = {};
function noteLink(k, link) {
  if (!link) return; const b = linkNow[k] ??= { from: Date.now(), s: [], r: [] }; b.s.push(link.signal); if (link.rate) b.r.push(link.rate);
  if (Date.now() - b.from < (process.env.POLL ? 1000 : 300000)) return;
  const avg = x => x.length ? Math.round(x.reduce((p, q) => p + q, 0) / x.length) : null, list = (usage.link ??= {})[k] ??= [];
  list.push([Date.now(), avg(b.s), avg(b.r)]); while (list.length > 2016) list.shift(); delete linkNow[k]; dirty = true;
}

// Fibre signal: one point every 30 minutes, for a week.
const fibreNow = {};
function noteFibre(k, text) {
  const v = parseFloat(text); if (!Number.isFinite(v)) return; const b = fibreNow[k] ??= { from: Date.now(), v: [] }, list = (usage.fibre ??= {})[k] ??= []; b.v.push(v);
  if (list.length && Date.now() - b.from < (process.env.POLL ? 1000 : 1800000)) return;      // the first point is saved at once
  list.push([Date.now(), Math.round(b.v.reduce((a, x) => a + x, 0) / b.v.length * 10) / 10]); while (list.length > 336) list.shift(); delete fibreNow[k]; dirty = true;
}

// ---------- background reading: one login per router, shared by all browsers ----------
const active = {};                                 // router -> { s, data, error, timer }
const ended = {};                                  // router -> message for the login box
const rest = {}, REST = process.env.POLL ? 2500 : 300000;      // TP-Link allows one person at a time
async function read(k) {
  const a = active[k];
  if (!a) return;
  try {
    const data = await KINDS[router(k).kind].status(a.s);
    if (active[k] !== a) return;
    a.data = { ...data, t: Date.now() }; a.error = null; a.good = Date.now();
    count(k, data); noteLink(k, data.link); noteFibre(k, data.fibre); noteChange(k, data.finger); watchCables(k, router(k).name, data.jacks);
  } catch (e) {
    if (active[k] !== a) return;
    if (e instanceof LoggedOut) {
      if (router(k).kind === 'tplink' && loginFor(k) && !savedBad[k]) { rest[k] = Date.now() + REST; drop(k, 'The router ended the login, for example because someone opened its own page. This app logs in again in 5 minutes, or now with Use saved login.'); if (HA) later(k, REST); return; }
      // The router ended the login again within a minute: wait, so this app and someone on the router's own page don't keep pushing each other out.
      if (logins[k]?.auto && !savedBad[k] && Date.now() - (a.again || 0) < WAIT) { cableAway(k); a.error = 'The router ended the login. Logging in again in a moment…'; a.timer = setTimeout(read, Math.max(1000, a.again + WAIT - Date.now()), k); return; }
      if (!loginFor(k) || savedBad[k] || Date.now() - (a.again || 0) < WAIT) return drop(k, 'The session ended. Please log in again.');
      a.again = Date.now();
      try {
        const s = await useSaved(k);
        if (active[k] !== a) return signOut(k, s);
        a.s = s; return read(k);
      } catch (x) {
        if (active[k] !== a) return;
        if (x instanceof NeedsCode) alertUser('router', clean(router(k).name) + ' asks for its code', 'Open My Network and type the code to see this router again.');
        if (x instanceof Refused) return drop(k, x.message);
        e = x;
      }
    }
    if (!a.error) console.error(k, e.message);
    cableAway(k); a.error = 'Can’t reach this router. Trying again…'; a.failed = (a.failed || 0) + 1;
  }
  a.timer = setTimeout(read, a.error ? Math.max(5000, POLL[router(k).kind]) : POLL[router(k).kind], k);
}
function drop(k, message) {
  cableAway(k); clearTimeout(active[k]?.timer); delete active[k]; if (message) ended[k] = message; else delete ended[k];
  for (const mine of sessions.values()) mine.delete(k);
  if (HA && message) later(k, 60000);
}
// Home Assistant: log in by itself and keep trying while a router is off.
const retry = {};
function later(k, ms) { clearTimeout(retry[k]); retry[k] = setTimeout(connect, ms, k); }
async function connect(k) {
  if (active[k] || !router(k) || (!open(k) && (!loginFor(k) || savedBad[k]))) return;
  try { const s = await useSaved(k); if (active[k] || !router(k)) return signOut(k, s); active[k] = { s, good: Date.now() }; delete ended[k]; console.log(router(k).name + ': logged in'); read(k); }
  catch (e) { const ask = e instanceof NeedsCode; if (!ask) console.error(k + ':', e.message); if (!savedBad[k]) { ended[k] = ask || e instanceof Later ? e.message : 'Can’t reach this router. Trying again…'; later(k, ask ? 60000 : e instanceof Later ? REST : 30000); } }
}

// ---------- internet quality ----------
const TARGETS = (process.env.PING || '1.1.1.1:443,8.8.8.8:443').split(',');
const quality = { points: [], online: null };
const knock = target => new Promise(done => {
  const [h, p] = target.split(':'), t = process.hrtime.bigint(), c = net.connect({ host: h, port: +p });
  const end = v => { c.destroy(); done(v); };
  c.setTimeout(3000, () => end(null)); c.on('error', () => end(null)); c.on('connect', () => end(Number(process.hrtime.bigint() - t) / 1e6));
});
// The address the internet sees, from the speed test server. Asked every 30 minutes and after an outage.
const pub = { t: 0, ip: '', country: '', server: '' };
async function askPublic() {
  if (Date.now() - pub.t < (pub.ip ? 1800000 : 300000)) return; pub.t = Date.now();
  try {
    const r = await fetch(SPEED + '/cdn-cgi/trace', { signal: AbortSignal.timeout(8000) }), t = r.ok ? (await r.text()).slice(0, 2000) : '', get = n => (new RegExp('^' + n + '=(.*)$', 'm').exec(t) || [])[1] || '';
    const ip = get('ip').trim(); Object.assign(pub, net.isIP(ip) ? { ip, country: /^[A-Z]{2}$/.test(get('loc')) ? get('loc') : '', server: /^[A-Z]{3}$/.test(get('colo')) ? get('colo') : '' } : { ip: '', country: '', server: '' });
  } catch { pub.ip = pub.country = pub.server = ''; }
}
let misses = 0, lastCheck = 0;
async function checkInternet() {
  const all = await Promise.all(TARGETS.map(knock)), good = all.filter(x => x != null), now = Date.now();
  // After sleep, the gap is not an outage.
  if (lastCheck && now - lastCheck > CHECK * 4) { misses = 0; if (settings.outages[0] && !settings.outages[0].to) settings.outages[0].to = lastCheck; quality.online = null; }
  lastCheck = now;
  quality.points.push({ t: now, ms: good.length ? Math.round(Math.min(...good) * 10) / 10 : null, lost: all.length - good.length, sent: all.length });
  quality.points = quality.points.filter(p => now - p.t < 7200000);
  if (good.length) {
    if (quality.online === false) pub.t = 0; misses = 0; quality.online = true; askPublic(); const o = settings.outages[0];
    if (o && !o.to) { o.to = now; alertUser('internet', 'Internet is back', `It was down from ${clock(o.from)} to ${clock(now)}.`); }
  } else if (++misses >= 2 && quality.online !== false) {
    quality.online = false;
    if (!settings.outages[0] || settings.outages[0].to) { settings.outages.unshift({ from: quality.points.at(-2)?.t || now }); settings.outages.length = Math.min(settings.outages.length, 100); }
    alertUser('internet', 'Internet is down', 'No answer from the internet since ' + clock(settings.outages[0].from) + '.');
  }
}

// ---------- data this month ----------
function months(now = new Date()) {
  const m = settings.month, start = new Date(now.getFullYear(), now.getMonth() - (now.getDate() < m.day ? 1 : 0), m.day, 12), from = dayOf(start), days = Object.keys(usage.days).filter(d => d >= from).sort(), all = {};
  for (const r of settings.routers) { const o = all[r.id] = { down: 0, up: 0 }; for (const d of days) { const x = usage.days[d][r.id]; if (x) { o.down += x.down; o.up += x.up; } } }
  // By itself: the router with the most data, because the one on the internet side carries everything.
  const id = router(m.router) ? m.router : Object.keys(all).sort((a, b) => all[b].down + all[b].up - all[a].down - all[a].up)[0];
  return { from, since: days[0] || '', id: id || '', ...(all[id] || { down: 0, up: 0 }) };
}
function checkMonth() {
  const m = settings.month; if (!(m.limit > 0)) return; const x = months(), part = (x.down + x.up) / (m.limit * 1e9), level = part >= 1 ? 100 : part >= .8 ? 80 : 0, key = x.from + '/' + m.limit;
  if (!level || (m.toldFor === key && m.told >= level)) return; m.toldFor = key; m.told = level;
  alertUser('limit', level === 100 ? 'Monthly data limit reached' : '80% of your monthly data is used', ((x.down + x.up) / 1e9).toFixed(1) + ' of ' + m.limit + ' GB since ' + x.from + '.');
}
// ---------- restart after a long outage ----------
// Off until you turn it on. At most twice a day and once an hour, so it can't keep restarting.
let downSince = 0;
async function heal(now = Date.now()) {
  if (quality.online !== false) { downSince = 0; return; } downSince ||= now;
  const x = settings.heal, r = router(x.router), quick = !!process.env.POLL; if (!x.on || !r || now - downSince < x.wait * (quick ? 100 : 60000)) return;
  if (x.day !== dayOf(now)) { x.day = dayOf(now); x.count = 0; }
  if (x.count >= 2 || now - (x.last || 0) < (quick ? 1500 : 3600000)) return;
  x.count++; x.last = now; if (!saveSettings()) return;      // noted first, so a crash can't repeat it
  try { await control({ action: 'reboot', router: r.id }, () => true, true); alertUser('rule', clean(r.name) + ' restarted by itself', 'The internet was down for ' + x.wait + ' minutes. Restart ' + x.count + ' of 2 today.'); }
  catch (e) { alertUser('rule', 'Could not restart ' + clean(r.name), 'The internet is down. ' + (e instanceof Refused ? e.message : 'The router or Home Assistant did not answer.')); }
}

// ---------- timers, schedules and device alerts ----------
const lowFibre = {};                               // router -> weak readings in a row
const minutes = s => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s || ''); return m ? +m[1] * 60 + +m[2] : null; };
function inside(s, d = new Date()) { const a = minutes(s.from), b = minutes(s.to), n = d.getHours() * 60 + d.getMinutes(); return a < b ? n >= a && n < b : n >= a || n < b; }
const told = {};                                   // alerts already given
const once = (key, on, up, down) => { if (on && !told[key]) { told[key] = Date.now(); up(); } else if (!on && told[key]) { delete told[key]; down?.(); } };
async function checkRest() {
  const now = Date.now();
  for (const r of settings.routers) {
    const a = active[r.id]; if (!a) continue;
    once('router-' + r.id, !!a.error && now - (a.good || now) > 120000, () => alertUser('router', clean(r.name) + ' is not answering', 'Last answer ' + clock(a.good) + '.'), () => alertUser('router', clean(r.name) + ' is answering again', clock()));
  }
  for (const [mac, k] of Object.entries(usage.known)) {
    const o = settings.devices[mac] || {}, key = 'gone-' + mac, cam = settings.guard.cameras && !o.watch && isCam(mac, k);
    if ((o.watch || cam) && active[k.router]?.data && !active[k.router].error)
      once(key, now - k.last > (process.env.POLL ? 2500 : 180000) && (o.watch || !!told[key] || now - k.last < 3600000), () => alertUser('device', nameOf(mac) + ' is offline', 'Last seen ' + clock(k.last) + '.'), () => alertUser('device', nameOf(mac) + ' is back online', clock()));
    if (o.limit > 0) { const t = today(mac), key = 'limit-' + mac + dayOf(now); if (o.limitDay !== dayOf(now) && t.down + t.up > o.limit * 1e9) { o.limitDay = dayOf(now); alertUser('limit', nameOf(mac) + ' used more than ' + o.limit + ' GB today', 'About ' + ((t.down + t.up) / 1e9).toFixed(1) + ' GB so far.'); } }
  }
  for (const r of settings.routers) {
    const last = (usage.link?.[r.id] || []).filter(p => now - p[0] < 900000).slice(-2); if (last.length < 2) continue;
    const weak = last.every(p => p[1] < -75), fine = last.every(p => p[1] >= -72);
    once('link-' + r.id, weak || (!!told['link-' + r.id] && !fine), () => alertUser('router', 'Weak internet Wi-Fi link', clean(r.name) + ' receives your internet at ' + last[1][1] + ' dBm. Moving it may help.'), () => alertUser('router', 'Internet Wi-Fi link is better', clean(r.name) + ': ' + last[1][1] + ' dBm.'));
  }
  for (const r of settings.routers) {
    const a = active[r.id], v = a?.data && !a.error ? parseFloat(a.data.fibre) : NaN; if (!Number.isFinite(v)) continue;
    lowFibre[r.id] = v < -26 ? (lowFibre[r.id] || 0) + 1 : v >= -25 ? 0 : lowFibre[r.id] || 0;
    once('fibre-' + r.id, lowFibre[r.id] >= 3, () => alertUser('router', 'Weak fibre signal', clean(r.name) + ' receives ' + v + ' dBm. Check that the fibre cable is not bent or loose. If it stays weak, call your provider.'), () => alertUser('router', 'Fibre signal is good again', clean(r.name) + ': ' + v + ' dBm.'));
  }
  watchConflicts(); checkMonth(); await heal();
  weekly(); daily(); runRules();
  if (HA) await findControls();
  // Wi-Fi that must come back on. Kept on disk, so a restart does not forget it.
  for (const j of [...settings.jobs]) if (now >= j.at && router(j.router)) try {
    const ok = await setWifi(j.router, j.band, true);
    if (ok) { settings.jobs = settings.jobs.filter(x => x !== j); alertUser('control', j.band + ' Wi-Fi is back on', clean(router(j.router).name)); }
  } catch (e) { if (!j.warned) { j.warned = true; alertUser('control', 'Could not turn ' + j.band + ' Wi-Fi back on', 'Trying again every half minute. ' + (e instanceof Refused ? e.message : '')); } }
  // Night pause: acts only when the time window starts or ends, so you can still change it by hand.
  for (const [mac, o] of Object.entries(settings.devices)) {
    const want = !!o.sched?.on && inside(o.sched);
    if (want === !!settings.paused[mac] || !blockOf(mac)) continue;
    try { if (await setPause(mac, want)) { if (want) settings.paused[mac] = true; else delete settings.paused[mac]; alertUser('control', want ? 'Internet blocked by schedule' : 'Internet back by schedule', nameOf(mac)); } }
    catch (e) { console.error('Schedule:', e.message); }
  }
  if (HA) { await sendSensors().catch(e => console.error('Sensors:', e.message)); await sendPanel(); }
}
// A rule is one control with a time. Only these controls can be used.
function ruleBody(b) {
  const r = router(b?.router), on = !!b?.on, need = kind => { if (!r || (kind && r.kind !== kind)) throw new Refused('Choose a router for this.'); }, ha = () => { if (!HA) throw new Refused('This works in the Home Assistant app only.'); };
  switch (b?.action) {
    case 'reboot': need(); if (r.kind !== 'openwrt' && !native(r)) ha(); return { action: 'reboot', router: r.id };
    case 'restartwifi': need('openwrt'); return { action: 'restartwifi', router: r.id };
    case 'radio': need('openwrt'); if (!/^[a-z0-9_]{1,20}$/i.test(b.radio)) break; return { action: 'radio', router: r.id, radio: b.radio, on };
    case 'wifi': need(); if (r.kind !== 'cudy' && !native(r)) break; if (r.kind === 'cudy') ha(); if (!BANDS.includes(b.band)) break; return { action: 'wifi', router: r.id, band: b.band, on };
    case 'entity': need(); ha(); if (r.kind === 'openwrt' || !/^switch\.[a-z0-9_]{1,120}$/.test(b.id)) break; return { action: 'entity', router: r.id, id: b.id, value: !!b.value, name: text40(b.name) };
    case 'group': if (!text40(b.group)) break; return { action: 'group', group: text40(b.group), on };
    case 'speedtest': return { action: 'speedtest' };
  }
  throw new Refused('Choose what to do.');
}
function ruleName(b) {
  const r = clean(router(b.router)?.name);
  return { reboot: 'Restart ' + r, restartwifi: 'Restart Wi-Fi on ' + r, radio: `${r}: Wi-Fi ${b.on ? 'on' : 'off'}`, wifi: `${r}: ${b.band} Wi-Fi ${b.on ? 'on' : 'off'}`, entity: `${r}: ${b.name} ${b.value ? 'on' : 'off'}`, group: `${b.group}: ${b.on ? 'block internet' : 'unblock'}`, speedtest: 'Speed test' }[b.action];
}
function setRule(b) {
  if (minutes(b.time) == null) throw new Refused('Enter a time.');
  const days = [...new Set(Array.isArray(b.days) ? b.days : [])].filter(d => Number.isInteger(d) && d >= 0 && d <= 6).sort(); if (!days.length) throw new Refused('Choose at least one day.');
  return { id: 'r_' + crypto.randomBytes(4).toString('hex'), on: b.on !== false, time: b.time, days, body: ruleBody(b.body) };
}
function changeRules(b) {
  if (b.action === 'add') {
    if (settings.rules.length >= 40) throw new Refused('40 rules is the most.');
    const n = setRule(b), d = new Date(); if (n.time === String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') && !process.env.POLL) n.last = dayOf(d) + n.time;       // not in this very minute
    settings.rules.push(n); saveSettings(); return { id: n.id };
  }
  const x = settings.rules.find(r => r.id === b.id); if (!x) throw new Refused('Unknown rule.');
  if (b.action === 'switch') x.on = !!b.on; else if (b.action === 'remove') settings.rules = settings.rules.filter(r => r !== x); else throw new Refused('Bad request.');
  saveSettings(); return {};
}
// Runs each rule once, up to 10 minutes late. Marked as done first, so a restart can't repeat it.
function runRules(d = new Date()) {
  for (const x of settings.rules) {
    const late = d.getHours() * 60 + d.getMinutes() - minutes(x.time), key = dayOf(d) + x.time;
    if (!x.on || !x.days.includes(d.getDay()) || late < 0 || late > 10 || x.last === key) continue;
    x.last = key; if (!saveSettings()) continue;
    (async () => { if (x.body.action !== 'speedtest') return control(x.body, () => true, true); if (!busyTest()) await speedTest(); return {}; })()
      .then(r => alertUser('rule', 'Done: ' + ruleName(x.body), r.message || 'By automation at ' + x.time), e => alertUser('rule', 'Did not work: ' + ruleName(x.body), e instanceof Refused ? e.message : 'The router or Home Assistant did not answer.'));
  }
}
function weekly(d = new Date()) {
  const w = settings.weekly; if (!w.on || d.getDay() !== 1 || d.getHours() < 9 || w.last === dayOf(d)) return;
  w.last = dayOf(d); saveSettings(); const r = report(7, 1); if (r.counted < 3) return;
  const gb = v => (v / 1e9).toFixed(1) + ' GB', top = root(view(null)), line = r.routers.find(x => x.id === top?.id) || [...r.routers].sort((a, b) => b.down - a.down)[0], cuts = settings.outages.filter(o => d - o.from < 7 * 86400000).length;
  alertUser('report', 'Your network last week', [line ? `Downloaded ${gb(line.down)}, uploaded ${gb(line.up)}` : '', ...r.devices.slice(0, 5).map((x, i) => `${i + 1}. ${clean(x.name)}: about ${gb(x.down)}`), 'Internet went down: ' + (cuts === 1 ? 'once' : cuts + ' times'), r.counted < 7 ? r.counted + ' of 7 days counted.' : ''].filter(Boolean).join('\n'));
}
// Every evening, up to two hours late.
function daily(d = new Date()) {
  const x = settings.daily, at = minutes(x.time), late = d.getHours() * 60 + d.getMinutes() - at; if (!x.on || at == null || x.last === dayOf(d) || late < 0 || late > 120) return;
  x.last = dayOf(d); if (!saveSettings()) return; const gb = v => v >= 1e9 ? (v / 1e9).toFixed(1) + ' GB' : Math.round(v / 1e6) + ' MB', r = report(1), midnight = new Date(d).setHours(0, 0, 0, 0);
  const top = [...r.routers].sort((a, b) => b.down + b.up - a.down - a.up)[0], cuts = settings.outages.filter(o => (o.to || +d) > midnight).length, fresh = Object.values(usage.known).filter(k => k.isNew && k.first > midnight).length, m = months();
  const fibre = settings.routers.filter(q => active[q.id]?.data?.fibre && !active[q.id].error).map(q => clean(q.name) + ' fibre signal: ' + active[q.id].data.fibre);
  alertUser('report', 'Your network today', [top ? 'Downloaded ' + gb(top.down) + ', uploaded ' + gb(top.up) : '', ...r.devices.filter(q => q.down > 0).slice(0, 3).map((q, i) => (i + 1) + '. ' + clean(q.name) + ': about ' + gb(q.down)), 'New devices: ' + fresh, 'Internet went down: ' + (cuts === 1 ? 'once' : cuts + ' times'), ...fibre, settings.month.limit > 0 ? 'This month: ' + gb(m.down + m.up) + ' of ' + settings.month.limit + ' GB' : ''].filter(Boolean).join('\n'));
}
// One speed test a night, within two hours of the chosen time.
async function nightly(d = new Date()) {
  const n = settings.auto, at = minutes(n.time); if (!n.on || at == null || n.last === dayOf(d) || !quality.online || busyTest()) return;
  const late = d.getHours() * 60 + d.getMinutes() - at; if (late < 0 || late > 120) return;
  n.last = dayOf(d); saveSettings(); const before = settings.tests.slice(0, 10).map(x => x.down).sort((a, b) => a - b); await speedTest();
  if (test.phase === 'done' && before.length >= 5 && test.down < before[before.length >> 1] * .6) alertUser('speed', 'Internet is slower than usual', `${(test.down / 1e6).toFixed(0)} Mbps now, usually about ${(before[before.length >> 1] / 1e6).toFixed(0)} Mbps.`);
}
const sentFor = new Set();                         // sensors a router really has
const mqttSay = (topic, payload) => ha('/services/mqtt/publish', { topic, payload, retain: true });
const mqttTold = {};                               // router -> the description Home Assistant has
const THINGS = {
  online: ['Online', { p: 'binary_sensor', device_class: 'connectivity', payload_on: 'on', payload_off: 'off' }], devices: ['Devices', { icon: 'mdi:devices', state_class: 'measurement' }],
  download: ['Download', { unit_of_measurement: 'Mbit/s', device_class: 'data_rate', state_class: 'measurement' }], upload: ['Upload', { unit_of_measurement: 'Mbit/s', device_class: 'data_rate', state_class: 'measurement' }],
  download_today: ['Download today', { unit_of_measurement: 'GB', device_class: 'data_size', state_class: 'total_increasing' }], upload_today: ['Upload today', { unit_of_measurement: 'GB', device_class: 'data_size', state_class: 'total_increasing' }],
  internet: ['Internet', { icon: 'mdi:web' }], memory: ['Memory', { unit_of_measurement: '%', icon: 'mdi:memory', state_class: 'measurement' }],
  fibre_signal: ['Fibre signal', { unit_of_measurement: 'dBm', device_class: 'signal_strength', state_class: 'measurement' }], fibre_sent: ['Fibre signal sent', { unit_of_measurement: 'dBm', device_class: 'signal_strength', state_class: 'measurement' }],
  fibre_temperature: ['Fibre temperature', { unit_of_measurement: '°C', device_class: 'temperature', state_class: 'measurement' }], fibre_errors: ['Fibre errors', { icon: 'mdi:alert-circle-outline', state_class: 'total_increasing' }]
};
let mqttLine = Promise.resolve();                  // one job after the other, so nothing old is sent after a removal
const inLine = job => { const p = mqttLine.then(job); mqttLine = p.catch(() => {}); return p; };
const sendMqtt = (v, first) => inLine(async () => {
  for (const id of Object.keys(mqttTold)) if (!router(id)) await takeBack(id);
  for (const r of v.routers) {
    if (!router(r.id) || !(first || settings.mqtt.on)) continue;
    const x = v.status[r.id], good = x.state === 'ok', more = x.fibreMore || {}, id = 'my_network_' + r.id, two = n => n == null ? null : Math.round(n * 100) / 100;
    const now = { online: good ? 'on' : x.state === 'error' ? 'off' : null };
    if (good) Object.assign(now, { devices: x.devices.length, internet: x.internet || null, memory: x.memory ?? null, fibre_signal: x.fibre ? parseFloat(x.fibre) : null, fibre_sent: two(more.sent), fibre_temperature: two(more.temp), fibre_errors: more.errors ?? null }, x.counted !== false && { download: two((x.down || 0) / 1e6), upload: two((x.up || 0) / 1e6), download_today: two(x.today.down / 1e9), upload_today: two(x.today.up / 1e9) });
    const has = (mqttTold[r.id] ??= { keys: new Set(['online', 'devices']), text: '' }).keys; for (const k in now) if (now[k] != null) has.add(k);
    const parts = {}; for (const k of Object.keys(THINGS)) if (has.has(k)) { const [name, a] = THINGS[k]; parts[k] = { p: 'sensor', ...a, name, unique_id: id + '_' + k, value_template: '{{ value_json.' + k + ' }}', expire_after: 300 }; }
    const text = JSON.stringify({ dev: { ids: [id], name: clean(r.name) || 'Router', mf: r.kind === 'other' ? 'Router' : KINDS[r.kind].name, ...(good && x.firmware && { sw: x.firmware }) }, o: { name: 'My Network' }, state_topic: 'my_network/' + r.id + '/state', cmps: parts });
    if (text !== mqttTold[r.id].text) { await mqttSay('homeassistant/device/' + id + '/config', text); mqttTold[r.id].text = text; }
    await mqttSay('my_network/' + r.id + '/state', JSON.stringify(now));
  }
});
async function takeBack(id) { delete mqttTold[id]; for (const t of ['homeassistant/device/my_network_' + id + '/config', 'my_network/' + id + '/state']) await mqttSay(t, '').catch(e => console.error('MQTT:', e.message)); }
const forgetMqtt = ids => inLine(async () => { for (const id of ids) await takeBack(id); });
async function sendSensors() {
  const s = view(null), top = root(s), d = top && s.status[top.id], online = Object.values(s.status).flatMap(x => x.state === 'ok' ? x.devices.map(y => y.mac) : []);
  const set = (id, state, name, a = {}) => ha('/states/' + id, { state: String(state), attributes: { friendly_name: 'My Network ' + name, ...a } });
  const rate = { unit_of_measurement: 'Mbit/s', device_class: 'data_rate', state_class: 'measurement' }, total = { unit_of_measurement: 'GB', device_class: 'data_size', state_class: 'total_increasing' };
  if (d?.state === 'ok' && d.counted !== false) {
    await set('sensor.my_network_download', ((d.down || 0) / 1e6).toFixed(2), 'download', rate); await set('sensor.my_network_upload', ((d.up || 0) / 1e6).toFixed(2), 'upload', rate);
    await set('sensor.my_network_download_today', (d.today.down / 1e9).toFixed(2), 'download today', total); await set('sensor.my_network_upload_today', (d.today.up / 1e9).toFixed(2), 'upload today', total);
  }
  await set('sensor.my_network_devices_online', new Set(online).size, 'devices online', { state_class: 'measurement', icon: 'mdi:devices' });
  const month = months(); if (month.since) await set('sensor.my_network_data_this_month', ((month.down + month.up) / 1e9).toFixed(2), 'data this month', total);
  // One set for each router. The id stays the same when you rename the router.
  for (const r of s.routers) {
    const x = s.status[r.id], good = x.state === 'ok', id = 'my_network_' + r.id, name = clean(r.name), num = { state_class: 'measurement' };
    await set('binary_sensor.' + id, good ? 'on' : x.state === 'error' ? 'off' : 'unknown', name, { device_class: 'connectivity' });
    const one = async (key, value, label, a) => { const k = r.id + key; if (value != null && Number.isFinite(+value)) sentFor.add(k); if (sentFor.has(k)) await set('sensor.' + id + '_' + key, value != null && Number.isFinite(+value) ? +value : 'unavailable', name + ' ' + label, { ...num, ...a }); };
    await one('devices', good ? x.devices.length : null, 'devices', { icon: 'mdi:devices' });
    await one('memory', good ? x.memory : null, 'memory', { unit_of_measurement: '%', icon: 'mdi:memory' });
    await one('fibre_signal', good && x.fibre ? parseFloat(x.fibre) : null, 'fibre signal', { unit_of_measurement: 'dBm', device_class: 'signal_strength' });
  }
  // Who is home: only devices you chose. Away after 10 minutes without a sign, and never while the router can't be read.
  for (const [mac, o] of Object.entries(settings.devices)) {
    const k = o.home && known(mac), a = k && active[k.router]; if (!a?.data || a.error) continue;
    await set('device_tracker.my_network_' + mac.replace(/:/g, '').toLowerCase(), Date.now() - k.last < (process.env.POLL ? 2500 : 600000) ? 'home' : 'not_home', '', { source_type: 'router', friendly_name: nameOf(mac) });
  }
  const ms = quality.points.at(-1)?.ms;
  if (ms != null) await set('sensor.my_network_response_time', ms, 'response time', { unit_of_measurement: 'ms', device_class: 'duration', state_class: 'measurement' });
  if (settings.mqtt.on) await sendMqtt(s).catch(e => console.error('MQTT:', e.message));
  if (quality.online != null) await set('binary_sensor.my_network_internet', quality.online ? 'on' : 'off', 'internet', { device_class: 'connectivity' });
}
// The list for Wall Panel Designer: routers, sockets and devices. It goes to the integration itself and not into
// a sensor, because Home Assistant would write every change into its database.
const short = v => crypto.createHash('sha256').update('panel ' + v).digest('hex').slice(0, 12), mbit = n => n == null || !Number.isFinite(+n) ? null : Math.max(0, Math.round(+n / 1e4) / 100);
function panelList(v) {
  const top = root(v), d = top && v.status[top.id], main = top?.id || v.routers[0]?.id || '', own = new Set(v.routers.map(r => r.id)), at = new Map(), name = (x, other) => clean(x).slice(0, 60) || other;
  const jack = p => ({ n: String(p.name || '').slice(0, 30), k: ['wan', 'fibre'].includes(p.kind) ? p.kind : 'lan', on: typeof p.on === 'boolean' ? p.on : null, s: p.speed > 0 ? +p.speed : null, d: mbit(p.down), u: mbit(p.up) });
  const boxes = v.routers.map(r => { const x = v.status[r.id], good = x.state === 'ok'; return { id: String(r.id), n: name(r.name, 'Router'), k: 'wifi', up: r.parent ? String(r.parent) : '', on: good ? true : x.state === 'error' ? false : null, s: good && x.fibre ? 'Fibre ' + x.fibre : '', d: good && x.counted !== false ? mbit(x.down) : null, u: good && x.counted !== false ? mbit(x.up) : null, j: good ? (x.jacks || []).slice(0, 24).map(jack) : [] }; });
  for (const s of v.switches) { const id = 'sw_' + s.id, keep = s.keep || [], line = (s.ports || []).find(p => keep.includes(p.n)); boxes.push({ id, n: name(s.name, 'Switch'), k: 'netswitch', up: main, on: !s.error, s: String(s.model || '').slice(0, 40), d: mbit(line?.down), u: mbit(line?.up), j: (s.ports || []).slice(0, 52).map(p => { const up = keep.includes(p.n), list = up ? [] : p.devices || []; for (const m of list) at.set(m.mac, id); return { ...jack(p), dv: list.slice(0, 8).map(m => short(m.mac)) }; }) }); }
  for (const x of v.extras) boxes.push({ id: x.id, n: name(x.name, 'Switch'), k: x.type === 'extender' ? 'accesspoint' : x.type === 'router' ? 'wifi' : 'netswitch', up: '', on: true, s: '', d: null, u: null, j: [], via: x.via });
  const known2 = new Set(boxes.map(b => b.id)), place = via => known2.has(via) ? via : at.get(via) || ''; for (const b of boxes) if ('via' in b) { b.up = place(b.via) || main; delete b.via; }
  // A device that two routers know belongs to the one it is really connected to.
  const all = new Map(); for (const r of v.routers) { const x = v.status[r.id]; if (x.state === 'ok') for (const e of x.devices) { if (boxes.some(b => b.n === name(nameOf(e.mac, e), '')) || v.routers.some(o => o.address && e.ip === o.address.replace(/^https?:\/\//, '').split(/[:/]/)[0])) continue; const was = all.get(e.mac); if (!was || (was.link === 'Home network' && e.link !== 'Home network')) all.set(e.mac, { ...e, router: r.id }); } }
  // A switch hangs behind the router that knows most of its devices.
  for (const b of boxes) if (b.k === 'netswitch' && b.id.startsWith('sw_')) { const n = {}; for (const [m, id] of at) if (id === b.id && all.has(m)) { const r = all.get(m).router; n[r] = (n[r] || 0) + 1; } b.up = String(Object.keys(n).sort((x, y) => n[y] - n[x])[0] || main); }
  const one = (e, on) => ({ id: short(e.mac), n: name(nameOf(e.mac, e), 'Device'), t: e.type || '', on, up: String(place(e.via) || at.get(e.mac) || (own.has(e.router) ? e.router : main)), w: at.has(e.mac) || /^(wired|powerline)/i.test(e.link || ''), d: on ? mbit(e.down) : null, u: on ? mbit(e.up) : null });
  // Of the devices that are away only those you gave a name, so the wall stays tidy.
  const away = v.offline.filter(e => e.given && !all.has(e.mac)).slice(0, 40);
  return { v: 1, on: v.quality.online ?? null, ms: v.quality.points.at(-1)?.ms ?? null, d: d?.state === 'ok' && d.counted !== false ? mbit(d.down) : null, u: d?.state === 'ok' && d.counted !== false ? mbit(d.up) : null, boxes: boxes.slice(0, 40), devices: [...[...all.values()].map(e => one(e, true)), ...away.map(e => one(e, false))].slice(0, 200) };
}
let panelRest = 0;                                 // the integration is not installed: ask again after 10 minutes
async function sendPanel() {
  if (Date.now() < panelRest) return;
  try { await ha('/wall_panel_designer/network', panelList(view(null))); } catch (e) { panelRest = Date.now() + 600000; if (!/ 40[45] /.test(e.message)) console.error('Wall panel:', e.message); }
}
let checking = false;
async function check() {
  if (checking) return; checking = true;
  try { await checkInternet(); await checkRest(); nightly().catch(e => console.error('Nightly test:', e.message)); } catch (e) { console.error('Check:', e.message); } finally { checking = false; }
}

// ---------- speed test, between this computer and Cloudflare ----------
const SPEED = process.env.SPEED_URL || 'https://speed.cloudflare.com', SECONDS = Number(process.env.SPEED_SECONDS || 8), MOST = Number(process.env.SPEED_MB || 400) * 1e6;
let test = { phase: 'idle' };
const busyTest = () => ['ping', 'down', 'up'].includes(test.phase);
async function measure(kind) {
  const start = Date.now(), stop = new AbortController(), marks = [[0, 0]]; let bytes = 0, bad = '';
  const timer = setTimeout(() => stop.abort(), SECONDS * 1000);
  const tick = setInterval(() => { const t = Date.now() - start; marks.push([t, bytes]); const p = marks.findLast(m => m[0] <= t - 1000) || marks[0]; test.now = (bytes - p[1]) * 8000 / Math.max(1, t - p[0]); test.done = Math.min(1, t / SECONDS / 1000); }, 200);
  const block = Buffer.alloc(kind === 'down' ? 0 : 65536, 'x');
  const worker = async () => {
    while (!stop.signal.aborted && bytes < MOST) {
      if (kind === 'down') {
        const r = await fetch(SPEED + '/__down?bytes=25000000', { signal: stop.signal }); if (!r.ok) throw new Error('answered ' + r.status);
        for await (const c of r.body) { bytes += c.length; if (bytes >= MOST) break; }
      } else {
        // Counted as each small block is taken by the connection.
        const body = new ReadableStream({ sent: 0, pull(c) { if (this.sent >= 8e6 || stop.signal.aborted) return c.close(); this.sent += block.length; bytes += block.length; c.enqueue(new Uint8Array(block)); } }, { highWaterMark: 0 });
        const r = await fetch(SPEED + '/__up', { method: 'POST', body, duplex: 'half', signal: stop.signal }); await r.arrayBuffer(); if (!r.ok) throw new Error('answered ' + r.status);
      }
    }
  };
  await Promise.all([1, 2, 3, 4].map(() => worker().catch(e => { if (e.name !== 'AbortError') bad = e.message; })));
  clearTimeout(timer); clearInterval(tick); stop.abort();
  if (!bytes || (bad && Date.now() - start < SECONDS * 300)) throw new Error(bad || 'no data');
  const t = Date.now() - start, p = marks.find(m => m[0] >= t * .25 && m[0] <= t * .6) || marks[0];     // leave out the slow start
  return { speed: (bytes - p[1]) * 8000 / Math.max(1, t - p[0]), bytes };
}
async function speedTest() {
  test = { phase: 'ping', now: 0, done: 0 };
  try {
    const times = [];
    for (let i = 0; i < 9; i++) { const t = performance.now(); const r = await fetch(SPEED + '/__down?bytes=0', { signal: AbortSignal.timeout(8000) }); await r.arrayBuffer(); if (!r.ok) throw new Error('answered ' + r.status); if (i) times.push(performance.now() - t); }
    const mid = [...times].sort((a, b) => a - b)[4], jitter = times.slice(1).reduce((a, x, i) => a + Math.abs(x - times[i]), 0) / (times.length - 1);
    test = { ...test, phase: 'down', ping: mid, jitter }; const down = await measure('down');
    test = { ...test, phase: 'up', down: down.speed, now: 0, done: 0 }; const up = await measure('up');
    const r = { t: Date.now(), ping: mid, jitter, down: down.speed, up: up.speed, bytes: down.bytes + up.bytes };
    settings.tests.unshift(r); settings.tests.length = Math.min(settings.tests.length, 50); saveSettings(); test = { phase: 'done', ...r }; pub.t = 0; askPublic();
  } catch (e) { console.error('Speed test:', e.message); test = { phase: 'failed', message: /answered (403|429)/.test(e.message) ? 'The test server asks to wait. Try again in a few minutes.' : 'The test server could not be reached.' }; }
}

// ---------- security ----------
// What this app can see is risky on each router. Nothing is changed: you decide.
function safety(r) {
  const a = active[r.id]?.data?.audit, at = 'http://' + r.address, list = [], checked = [], add = (level, title, text) => { const key = sha([r.id, title, text].join('|')).slice(0, 16); list.push({ key, level, title, text, fine: !!settings.fine[key] }); };
  if (!a) return { checked, list, waiting: r.kind === 'netlink' };
  if (a.remote) { checked.push('remote access'); if (a.remote.length) add('bad', 'Open to the internet: ' + a.remote.map(x => SERVICES[x]).join(', '), 'Anyone who can reach your address may try to log in. Some providers need this, so ask yours first. Then clear the WAN boxes on ' + at + '/rmtacc.asp. Keep the LAN boxes.'); }
  if (a.low != null) { checked.push('firewall'); if (a.low) add('warn', 'Firewall is on Low', 'High is safer, but can stop some games or video calls. Change it on ' + at + '/secu_firewall_level.asp'); }
  if (a.dosOff != null) { checked.push('attack protection'); if (a.dosOff) add('warn', 'Attack protection is off', 'Turn it on at ' + at + '/secu_firewall_dosprev.asp'); }
  if (a.upnp != null) { checked.push('UPnP'); if (a.upnp) add('warn', 'UPnP is on', 'Devices at home can open ports to the internet by themselves.' + (r.kind === 'other' ? ' This app also uses UPnP to show the total speed.' : '')); }
  if (a.dmz != null) { checked.push('DMZ'); if (a.dmz) add('bad', 'DMZ is on', 'One device is completely open to the internet. Turn DMZ off if you don’t need it.'); }
  if (a.openWifi) { checked.push('Wi-Fi password'); for (const n of a.openWifi) add('bad', 'Wi-Fi without a password: ' + clean(n), 'Anyone nearby can join. Set a password on the router’s own page.'); }
  if (a.forwards) { checked.push('port forwards'); for (const x of a.forwards) if (x.to === host(r)) add('bad', 'The router itself is open to the internet: port ' + clean(x.port) + (x.name ? ' (' + clean(x.name) + ')' : ''), 'This forward leads to the router’s own login page, so anyone can try to log in. Remove it, unless your provider needs it.'); else add('warn', 'Port ' + clean(x.port) + ' is forwarded to ' + clean(x.to) + (x.name ? ' (' + clean(x.name) + ')' : ''), 'This device can be reached from the internet. Remove the forward on the router if you don’t use it.'); }
  return { checked, list };
}
// Looks for risky services on your own devices. Only when you ask, and only at home addresses.
const RISKY = { 21: 'FTP', 23: 'Telnet', 2323: 'Telnet', 3389: 'Remote Desktop', 5900: 'Screen sharing' }, PORTS = process.env.PORTS ? process.env.PORTS.split(',').map(Number) : Object.keys(RISKY).map(Number);
const ports = { t: 0, busy: false, checked: 0, list: [] };
async function checkPorts(can) {
  const seen = new Map(); for (const r of settings.routers) if (can(r.id)) for (const d of active[r.id]?.data?.devices || []) if (isMac(d.mac) && homeAddress(d.ip)) seen.set(d.mac, d.ip);
  const todo = [...seen].flatMap(([mac, ip]) => PORTS.map(port => ({ mac, ip, port }))), out = new Map(); ports.busy = true;
  try { await Promise.all([...Array(40)].map(async () => { for (let x; (x = todo.shift());) if (await knock(x.ip + ':' + x.port) != null) out.set(x.mac, [...(out.get(x.mac) || []), { port: x.port, name: RISKY[x.port] || 'Service' }]); })); Object.assign(ports, { t: Date.now(), checked: seen.size, list: [...out].map(([mac, open]) => ({ mac, open: open.sort((a, b) => a.port - b.port) })) }); } finally { ports.busy = false; }
}
// Who came and who left, last 24 hours.
function timeline(now = Date.now()) {
  const out = []; for (const [mac, list] of Object.entries(usage.on || {})) if (known(mac)) for (const [a, b] of list) { if (now - a < 86400000) out.push({ t: a, mac, came: true }); if (now - b > 180000 && now - b < 86400000) out.push({ t: b, mac, came: false }); }
  return out.sort((a, b) => b.t - a.t).slice(0, 100).map(x => ({ ...x, name: nameOf(x.mac) }));
}

// ---------- servers and services: this computer, Proxmox, Tailscale, ad blocker ----------
// Everything here only reads, except the on and off switch of the ad blocker.
let lastView = 0;
const FAST = !!process.env.POLL, SYS = process.env.SYSNET || '/sys/class/net', TS = process.env.TS_URL || 'https://api.tailscale.com';
const host0 = { name: os.hostname(), ports: [], vlans: [], version: '', updates: null, t: 0, seen: new Map() };
const px = { t: 0, data: null, error: '', bad: 0, slow: null, last: new Map() }, ts = { t: 0, data: null, error: '' }, ad = { t: 0, data: null, error: '', sid: '' };
const fromHa = { proxmox: null, dns: null, tailscale: null }, secrets = {};
const setup0 = n => settings.services[n] || null, round1 = v => Math.round(v * 10) / 10, pctOf = (a, b) => b > 0 ? round1(a / b * 100) : null;
async function secretOf(n) {
  if (secrets[n]) return secrets[n]; const l = logins['@' + n]; if (!l) throw new Refused('No key is saved.');
  try { return secrets[n] = { user: l.user, password: l.secret ? Buffer.from(await dpapi('Unprotect', l.secret), 'base64').toString() : l.password }; } catch { throw new Refused('The saved key can’t be read. Please enter it again.'); }
}
// Network sockets of this computer.
const VPNISH = /tailscale|wireguard|wintun|^wg|^tun|^tap|^ppp|openvpn|surfshark|nordlynx|nordvpn|protonvpn|expressvpn|zerotier|\bvpn\b|tunnel/i;
async function readPorts() {
  const now = Date.now(), list = [];
  if (process.env.SYSNET || process.platform === 'linux') {
    const rd = (n, f) => fs.promises.readFile(path.join(SYS, n, f), 'utf8').then(x => x.trim(), () => ''), vl = await fs.promises.readFile(process.env.VLANS || '/proc/net/vlan/config', 'utf8').catch(() => ''), ids = new Map([...vl.matchAll(/^(\S+)\s*\|\s*(\d+)\s*\|\s*(\S+)/gm)].map(m => [m[1], [+m[2], m[3]]]));
    for (const n of (await fs.promises.readdir(SYS).catch(() => [])).sort()) {
      if (/^(lo|docker|hassio|veth|br-|dummy|sit|ip6)/.test(n)) continue; const real = fs.existsSync(path.join(SYS, n, 'device')), wifi = fs.existsSync(path.join(SYS, n, 'wireless')), kind = VPNISH.test(n) ? 'vpn' : ids.has(n) ? 'vlan' : wifi ? 'wifi' : real ? 'lan' : null; if (!kind) continue;
      const [state, sp, rx, tx] = await Promise.all([rd(n, 'operstate'), rd(n, 'speed'), rd(n, 'statistics/rx_bytes'), rd(n, 'statistics/tx_bytes')]), v = ids.get(n);
      list.push({ name: n, kind, on: state === 'up' || (kind === 'vpn' && state === 'unknown'), speed: +sp > 0 ? +sp : null, rx: +rx, tx: +tx, ...(v && { vlan: v[0], over: v[1] }) });
    }
  } else if (process.platform === 'win32') {
    if (now - host0.t < 20000) return;
    const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $s=@{}; Get-NetAdapterStatistics -ErrorAction SilentlyContinue | ForEach-Object { $s[$_.Name]=$_ }; ConvertTo-Json -Compress @(Get-NetAdapter -ErrorAction SilentlyContinue | ForEach-Object { @{ n=$_.Name; d=$_.InterfaceDescription; s=[string]$_.Status; b=[double]$_.ReceiveLinkSpeed; h=[bool]$_.HardwareInterface; m=[string]$_.PhysicalMediaType; v=[int]$_.VlanID; r=[double]$s[$_.Name].ReceivedBytes; t=[double]$s[$_.Name].SentBytes } })"]);
    let all = []; try { all = [JSON.parse(out)].flat(); } catch { return; }
    for (const a of all) { const kind = VPNISH.test(a.n + ' ' + a.d) ? 'vpn' : /802\.11|wi-?fi|wireless/i.test(a.m + a.n) && a.h ? 'wifi' : a.h && !/bluetooth/i.test(a.n + a.d) ? 'lan' : null; if (kind) list.push({ name: a.n, kind, on: a.s === 'Up', speed: a.s === 'Up' && a.b > 0 && kind !== 'vpn' ? Math.round(a.b / 1e6) : null, rx: a.r, tx: a.t, ...(a.v > 0 && { vlan: a.v }) }); }
  }
  for (const p of list) { const l = host0.seen.get(p.name), per = k => l && now > l.t && p[k] >= l[k] ? (p[k] - l[k]) * 8000 / (now - l.t) : null, wan = { down: per('rx'), up: per('tx') }; host0.seen.set(p.name, { t: now, rx: p.rx, tx: p.tx }); Object.assign(p, p.on ? wan : { down: 0, up: 0 }); delete p.rx; delete p.tx; }
  Object.assign(host0, { t: now, ports: list });
}
// What Home Assistant already knows about Proxmox, Pi-hole, AdGuard Home and Tailscale.
const FIND_SERVICES = `{% set ns = namespace(o=[]) %}{% for g in ['proxmoxve','pi_hole','adguard','tailscale'] %}{% for e in integration_entities(g) if e.split('.')[0] in ['sensor','binary_sensor','switch','update'] and states[e] is not none %}{% set d = device_id(e) %}{% set ns.o = ns.o + [[g, e, states(e), (state_attr(e,'unit_of_measurement') or '') | string, (d or '') | string, (device_attr(d,'name_by_user') or device_attr(d,'name') or '') | string if d else '', (device_attr(d,'model') or '') | string if d else '', (device_attr(d,'configuration_url') or '') | string if d else '']] %}{% endfor %}{% endfor %}{{ {'list': ns.o, 'updates': states.update | selectattr('state','eq','on') | list | count} | to_json }}`;
const numOf = s => s == null || s === '' || !Number.isFinite(+s) ? null : +s;
function sortHa(list) {
  const by = g => { const m = new Map(); for (const [, id, state, unit, d, name, model, url] of list.filter(x => x[0] === g)) { if (!m.has(d)) m.set(d, { name, model, url, e: [] }); m.get(d).e.push({ id, state, unit }); } return [...m.values()]; };
  const pick = (d, re) => d.e.find(x => re.test(x.id)), val = (d, re) => numOf(pick(d, re)?.state), since = d => { const t = Date.parse(pick(d, /^sensor\..*_uptime$/)?.state || ''); return Number.isFinite(t) ? Math.max(0, Math.round((Date.now() - t) / 1000)) : null; };
  const gone = d => d.e.every(x => x.state === 'unavailable'), p = by('proxmoxve'), up = d => { const s = pick(d, /^binary_sensor\..*_status$/)?.state ?? pick(d, /^sensor\..*_status$/)?.state; return ['on', 'online', 'running'].includes(s); }, part = d => ({ name: d.name, on: !gone(d) && up(d), cpu: val(d, /_cpu_usage$/), mem: val(d, /_memory_usage_percentage$/), uptime: since(d) });
  const store = d => val(d, /_storage_usage_percentage$/), nodes = p.filter(d => /node/i.test(d.model));
  fromHa.proxmox = p.length ? { nodes: nodes.map(d => ({ ...part(d), update: pick(d, /^update\./)?.state === 'on' })), vms: p.filter(d => /^(vm|container|lxc|qemu)/i.test(d.model)).map(d => ({ ...part(d), type: /vm|qemu/i.test(d.model) ? 'vm' : 'container', down: null, up: null })), stores: p.filter(d => store(d) != null || /storage/i.test(d.model)).map(d => ({ name: d.name.replace(/^Storage \((.*)\)$/, '$1'), used: store(d) })), away: nodes.length > 0 && nodes.every(gone) } : null;
  try { px.haHost = new URL(p.find(d => d.url)?.url).hostname; } catch { px.haHost = ''; }
  const pi = by('pi_hole').find(d => pick(d, /blocked/)), ag = by('adguard').find(d => pick(d, /quer/)), one = pi || ag, sw = pi ? by('pi_hole').flatMap(d => d.e).find(x => x.id.startsWith('switch.')) : ag && ag.e.find(x => /^switch\..*_protection$/.test(x.id));
  fromHa.dns = one ? { kind: pi ? 'pihole' : 'adguard', on: sw ? sw.state === 'on' : null, sw: sw?.id || '', timer: null, away: gone(one), total: val(one, pi ? /dns_queries(_today)?$/ : /_dns_queries$/), blocked: val(one, pi ? /ads_blocked(_today)?$/ : /_dns_queries_blocked$/), percent: val(one, pi ? /percentage/ : /_blocked_ratio$/), clients: val(one, /clients/), lists: val(one, /domains_(being_)?blocked/) } : null;
  const t = by('tailscale'); fromHa.tailscale = t.length ? t.map(d => { const seen = Date.parse(pick(d, /_last_seen$/)?.state || ''); return { name: d.name, os: d.model, ip: pick(d, /_ip_address$/)?.state || '', on: Number.isFinite(seen) && Date.now() - seen < 300000, last: Number.isFinite(seen) ? seen : null, exit: false, routes: 0, update: d.e.some(x => /update|client$/.test(x.id) && x.state === 'on'), expires: null }; }) : null;
}
async function readHa() {
  try { host0.version = String(JSON.parse(await ha('/config')).version || ''); } catch {}
  try { const r = JSON.parse(await ha('/template', { template: FIND_SERVICES })); if (Array.isArray(r.list)) sortHa(r.list); host0.updates = Number.isInteger(r.updates) ? r.updates : null; } catch (e) { console.error('Services:', e.message); }
}
// Proxmox makes its own certificate. It is remembered the first time, and the key is only sent to that same server.
function pveSocket(address, pin) {
  const [h, p] = address.split(':');
  return new Promise((done, fail) => { const c = tls.connect({ host: h, port: +(p || 8006), rejectUnauthorized: false }, () => { const f = c.getPeerCertificate().fingerprint256 || ''; if (pin && f !== pin) { c.destroy(); return fail(new Refused('The certificate of this Proxmox server changed, so the key was not sent. If you renewed it, connect again with the key.')); } c.setTimeout(0); done([c, f]); }); c.setTimeout(6000, () => { c.destroy(); fail(new Error('Proxmox did not answer')); }); c.on('error', fail); });
}
async function pveGet(address, pin, key, p) {
  const [c, print] = await pveSocket(address, pin);
  const [code, body] = await new Promise((done, fail) => { const q = https.request({ createConnection: () => c, host: address.split(':')[0], path: '/api2/json' + p, headers: { Authorization: `PVEAPIToken=${key.user}=${key.password}`, Connection: 'close' } }, async r => { let b = ''; try { for await (const x of r) if ((b += x).length > 4e6) throw new Error('too much'); done([r.statusCode, b]); } catch (e) { fail(e); } }); q.setTimeout(8000, () => q.destroy(new Error('Proxmox did not answer'))); q.on('error', fail); q.end(); });
  if (code === 401) throw new Refused('Proxmox did not accept this key. Check the token ID and the secret.'); if (code === 403) throw new Refused('This key may not read Proxmox. Give it the role PVEAuditor on the path /.'); if (code !== 200) throw new Error('Proxmox answered ' + code);
  return { data: JSON.parse(body).data, print };
}
async function pveRead(address, pin, key) {
  const { data, print } = await pveGet(address, pin, key, '/cluster/resources'), get = p => pveGet(address, print, key, p).then(x => x.data, () => null), now = Date.now(), seen = new Map();
  if (!data?.length) throw new Refused('The key works, but it shows nothing. Give it the role PVEAuditor on the path /.');
  const nodes = data.filter(x => x.type === 'node'), guests = data.filter(x => ['qemu', 'lxc'].includes(x.type) && !x.template);
  if (!px.slow || px.slow.for !== address || now - px.slow.t > (FAST ? 1000 : 300000)) {
    const nets = [], macs = {}, tags = {};
    for (const n of nodes.slice(0, 8)) for (const i of await get(`/nodes/${encodeURIComponent(n.node)}/network`) || []) nets.push({ node: n.node, name: String(i.iface), type: String(i.type), on: !!i.active, address: String(i.cidr || i.address || ''), ports: String(i.bridge_ports || i.slaves || i.ovs_ports || ''), aware: !!i.bridge_vlan_aware, vlan: +(i['vlan-id'] || i.ovs_tag || /\.(\d+)$/.exec(i.iface)?.[1] || 0) || null, over: String(i['vlan-raw-device'] || '') });
    for (const g of guests.slice(0, 60)) { const c = await get(`/nodes/${encodeURIComponent(g.node)}/${g.type}/${+g.vmid}/config`) || {}; for (const [k, v] of Object.entries(c)) if (/^net\d+$/.test(k)) { const m = /([0-9a-f]{2}:){5}[0-9a-f]{2}/i.exec(v), tag = /tag=(\d+)/.exec(v); if (m) macs[m[0].toUpperCase()] = g.id; if (tag) (tags[g.id] ??= []).push(+tag[1]); } }
    px.slow = { t: now, for: address, nets, macs, tags };
  }
  const flow = (x, k) => { const l = px.last.get(x.id); return l && now > l.t && x[k] >= l[k] ? (x[k] - l[k]) * 8000 / (now - l.t) : null; };
  const out = { nodes: nodes.map(n => ({ name: n.node, on: n.status === 'online', cpu: n.cpu == null ? null : round1(n.cpu * 100), mem: pctOf(n.mem, n.maxmem), uptime: n.uptime ?? null, update: false })),
    vms: guests.map(g => { seen.set(g.id, { t: now, netin: g.netin, netout: g.netout }); const on = g.status === 'running'; return { name: g.name || g.id, type: g.type === 'qemu' ? 'vm' : 'container', on, cpu: on && g.cpu != null ? round1(g.cpu * 100) : null, mem: on ? pctOf(g.mem, g.maxmem) : null, uptime: on ? g.uptime ?? null : null, down: on ? flow(g, 'netin') : 0, up: on ? flow(g, 'netout') : 0, vlans: px.slow.tags[g.id] || [] }; }),
    stores: data.filter(x => x.type === 'storage').map(x => ({ name: x.storage + (nodes.length > 1 ? ' (' + x.node + ')' : ''), used: pctOf(x.disk, x.maxdisk) })), nets: px.slow.nets, macs: px.slow.macs };
  px.last = seen; return { out, print };
}
async function tsRead(key) {
  let bearer = key.password;
  if (key.user) {
    if (!ts.token || ts.until < Date.now()) { const r = await fetch(TS + '/api/v2/oauth/token', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), body: new URLSearchParams({ client_id: key.user, client_secret: key.password }) }); if (!r.ok) throw r.status < 500 ? new Refused('Tailscale did not accept this client ID and secret.') : new Error('Tailscale answered ' + r.status); const t = await r.json(); ts.token = t.access_token; ts.until = Date.now() + Math.max(60, (t.expires_in || 3600) - 300) * 1000; }
    bearer = ts.token;
  }
  const r = await fetch(TS + '/api/v2/tailnet/-/devices?fields=all', { redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Authorization: 'Bearer ' + bearer } });
  if ([401, 403].includes(r.status)) { ts.token = ''; throw new Refused(r.status === 401 ? 'Tailscale did not accept this key. It may have expired.' : 'This key may not read devices. It needs the scope devices:core:read.'); } if (!r.ok) throw new Error('Tailscale answered ' + r.status);
  return ((await r.json()).devices || []).slice(0, 200).map(d => { const last = Date.parse(d.lastSeen || ''), routes = d.enabledRoutes || [], exit = routes.some(x => x === '0.0.0.0/0' || x === '::/0'), ends = d.keyExpiryDisabled ? NaN : Date.parse(d.expires || '');
    return { name: String(d.name || d.hostname || 'Device').split('.')[0].slice(0, 60), os: String(d.os || '').slice(0, 20), ip: (d.addresses || []).find(x => net.isIPv4(x)) || '', on: d.connectedToControl ?? (Number.isFinite(last) && Date.now() - last < 300000), last: Number.isFinite(last) ? last : null, exit, routes: routes.filter(x => !/^(0\.0\.0\.0|::)\/0$/.test(x)).length, update: !!d.updateAvailable, expires: Number.isFinite(ends) && ends > 0 ? ends : null }; }).sort((a, b) => b.on - a.on || a.name.localeCompare(b.name));
}
async function piCall(address, p, body, sid) { const r = await fetch('http://' + address + '/api/' + p, { method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { ...(body && { 'Content-Type': 'application/json' }), ...(sid && { 'X-FTL-SID': sid }) }, ...(body && { body: JSON.stringify(body) }) }); return { code: r.status, data: await r.json().catch(() => null) }; }
async function piReady(address, key) {
  if (ad.sid) return ad.sid; const hello = await piCall(address, 'auth'); if (!hello.data?.session) throw new Refused('No Pi-hole 6 answers here, so the password was not sent. For an older Pi-hole, add the Pi-hole integration in Home Assistant.');
  if (hello.data.session.valid) return ad.sid = 'none'; const r = await piCall(address, 'auth', { password: key.password }); if (!r.data?.session?.valid) throw new Refused(r.data?.session?.totp ? 'This Pi-hole asks for a second code. Make an app password in Pi-hole and use that.' : r.code === 429 ? 'Pi-hole asks to wait. Try again in a minute.' : 'Pi-hole did not accept this password.'); return ad.sid = r.data.session.sid || 'none';
}
async function adCall(x, key, p, body) {
  if (x.kind === 'adguard') { const r = await fetch('http://' + x.address + '/control/' + p, { method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Authorization: 'Basic ' + Buffer.from(key.user + ':' + key.password).toString('base64'), ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) }); if ([401, 403].includes(r.status)) throw new Refused('AdGuard Home did not accept this login.'); if (!r.ok) throw new Error('AdGuard Home answered ' + r.status); return body ? {} : r.json(); }
  for (let n = 0; ; n++) { const sid = await piReady(x.address, key), r = await piCall(x.address, p, body, sid === 'none' ? '' : sid); if (r.code === 401 && !n) { ad.sid = ''; continue; } if (r.code !== 200) throw new Error('Pi-hole answered ' + r.code); return r.data; }
}
async function adRead(x, key) {
  if (x.kind === 'adguard') { const s = await adCall(x, key, 'status'), n = await adCall(x, key, 'stats'); if (typeof s.protection_enabled !== 'boolean') throw new Refused('No AdGuard Home answers at this address.'); return { kind: 'adguard', on: s.protection_enabled, timer: s.protection_disabled_duration > 0 ? Math.round(s.protection_disabled_duration / 1000) : null, total: n.num_dns_queries ?? null, blocked: n.num_blocked_filtering ?? null, percent: pctOf(n.num_blocked_filtering, n.num_dns_queries), clients: null, lists: null }; }
  const n = await adCall(x, key, 'stats/summary'), b = await adCall(x, key, 'dns/blocking'); return { kind: 'pihole', on: b.blocking === 'enabled', timer: b.timer > 0 ? Math.round(b.timer) : null, total: n.queries?.total ?? null, blocked: n.queries?.blocked ?? null, percent: n.queries?.percent_blocked == null ? null : round1(n.queries.percent_blocked), clients: n.clients?.active ?? null, lists: n.gravity?.domains_being_blocked ?? null };
}
async function setAd(on, mins) {
  if (!on && !(mins >= 0 && mins <= 1440)) throw new Refused('Choose a time up to 24 hours.'); const x = setup0('dns');
  if (x) { const key = await secretOf('dns'); await adCall(x, key, x.kind === 'adguard' ? 'protection' : 'dns/blocking', x.kind === 'adguard' ? { enabled: on, ...(!on && mins && { duration: mins * 60000 }) } : { blocking: on, timer: !on && mins ? mins * 60 : null }); ad.t = 0; await readAd(); return ad.data?.on === on; }
  const h = fromHa.dns; if (!HA || !h?.sw) throw new Refused('Connect your ad blocker first.'); if (!on && mins) throw new Refused('With the Home Assistant integration, blocking can only be turned off until you turn it on. Connect the ad blocker here to use a time.');
  await turn(h.sw, on); await nap(FAST ? 50 : 1500); await readHa(); return fromHa.dns?.on === on;
}
// Reads one service. After a refusal it stops until a new key is entered, so nothing gets locked.
async function readOne(st, name, read) {
  const x = setup0(name); if (!x || st.stop) return; st.t = Date.now();
  try { const d = await read(x, await secretOf(name)); if (setup0(name) !== x) return; st.data = d; st.error = ''; st.good = Date.now(); }
  catch (e) { if (setup0(name) !== x) return; if (e instanceof Refused) st.stop = true; else if (!st.error) console.error(name + ':', e.message); st.error = e instanceof Refused ? e.message : 'Not reachable. Trying again…'; st.failed ||= Date.now(); }
  if (!st.error) st.failed = 0;
}
const readPve = () => readOne(px, 'proxmox', async (x, key) => (await pveRead(x.address, x.print, key)).out), readTs = () => readOne(ts, 'tailscale', (x, key) => tsRead(key)), readAd = () => readOne(ad, 'dns', adRead);
let serving = false, haAt = 0;
async function services() {
  if (serving) return; serving = true; const now = Date.now(), watched = now - lastView < 20000, due = (t, a, b) => now - t >= (FAST ? 300 : watched ? a : b);
  try {
    const jobs = []; if (due(host0.t, 2500, 60000)) jobs.push(readPorts()); if (HA && due(haAt, 15000, 60000)) { haAt = now; jobs.push(readHa()); }
    if (due(px.t, 6000, 60000)) jobs.push(readPve()); if (due(ts.t, 60000, 300000)) jobs.push(readTs()); if (due(ad.t, 10000, 60000)) jobs.push(readAd());
    await Promise.all(jobs.map(j => j.catch(e => console.error('Services:', e.message)))); watchServices(); watchSwitches(); readHomes(); if (host0.t) watchCables('', HA ? 'the Home Assistant computer' : 'this computer', host0.ports);
  } finally { serving = false; }
}
const proxmoxNow = () => setup0('proxmox') ? px.data : fromHa.proxmox, dnsNow = () => setup0('dns') ? ad.data : fromHa.dns, tailNow = () => setup0('tailscale') ? ts.data : fromHa.tailscale, away = {};
function watchServices(now = Date.now()) {
  const wait = FAST ? 700 : 120000, off = (key, bad, title, text, back) => { if (bad) away[key] ||= now; else delete away[key]; once(key, !!bad && now - away[key] >= wait, () => alertUser('server', title, text), () => alertUser('server', back, clock())); };
  const p = proxmoxNow(), d = dnsNow();
  if (p || px.failed) { off('pve', setup0('proxmox') ? !!px.failed && !px.stop : p?.away, 'Proxmox is not answering', 'The server may be off or not connected.', 'Proxmox is answering again'); if (p && !px.error && !p.away) { for (const n of p.nodes) off('node-' + n.name, !n.on, 'Proxmox server ' + clean(n.name) + ' is offline', 'Check its power and network cable.', 'Proxmox server ' + clean(n.name) + ' is back'); for (const s of p.stores) if (s.used != null) { const key = 'store-' + s.name; once(key, s.used >= 90 || (!!told[key] && s.used >= 85), () => alertUser('server', 'Storage ' + clean(s.name) + ' is nearly full', s.used + '% is used. Virtual machines can stop when it is full.')); } } }
  if (d || ad.failed) off('dns', setup0('dns') ? !!ad.failed && !ad.stop : d?.away, 'The ad blocker is not answering', 'Devices that use it for DNS may have no internet.', 'The ad blocker is answering again');
  for (const [st, what] of [[px, 'Proxmox'], [ts, 'Tailscale'], [ad, 'Ad blocker']]) once('key-' + what, !!st.stop, () => alertUser('server', what + ': the key no longer works', st.error));
  // Only devices others depend on: exit nodes and those that share a network.
  if (!ts.error) for (const x of tailNow() || []) if (x.exit || x.routes) off('ts-' + x.name, !x.on, 'Tailscale: ' + clean(x.name) + ' is offline', 'Your other devices can’t go through it now.', 'Tailscale: ' + clean(x.name) + ' is back');
}
async function changeService(b) {
  const n = b.service; if (!['proxmox', 'tailscale', 'dns'].includes(n)) throw new Refused('Bad request.'); const st = { proxmox: px, tailscale: ts, dns: ad }[n], reset = () => { Object.assign(st, { t: 0, data: null, error: '', stop: false, failed: 0, slow: null, sid: '', token: '', last: new Map() }); delete secrets[n]; };
  if (b.action === 'remove') { delete settings.services[n]; delete logins['@' + n]; store('logins.json', logins); reset(); saveSettings(); return {}; }
  const address = plainAddress(b.address), user = String(b.user || '').trim().slice(0, 120), password = String(b.password || '').trim().slice(0, 300), key = { user, password }; if (!canSave) throw new Refused('Keys can’t be saved safely on this computer.');
  if (n !== 'tailscale' && !homeAddress(address)) throw new Refused('Enter a home network address, such as 192.168.1.10.');
  if (n === 'proxmox' && !/^[^\s@!=]+@[^\s@!=]+![^\s@!=]+$/.test(user)) throw new Refused('The token ID looks like name@pve!mynetwork.'); if (/[^\x21-\x7e]/.test(n === 'dns' ? '' : user + password)) throw new Refused('The key has a character that does not belong there.');
  if (!password && !(n === 'dns' && b.kind !== 'adguard')) throw new Refused('Enter the key.'); if (n === 'tailscale' && !user && !/^tskey-/.test(password)) throw new Refused('A Tailscale key starts with tskey-.');
  const x = { ...(n !== 'tailscale' && { address }), ...(n === 'dns' && { kind: b.kind === 'adguard' ? 'adguard' : 'pihole' }) }; let data;
  const before = { sid: ad.sid, token: ts.token, slow: px.slow }; ad.sid = ''; ts.token = '';
  try { if (n === 'proxmox') { const r = await pveRead(address, '', key); x.print = r.print; data = r.out; } else data = n === 'tailscale' ? await tsRead(key) : await adRead(x, key); }
  catch (e) { Object.assign(ad, { sid: before.sid }); ts.token = before.token; px.slow = before.slow; if (e instanceof Refused) throw e; console.error(n + ':', e.message); throw new Refused(n === 'tailscale' ? 'Tailscale could not be reached. Is the internet working?' : 'Nothing answered at this address. Check it and try again.'); }
  const sid = ad.sid, token = ts.token; await saveLogin('@' + n, user, password); reset(); if (n === 'dns') ad.sid = sid; if (n === 'tailscale') ts.token = token; settings.services[n] = x; Object.assign(st, { data, t: Date.now(), good: Date.now() }); saveSettings(); return {};
}
// VPN connections that this computer or a router reports.
function vpns() {
  const out = host0.ports.filter(p => p.kind === 'vpn').map(p => ({ where: '', name: p.name, on: p.on, down: p.down, up: p.up }));
  for (const r of settings.routers) { const a = active[r.id]; if (!a?.data || a.error) continue; for (const g of a.data.details || []) { const get = re => g.items.find(i => re.test(i[0]))?.[1] || ''; if (r.kind === 'openwrt' ? /^(wireguard|openvpn|pptp|l2tp|sstp|vpnc|openconnect)$/i.test(get(/^Type$/)) : /\bvpn\b|wireguard|openvpn/i.test(g.title)) { const st = get(/status|state|^vpn/i); out.push({ where: r.id, name: g.title.replace(/^Network: /, ''), on: /^(up|connected|on|enabled|running)/i.test(st), text: st, down: null, up: null }); } } }
  return out;
}
function vlanList() {
  const out = host0.ports.filter(p => p.vlan).map(p => ({ where: '', id: p.vlan, name: p.name, ports: p.over || '' })), ask = [];
  for (const r of settings.routers) { const v = active[r.id]?.data?.vlans; if (v) out.push(...v.map(x => ({ where: r.id, ...x }))); ask.push([r.id, !!v]); }
  const p = proxmoxNow(); for (const x of p?.nets || []) if (x.vlan) out.push({ where: 'proxmox', id: x.vlan, name: x.name, ports: x.over }); for (const g of p?.vms || []) for (const t of g.vlans || []) out.push({ where: 'proxmox', id: t, name: g.name, ports: '' });
  return { list: out, ask, bridges: (p?.nets || []).filter(x => x.type === 'bridge').map(x => ({ name: x.name, aware: x.aware })), proxmox: !!p?.nets };
}
// Virtual machines hang behind the Proxmox server in the data flow. Address -> address of the server.
function behind() {
  const p = proxmoxNow(), ip = setup0('proxmox')?.address.split(':')[0] || px.haHost, out = new Map();
  for (const x of settings.switches) { const d = sw[x.id]?.data, keep = keepPorts(d), at = d?.mac && known(d.mac) ? d.mac : Object.entries(usage.known).filter(([, y]) => y.ip === host(x)).sort((a, b) => b[1].last - a[1].last)[0]?.[0]; if (keep && at) for (const m of d.macs) if (m.port && !keep.includes(m.port) && m.mac !== at) out.set(m.mac, at); }
  if (!p || !ip) return out; const box = Object.entries(usage.known).filter(([, x]) => x.ip === ip).sort((a, b) => b[1].last - a[1].last)[0]?.[0]; if (!box) return out;
  for (const m of Object.keys(p.macs || {})) out.set(m, box); if (HA && !p.macs && /qemu|kvm|proxmox/i.test(dmi)) for (const m of ownMacs()) out.set(m, box); out.delete(box); return out;
}
const dmi = (() => { try { return fs.readFileSync(process.env.DMI || '/sys/class/dmi/id/sys_vendor', 'utf8'); } catch { return ''; } })();
const serversNow = any => !any ? null : { host: { name: host0.name, version: host0.version, updates: host0.updates, uptime: Math.round(os.uptime()), memory: Math.round((1 - os.freemem() / os.totalmem()) * 100), ports: host0.ports },
  proxmox: { set: !!setup0('proxmox'), address: setup0('proxmox')?.address || '', error: px.error, ...proxmoxNow(), macs: undefined, has: !!proxmoxNow() }, tailscale: { set: !!setup0('tailscale'), error: ts.error, devices: tailNow() || null },
  dns: { set: !!setup0('dns'), address: setup0('dns')?.address || '', error: ad.error, ...dnsNow(), sw: undefined, has: !!dnsNow(), canTime: !!setup0('dns') }, vpn: vpns(), vlans: vlanList() };

// ---------- network scanner: only your own home network, only when you ask ----------
let makers = null;
function makerOf(mac) {
  if (parseInt(mac.slice(1, 2), 16) & 2) return 'Private address';
  if (!makers) { makers = new Map(); try { for (const l of fs.readFileSync(path.join(__dirname, 'makers.txt'), 'utf8').split('\n')) { const i = l.indexOf('|'); if (i > 0) for (const p of l.slice(i + 1).trim().match(/.{6}/g) || []) makers.set(p, l.slice(0, i)); } } catch {} }
  return makers.get(mac.replace(/:/g, '').slice(0, 6)) || '';
}
const SCANPORTS = { 21: 'FTP', 22: 'SSH', 23: 'Telnet', 53: 'DNS', 80: 'Web page', 443: 'Secure web page', 445: 'File sharing', 554: 'Camera video', 631: 'Printing', 1883: 'MQTT', 2323: 'Telnet', 3389: 'Remote Desktop', 5900: 'Screen sharing', 6053: 'ESPHome', 8006: 'Proxmox', 8080: 'Web page', 8123: 'Home Assistant', 8443: 'Secure web page', 9100: 'Printer', 32400: 'Plex' };
const scanPorts = process.env.PORTS ? process.env.PORTS.split(',').map(Number) : Object.keys(SCANPORTS).map(Number), look = { busy: false, step: '', done: 0 };
const tap = (ip, port, ms) => new Promise(done => { const c = net.connect({ host: ip, port }), end = v => { c.destroy(); done(v); }; c.setTimeout(ms, () => end(false)); c.on('error', () => end(false)); c.on('connect', () => end(true)); });
// Two devices on one address: the address keeps changing its owner between two cards.
const owners = new Map();
function noteOwner(ip, mac, now = Date.now()) { const h = owners.get(ip) || []; if (h.at(-1)?.mac === mac) h.at(-1).t = now; else h.push({ mac, t: now }); while (h.length > 6 || (h.length && now - h[0].t > 900000)) h.shift(); owners.set(ip, h); }
function conflicts() {
  const out = new Map(); for (const [ip, h] of owners) if (h.length >= 3 && new Set(h.map(x => x.mac)).size < h.length) out.set(ip, [...new Set(h.map(x => x.mac))]);
  for (const r of settings.routers) { const at = new Map(); for (const d of active[r.id]?.data?.devices || []) if (isMac(d.mac) && homeAddress(d.ip)) at.set(d.ip, [...(at.get(d.ip) || []), d.mac]); for (const [ip, m] of at) if (new Set(m).size > 1) out.set(ip, [...new Set([...(out.get(ip) || []), ...m])]); }
  return [...out].map(([ip, macs]) => ({ ip, macs }));
}
const twice = {};
function watchConflicts() { const now = conflicts(); for (const k in twice) if (!now.some(x => x.ip === k)) delete twice[k]; for (const x of now) { twice[x.ip] = (twice[x.ip] || 0) + 1; once('ip-' + x.ip, twice[x.ip] >= 3, () => alertUser('security', 'Two devices use the address ' + x.ip, x.macs.map(m => nameOf(m, known(m)) + ' (' + m + ')').join('\n') + '\nBoth can lose the connection now and then. Restart them, or give one a fixed address on the router.')); } }
const ownNets = () => process.env.ARP ? ['127.0.0'] : [...new Set(Object.entries(os.networkInterfaces()).filter(([n]) => !/docker|hassio|veth|^br-|vEthernet|virtualbox|vmware|wsl/i.test(n) && !VPNISH.test(n)).flatMap(([, l]) => l).filter(i => i.family === 'IPv4' && !i.internal && homeAddress(i.address)).map(i => i.address.split('.').slice(0, 3).join('.')))].slice(0, 4);
async function scanAll(can) {
  Object.assign(look, { busy: true, step: 'Looking for devices', done: 0 });
  try {
    const bases = ownNets(), at = new Map(), put = (ip, mac, name) => { if (homeAddress(ip) && isMac(mac)) at.set(mac, { ip, mac, name: name || at.get(mac)?.name || '' }); };
    for (const r of settings.routers) if (can(r.id)) for (const d of active[r.id]?.data?.devices || []) put(d.ip, d.mac, d.name);
    if (!process.env.ARP) for (const b of bases) { await sweep(b + '.1'); look.done += .15 / bases.length; } await nap(FAST ? 50 : 1500);
    for (const [ip, mac] of await neighbours()) if (bases.includes(ip.split('.').slice(0, 3).join('.'))) { put(ip, mac); noteOwner(ip, mac); }
    for (const [n, l] of Object.entries(os.networkInterfaces())) for (const i of l) if (i.family === 'IPv4' && !i.internal && bases.includes(i.address.split('.').slice(0, 3).join('.')) && !/docker|hassio|veth/.test(n)) put(i.address, i.mac.toUpperCase(), HA ? 'Home Assistant' : os.hostname());
    Object.assign(look, { step: 'Reading names', done: .25 }); const list = [...at.values()].slice(0, 400), byIp = new Map(settings.routers.map(r => [host(r), r.name])), px0 = setup0('proxmox')?.address.split(':')[0] || px.haHost;
    const ask = new dns.promises.Resolver({ timeout: 1200, tries: 1 }); try { ask.setServers(bases.map(b => settings.routers.map(host).find(h => h.startsWith(b + '.'))).filter(Boolean)); } catch {}
    for (let i = 0; i < list.length; i += 24) await Promise.all(list.slice(i, i + 24).map(async x => { x.name = settings.devices[x.mac]?.name || byIp.get(x.ip) || (x.ip === px0 ? 'Proxmox' : '') || (x.name !== 'Unknown' && x.name) || known(x.mac)?.name || ''; if (!x.name && !FAST) { const n = (await ask.reverse(x.ip).catch(() => []))[0]?.split('.')[0]; if (n && !/^\d+$/.test(n)) x.name = n; } x.name = clean(x.name); x.maker = makerOf(x.mac); x.open = []; }));
    Object.assign(look, { step: 'Checking services', done: .35 }); const todo = scanPorts.flatMap(port => list.map(x => [x, port])), all = todo.length || 1; let n = 0;
    await Promise.all([...Array(120)].map(async () => { for (let j; (j = todo.shift());) { if (await tap(j[0].ip, j[1], 1200)) j[0].open.push(j[1]); look.done = .35 + .65 * ++n / all; } }));
    for (const x of list) x.open.sort((a, b) => a - b); list.sort((a, b) => num4(a.ip) - num4(b.ip));
    const old = settings.scan, changes = [], was = new Map((old?.list || []).map(x => [x.mac, x])), now = new Set(list.map(x => x.mac)), sameNet = old && old.nets.join() === bases.join();
    if (sameNet) { for (const x of list) { const o = was.get(x.mac); if (!o) { changes.push({ kind: 'new', mac: x.mac, ip: x.ip, name: x.name, ports: x.open }); continue; } const more = x.open.filter(p => !o.open.includes(p)), less = o.open.filter(p => !x.open.includes(p)); if (more.length) changes.push({ kind: 'opened', mac: x.mac, ip: x.ip, name: x.name, ports: more }); if (less.length) changes.push({ kind: 'closed', mac: x.mac, ip: x.ip, name: x.name, ports: less }); if (o.ip !== x.ip) changes.push({ kind: 'moved', mac: x.mac, ip: x.ip, name: x.name, from: o.ip }); } for (const o of old.list) if (!now.has(o.mac)) changes.push({ kind: 'gone', mac: o.mac, ip: o.ip, name: o.name }); }
    settings.scan = { t: Date.now(), nets: bases, list, changes, before: sameNet ? old.t : 0 }; saveSettings();
  } finally { look.busy = false; }
}
const scanView = () => ({ busy: look.busy, step: look.step, done: look.done, nets: look.busy ? [] : ownNets().map(b => b + '.x'), t: settings.scan?.t || 0, before: settings.scan?.before || 0, list: settings.scan?.list || [], changes: settings.scan?.changes || [], conflicts: conflicts(), names: SCANPORTS });

// ---------- tools: ping, route, DNS check, wake a computer ----------
let tool = { busy: false };
const goodHost = h => h.length <= 253 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(h) && (!/^[\d.]+$/.test(h) || net.isIPv4(h));
const lineBy = (cmd, args, each, ms) => new Promise(done => { const p = spawn(cmd, args, { windowsHide: true, timeout: ms }); let rest = ''; p.stdout.on('data', c => { const l = (rest + c).split(/\r?\n/); rest = l.pop(); l.forEach(each); }); p.on('error', () => done(false)); p.on('close', () => { if (rest) each(rest); done(true); }); });
async function runTool(b) {
  const kind = b.tool; if (tool.busy) throw new Refused('Another check is still running.');
  if (kind === 'wake') {
    const mac = String(b.mac || '').toUpperCase().replace(/-/g, ':'); if (!isMac(mac)) throw new Refused('Choose a device, or enter its MAC address.'); const pkt = Buffer.concat([Buffer.alloc(6, 255), ...Array(16).fill(Buffer.from(mac.replace(/:/g, ''), 'hex'))]), to = process.env.WAKE_TO ? [process.env.WAKE_TO.split(':')] : ['255.255.255.255', ...ownNets().map(x => x + '.255')].map(x => [x, 9]);
    await new Promise((done, fail) => { const s = dgram.createSocket('udp4'); s.on('error', fail); s.bind(0, () => { s.setBroadcast(true); let left = to.length * 2; for (let i = 0; i < 2; i++) for (const [h, p] of to) s.send(pkt, +p, h, () => { if (!--left) { s.close(); done(); } }); }); }).catch(() => { throw new Refused('The wake signal could not be sent.'); });
    logIt('Wake signal sent to ' + nameOf(mac, known(mac))); return { message: 'Wake signal sent. The computer needs a cable and Wake on LAN turned on. It can take a minute.' };
  }
  const target = String(b.target || '').trim().replace(/^https?:\/\//i, '').replace(/[/:?#].*$/, ''); if (!['ping', 'route', 'dns'].includes(kind)) throw new Refused('Bad request.'); if (!goodHost(target)) throw new Refused('Enter a website or an address, such as example.com or 192.168.1.1.');
  const t = tool = { busy: true, kind, target, rows: [], note: '', t: Date.now() }, win = process.platform === 'win32', time = l => { const m = /(<|=)?\s*([\d.,]+)\s*ms/i.exec(l); return m ? +m[2].replace(',', '.') : null; };
  (async () => {
    if (kind === 'ping') { const sent = 5, ran = await lineBy('ping', win ? ['-4', '-n', String(sent), '-w', '1500', target] : ['-c', String(sent), '-W', '2', target], l => { if (/ttl=/i.test(l)) t.rows.push({ ms: time(l) }); }, 20000); t.sent = sent; t.note = !ran ? 'Ping is not available here.' : t.rows.length ? '' : 'No answer. The address may be wrong, off, or set not to answer.'; }
    if (kind === 'route') { const ran = await lineBy(win ? 'tracert' : 'traceroute', win ? ['-4', '-d', '-h', '20', '-w', '800', target] : ['-n', '-m', '20', '-w', '1', '-q', '1', target], l => { const m = /^\s*(\d+)\s+(.*)$/.exec(l); if (!m || /^traceroute/i.test(l)) return; const ip = m[2].match(/\d+\.\d+\.\d+\.\d+/g)?.at(-1) || ''; t.rows.push({ n: +m[1], ip, ms: ip ? time(m[2]) : null, name: ip ? clean(settings.routers.find(r => host(r) === ip)?.name) : '' }); }, 75000); while (t.rows.length > 1 && !t.rows.at(-1).ip && !t.rows.at(-2).ip) t.rows.pop(); t.note = !ran ? 'This check is not available here.' : t.rows.length ? '' : 'The name was not found, or nothing answered.'; }
    if (kind === 'dns') { const list = process.env.DNS_SERVERS ? process.env.DNS_SERVERS.split(',').map(x => [x, x]) : [...settings.routers.slice(0, 3).map(r => [r.name, host(r)]), ...(setup0('dns') ? [['Ad blocker', setup0('dns').address.split(':')[0]]] : []), ['Cloudflare', '1.1.1.1'], ['Google', '8.8.8.8']]; t.rows = await Promise.all(list.map(async ([name, ip]) => { const r = new dns.promises.Resolver({ timeout: 2500, tries: 1 }); r.setServers([ip]); const from = performance.now(); try { const a = await r.resolve4(target); return { name, ip, ms: round1(performance.now() - from), answer: a.slice(0, 4), blocked: a.every(x => x === '0.0.0.0') }; } catch (e) { return { name, ip, ms: null, answer: [], why: e.code === 'ENOTFOUND' || e.code === 'ENODATA' ? 'Name not found' : 'No answer' }; } })); }
  })().catch(e => { console.error('Tool:', e.message); t.note = 'This check did not work.'; }).finally(() => { t.busy = false; t.took = Date.now() - t.t; });
  return {};
}

// ---------- full access: settings of an OpenWrt router ----------
// Off until you turn it on for a router. Every change goes through the router's own safety: it puts
// the old settings back by itself after 60 seconds, unless we can still reach it and confirm.
const arr0 = v => Array.isArray(v) ? v.map(String) : v == null || v === '' ? [] : String(v).split(/\s+/);
const uci = async (s, config) => Object.entries((await ubus(s, 'uci', 'get', { config })).values || {}).map(([id, x]) => ({ ...x, id }));
const upRoute = async s => ((await ubus(s, 'network.interface', 'dump')).interface || []).find(i => i.up && i.route?.some(r => r.target === '0.0.0.0' && r.mask === 0));
function setupOf(k) { const r = router(k), a = active[k]; if (!r?.full || !FULL.includes(r.kind)) throw new Refused('Full access is off for this router.'); if (!a?.data || a.error) throw new Refused('Log in to this router first.'); return a.s; }
const wasOf = { iface: x => String(x.ssid || ''), redirect: x => [x.name, x.src_dport, x.dest_ip].join('|'), host: x => [arr0(x.mac).join(), x.ip].join('|'), rule: x => String(x.name || '') };
async function readSetup(k) {
  if (FORMS[router(k)?.kind]) return readForms(k);
  const s = setupOf(k), soft = p => p.catch(() => []); const [w, fw, dh, main, dump] = await Promise.all([soft(uci(s, 'wireless')), soft(uci(s, 'firewall')), soft(uci(s, 'dhcp')), upRoute(s).catch(() => null), ubus(s, 'network.interface', 'dump').catch(() => ({}))]);
  if (!w.length && !fw.length) throw new Refused('This router did not show its settings. Try again.');
  const lan = (dump.interface || []).find(i => i.interface === 'lan')?.['ipv4-address']?.[0], live = await ubus(s, 'luci-rpc', 'getWirelessDevices').catch(() => ({})), bandOf = r => ({ '2g': '2.4 GHz', '5g': '5 GHz', '6g': '6 GHz' })[r?.band] || r?.id || '', ifs = w.filter(x => x['.type'] === 'wifi-iface'), sta = x => !!x.mode && x.mode !== 'ap';
  const radios = await Promise.all(w.filter(x => x['.type'] === 'wifi-device').map(async r => { const name = live[r.id]?.interfaces?.find(i => i.ifname)?.ifname, f = name ? await ubus(s, 'iwinfo', 'freqlist', { device: name }).catch(() => ({})) : {}; return { id: r.id, band: bandOf(r), channel: String(r.channel || 'auto'), on: !!live[r.id]?.up, locked: ifs.some(x => x.device === r.id && sta(x)), channels: [...new Set((f.results || []).filter(x => !x.restricted).map(x => String(x.channel)))] }; }));
  const dns0 = dh.find(x => x['.type'] === 'dnsmasq');
  return { lan: lan ? lan.address + '/' + lan.mask : '', routes: !!main && main.interface !== 'lan', wanZone: fw.some(x => x['.type'] === 'zone' && x.name === 'wan'), radios,
    wifi: ifs.filter(x => !sta(x)).map(x => ({ id: x.id, was: wasOf.iface(x), name: String(x.ssid || ''), band: bandOf(w.find(r => r.id === x.device)), open: !x.encryption || x.encryption === 'none', company: /^wpa/.test(x.encryption || ''), on: x.disabled !== '1', guest: x.id === 'mynet_guest' })), guest: ifs.some(x => x.id === 'mynet_guest'),
    forwards: fw.filter(x => x['.type'] === 'redirect' && x.target !== 'SNAT').map(x => ({ id: x.id, was: wasOf.redirect(x), name: String(x.name || ''), proto: arr0(x.proto).join(' + ') || 'tcp + udp', port: String(x.src_dport || 'all'), to: String(x.dest_ip || 'this router'), toPort: String(x.dest_port || x.src_dport || ''), on: x.enabled !== '0' })),
    fixed: dh.filter(x => x['.type'] === 'host' && x.ip).map(x => ({ id: x.id, was: wasOf.host(x), name: String(x.name || ''), mac: arr0(x.mac).join(' ').toUpperCase(), ip: String(x.ip) })), dns: arr0(dns0?.server).filter(x => !x.startsWith('/')), dnsOk: !!dns0,
    rules: fw.filter(x => x['.type'] === 'rule' && x.name && !/^mynet_/.test(x.id)).map(x => ({ id: x.id, was: wasOf.rule(x), name: String(x.name), on: x.enabled !== '0', what: [String(x.target || ''), 'from ' + (x.src === '*' ? 'everywhere' : x.src || 'this router'), x.dest ? 'to ' + (x.dest === '*' ? 'everywhere' : x.dest) : '', arr0(x.proto).join('/'), x.dest_port ? 'port ' + arr0(x.dest_port).join(', ') : ''].filter(Boolean).join(' ') })),
    kind: 'openwrt', changes: changesOf(k) };
}
// ops: { op: 'set' | 'add' | 'drop', config, section, type, values, options }
async function wrtApply(s, ops, radiosUp = []) {
  if (radioBusy) throw new Refused('Another change is still running.'); radioBusy = true;
  try {
    const had = !!await upRoute(s).catch(() => null), configs = [...new Set(ops.map(o => o.config))];
    try { for (const o of ops) o.op === 'add' ? await ubus(s, 'uci', 'add', { config: o.config, type: o.type, name: o.section, values: o.values }) : o.op === 'set' ? await ubus(s, 'uci', 'set', { config: o.config, section: o.section, values: o.values }) : await ubus(s, 'uci', 'delete', { config: o.config, section: o.section, ...(o.options && { options: o.options }) }); }
    catch (e) { for (const config of configs) await ubus(s, 'uci', 'revert', { config }).catch(() => {}); if (e instanceof LoggedOut) throw new Refused('This router did not allow it.'); throw e; }
    await ubus(s, 'uci', 'apply', { rollback: true, timeout: 60 }); let good = false;
    for (let i = 0; i < 9 && !good; i++) { await later2(i ? 4000 : 6000); good = await (async () => { if (had && !await upRoute(s)) return false; if (!radiosUp.length) return true; const w = await ubus(s, 'luci-rpc', 'getWirelessDevices'); return radiosUp.every(r => w[r]?.up); })().catch(() => false); }
    if (good) try { await ubus(s, 'uci', 'confirm'); } catch { good = false; }
    if (!good) { await ubus(s, 'uci', 'rollback').catch(() => {}); s.slow = null; throw new Refused('The change did not work well, so the router put its old settings back.'); }
    s.slow = null;
  } finally { radioBusy = false; }
}
const wifiName = v => { const n = String(v ?? '').trim(); if (!n || Buffer.byteLength(n) > 32 || /[\u0000-\u001f\u007f]/.test(n)) throw new Refused('A Wi-Fi name has 1 to 32 characters.'); return n; }, wifiKey = v => { const p = String(v ?? ''); if (!/^[\x20-\x7e]{8,63}$/.test(p)) throw new Refused('A Wi-Fi password has 8 to 63 letters, numbers or signs.'); return p; };
const portOf = v => { const m = /^(\d{1,5})(?:-(\d{1,5}))?$/.exec(String(v ?? '').trim()); if (!m || +m[1] < 1 || +m[1] > 65535 || (m[2] && (+m[2] <= +m[1] || +m[2] > 65535))) throw new Refused('Enter a port from 1 to 65535, or a range such as 8000-8010.'); return m[0]; };
async function changeSetup(k, c) {
  if (FORMS[router(k)?.kind]) return changeForms(k, c);
  const s = setupOf(k), now = await readSetup(k), rand = () => 'mynet_' + crypto.randomBytes(4).toString('hex'), same = (list, kind) => { const x = list.find(y => y.id === c.id); if (!x || x.was !== c.was) throw new Refused('This changed on the router in the meantime. Open the settings again.'); return x; };
  const inLan = v => { const ip = String(v ?? '').trim(), [a, m] = now.lan.split('/'), size = 2 ** (32 - m); if (!net.isIPv4(ip) || !now.lan || Math.floor(num4(ip) / size) !== Math.floor(num4(a) / size) || ip === a || num4(ip) % size === 0 || num4(ip) % size === size - 1) throw new Refused('Enter an address inside this router’s own network' + (now.lan ? ' (' + now.lan + ').' : '.')); return ip; };
  let ops, title, from = '', to = '', undo = [], up = []; const radioUp = id => now.radios.filter(r => r.id === id && r.on).map(r => r.id), rawOf = async (config, id) => (await uci(s, config)).find(x => x.id === id) || {};
  switch (c.what) {
    case 'ssid': { const x = same(now.wifi), n = wifiName(c.value); ops = [{ op: 'set', config: 'wireless', section: x.id, values: { ssid: n } }]; undo = [{ op: 'set', config: 'wireless', section: x.id, values: { ssid: x.name }, expect: { ssid: n } }]; title = 'Wi-Fi name, ' + x.band; from = x.name; to = n; up = radioUp((await rawOf('wireless', x.id)).device); break; }
    case 'key': { const x = same(now.wifi), p = wifiKey(c.value); if (x.company) throw new Refused('This Wi-Fi uses company logins. Change it on the router’s own page.'); ops = [{ op: 'set', config: 'wireless', section: x.id, values: { key: p, ...(x.open && { encryption: 'psk2' }) } }]; undo = null; title = 'Wi-Fi password, ' + x.name; from = x.open ? 'none' : 'hidden'; to = 'hidden'; up = radioUp((await rawOf('wireless', x.id)).device); break; }
    case 'channel': { const x = now.radios.find(r => r.id === c.id), v = String(c.value); if (!x) throw new Refused('Unknown Wi-Fi.'); if (x.locked) throw new Refused('This channel is locked, because this Wi-Fi brings in your internet.'); if (v !== 'auto' && !x.channels.includes(v)) throw new Refused('This channel is not available here.'); ops = [{ op: 'set', config: 'wireless', section: x.id, values: { channel: v } }]; undo = [{ op: 'set', config: 'wireless', section: x.id, values: { channel: x.channel }, expect: { channel: v } }]; title = 'Channel, ' + x.band; from = x.channel; to = v; up = radioUp(x.id); break; }
    case 'guest': {
      if (now.guest) { const on = !!c.on, x = now.wifi.find(y => y.guest); ops = [{ op: 'set', config: 'wireless', section: 'mynet_guest', values: { disabled: on ? '0' : '1' } }]; undo = [{ op: 'set', config: 'wireless', section: 'mynet_guest', values: { disabled: on ? '1' : '0' }, expect: { disabled: on ? '0' : '1' } }]; title = 'Guest Wi-Fi'; from = x.on ? 'on' : 'off'; to = on ? 'on' : 'off'; break; }
      if (!now.routes || !now.wanZone) throw new Refused('Guest Wi-Fi needs this router to be the one that gives the internet to its devices.'); const n = wifiName(c.name), p = wifiKey(c.key), r = now.radios.find(x => x.id === c.radio); if (!r) throw new Refused('Choose the Wi-Fi band.');
      const nets = await uci(s, 'network'); if (nets.some(x => ['guest', 'mynet_guest'].includes(x.id)) || (await uci(s, 'firewall')).some(x => x.name === 'guest')) throw new Refused('This router already has a guest network. Change it on the router’s own page.');
      const used = JSON.stringify(nets) + settings.routers.map(host).join() + now.lan, third = [73, 83, 93, 113].find(i => !used.includes('192.168.' + i + '.')); if (!third) throw new Refused('No free network was found for guests.'); const z = (section, type, values, config = 'firewall') => ({ op: 'add', config, section, type, values });
      ops = [z('mynet_guest_dev', 'device', { type: 'bridge', name: 'br-guest', bridge_empty: '1' }, 'network'), z('guest', 'interface', { proto: 'static', device: 'br-guest', ipaddr: `192.168.${third}.1`, netmask: '255.255.255.0' }, 'network'), z('mynet_guest', 'wifi-iface', { device: r.id, mode: 'ap', network: 'guest', ssid: n, encryption: 'psk2', key: p, isolate: '1' }, 'wireless'), z('guest', 'dhcp', { interface: 'guest', start: '100', limit: '150', leasetime: '2h' }, 'dhcp'),
        z('mynet_guest_zone', 'zone', { name: 'guest', network: ['guest'], input: 'REJECT', output: 'ACCEPT', forward: 'REJECT' }), z('mynet_guest_wan', 'forwarding', { src: 'guest', dest: 'wan' }), z('mynet_guest_dns', 'rule', { name: 'Guest DNS', src: 'guest', dest_port: '53', proto: ['tcp', 'udp'], target: 'ACCEPT' }), z('mynet_guest_dhcp', 'rule', { name: 'Guest DHCP', src: 'guest', dest_port: '67', proto: 'udp', family: 'ipv4', target: 'ACCEPT' })];
      undo = ops.map(o => ({ op: 'drop', config: o.config, section: o.section, type: o.type })); title = 'Guest Wi-Fi'; from = 'none'; to = n + ', ' + r.band; up = radioUp(r.id); break; }
    case 'forwardAdd': { if (!now.routes || !now.wanZone) throw new Refused('Port forwards need this router to be the one on the internet side.'); const proto = { tcp: ['tcp'], udp: ['udp'], both: ['tcp', 'udp'] }[c.proto]; if (!proto) throw new Refused('Choose TCP, UDP or both.'); const port = portOf(c.port), ip = inLan(c.ip), inner = c.toPort ? portOf(c.toPort) : port, name = text40(c.name) || 'My Network ' + port, id = rand(); if (now.forwards.some(x => x.on && x.port === port)) throw new Refused('This port is already forwarded.');
      ops = [{ op: 'add', config: 'firewall', section: id, type: 'redirect', values: { name, src: 'wan', dest: 'lan', proto, src_dport: port, dest_ip: ip, dest_port: inner, target: 'DNAT' } }]; undo = [{ op: 'drop', config: 'firewall', section: id, type: 'redirect' }]; title = 'Port forward ' + name; from = 'none'; to = `port ${port} to ${ip}:${inner}`; break; }
    case 'forward': case 'rule': { const x = same(c.what === 'rule' ? now.rules : now.forwards), on = !!c.on; ops = [{ op: 'set', config: 'firewall', section: x.id, values: { enabled: on ? '1' : '0' } }]; undo = [{ op: 'set', config: 'firewall', section: x.id, values: { enabled: on ? '0' : '1' }, expect: { enabled: on ? '1' : '0', name: x.name } }]; title = (c.what === 'rule' ? 'Firewall rule ' : 'Port forward ') + x.name; from = x.on ? 'on' : 'off'; to = on ? 'on' : 'off'; break; }
    case 'forwardDel': case 'fixedDel': { const f = c.what === 'forwardDel', x = same(f ? now.forwards : now.fixed), config = f ? 'firewall' : 'dhcp', raw = await rawOf(config, x.id), values = Object.fromEntries(Object.entries(raw).filter(([k]) => !k.startsWith('.') && k !== 'id')); ops = [{ op: 'drop', config, section: x.id }]; undo = [{ op: 'add', config, section: rand(), type: raw['.type'], values }]; title = f ? 'Port forward ' + (x.name || x.port) : 'Fixed address ' + (x.name || x.mac); from = f ? `port ${x.port} to ${x.to}` : x.ip; to = 'removed'; break; }
    case 'fixedAdd': { const mac = String(c.mac || '').trim().toUpperCase().replace(/-/g, ':'), ip = inLan(c.ip), id = rand(), name = String(c.name || '').replace(/[^A-Za-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 40); if (!isMac(mac)) throw new Refused('Choose a device.'); if (now.fixed.some(x => x.ip === ip || x.mac.includes(mac))) throw new Refused('This device or address is already in the list.'); ops = [{ op: 'add', config: 'dhcp', section: id, type: 'host', values: { ...(name && { name }), mac, ip } }]; undo = [{ op: 'drop', config: 'dhcp', section: id, type: 'host' }]; title = 'Fixed address ' + (name || mac); from = 'none'; to = ip; break; }
    case 'dns': { const list = [...new Set((Array.isArray(c.value) ? c.value : []).map(x => String(x).trim()).filter(Boolean))]; if (list.length > 3 || list.some(x => !net.isIPv4(x))) throw new Refused('Enter up to three addresses, such as 1.1.1.1.'); const raw = (await uci(s, 'dhcp')).find(x => x['.type'] === 'dnsmasq'); if (!raw) throw new Refused('This router has no DNS settings here.'); const keep = arr0(raw.server).filter(x => x.startsWith('/')), make = (servers, alone) => [...(servers.length ? [{ op: 'set', config: 'dhcp', section: raw.id, values: { server: servers } }] : raw.server != null || list.length ? [{ op: 'drop', config: 'dhcp', section: raw.id, options: ['server'] }] : []), ...(alone ? [{ op: 'set', config: 'dhcp', section: raw.id, values: { noresolv: '1' } }] : [{ op: 'set', config: 'dhcp', section: raw.id, values: { noresolv: '0' } }])];
      ops = make([...keep, ...list], list.length > 0); undo = make(arr0(raw.server), raw.noresolv === '1').map(o => ({ ...o, type: 'dnsmasq' })); title = 'DNS servers'; from = now.dns.join(', ') || 'from the provider'; to = list.join(', ') || 'from the provider'; break; }
    default: throw new Refused('Bad request.');
  }
  if (from === to && c.what !== 'key') throw new Refused('Nothing changed.'); await wrtApply(s, ops, up);
  settings.changes.unshift({ id: crypto.randomBytes(6).toString('hex'), t: Date.now(), router: k, title, from, to, undo }); settings.changes.length = Math.min(settings.changes.length, 60); logIt(clean(router(k).name) + ': ' + clean(title) + ' changed'); return {};
}
async function undoSetup(k, id) {
  if (FORMS[router(k)?.kind]) return undoForms(k, id);
  const s = setupOf(k), c = settings.changes.find(x => x.id === id && x.router === k); if (!c?.undo || c.undone) throw new Refused('This change can’t be put back here.');
  const all = {}; for (const o of c.undo) { const list = all[o.config] ??= await uci(s, o.config), x = list.find(y => y.id === o.section); if (o.op !== 'add' && (!x || (o.type && x['.type'] !== o.type) || Object.entries(o.expect || {}).some(([n, v]) => String(x[n] ?? '') !== v))) throw new Refused('This was changed again in the meantime, so it was left as it is.'); }
  await wrtApply(s, c.undo.map(({ expect, ...o }) => o)); c.undone = true; logIt(clean(router(k).name) + ': ' + clean(c.title) + ' put back'); return {};
}
// VLANs that an OpenWrt router has in its own settings.
function wrtVlans(values) {
  if (!values) return null; const all = Object.values(values), out = [], add = (id, name, ports) => { if (id > 0 && !out.some(x => x.id === id && x.name === name)) out.push({ id, name, ports }); };
  for (const x of all) { if (x['.type'] === 'bridge-vlan') add(+x.vlan, String(x.device || ''), arr0(x.ports).join(' ')); if (x['.type'] === 'switch_vlan') add(+(x.vid || x.vlan), String(x.device || ''), String(x.ports || '')); if (x['.type'] === 'device' && x.type === '8021q') add(+x.vid, String(x.name || ''), String(x.ifname || '')); if (x['.type'] === 'interface') for (const d of [...arr0(x.device), ...arr0(x.ifname)]) { const m = /^([a-z][\w-]*)\.(\d+)$/.exec(d); if (m && !out.some(y => y.id === +m[2])) add(+m[2], d, m[1]); } }
  return out;
}

// ---------- cables: tells within seconds when one is unplugged ----------
const QUICK = !!process.env.POLL, SETTLE = QUICK ? 700 : 60000, sockets = new Map();      // where -> { ports, hold, lost }
const cableKey = (where, name) => where + '|' + name;
function cableAway(where) { const x = sockets.get(where); if (x) x.lost = true; }      // the router itself is silent: wait until it settled
function watchCables(where, label, list, now = Date.now()) {
  list = (list || []).filter(j => ['lan', 'wan', 'fibre'].includes(j.kind)); if (!list.length) return;
  let x = sockets.get(where); if (!x) { sockets.set(where, { hold: 0, ports: new Map(list.map(j => [j.name, { on: !!j.on, flips: [], quiet: 0 }])) }); return; }
  if (x.lost) { x.lost = false; x.hold = now + SETTLE; } if (now < x.hold) return;
  const off = [], back = [];
  for (const j of list) {
    const p = x.ports.get(j.name), on = !!j.on; if (!p) { x.ports.set(j.name, { on, flips: [], quiet: 0 }); continue; } if (p.on === on) continue;
    p.on = on; p.flips = [...p.flips.filter(t => now - t < 600000), now]; if (!settings.guard.cable || settings.quiet.includes(cableKey(where, j.name)) || now < p.quiet) continue;
    if (p.flips.length >= 6) { p.quiet = now + 600000; p.flips = []; alertUser('cable', 'Loose cable: ' + clean(j.name) + ' on ' + clean(label), 'It keeps losing contact. Check both plugs, or try another cable. No more alerts about this socket for 10 minutes.'); continue; }
    (on ? back : off).push(j);
  }
  const names = l => l.map(j => clean(j.name)).join(', '), who = l => [...new Set(l.flatMap(j => j.who || []))].slice(0, 4).join(', ');
  if (off.length) alertUser('cable', (off.length > 1 ? 'Cables unplugged: ' : off[0].kind === 'fibre' ? 'Fibre connection lost: ' : 'Cable unplugged: ') + names(off) + ' on ' + clean(label), (who(off) ? 'It had: ' + who(off) + '. ' : '') + (off[0].kind === 'fibre' ? 'Check the fibre cable, or ask your provider.' : 'Or the device on it was turned off. ') + clock(now));
  if (back.length) alertUser('cable', (back.length > 1 ? 'Cables connected again: ' : 'Connected again: ') + names(back) + ' on ' + clean(label), clock(now));
}

// ---------- managed switches ----------
// web:  switches with a small web page of their own, sold under many brand names
// snmp: any other managed switch, through SNMP, the standard language of network equipment
const sw = {}, switchOf = id => settings.switches.find(x => x.id === id), SWPOLL = Number(process.env.POLL || 3000);
const trs = html => [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)(?=<\/tr>|<tr\b|<\/table>|$)/gi)].map(m => [...m[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)(?=<\/t[dh]>|<t[dh]\b|$)/gi)].map(c => text(c[1])));
const portNo = v => { const m = /^(?:port\s*)?(\d{1,3})$/i.exec(v || ''); return m ? +m[1] : null; };
const linkRate = v => { const m = /^(\d+(?:\.\d+)?)\s*([GM]?)/i.exec(v || ''); return m ? Math.round(+m[1] * (/g/i.test(m[2]) ? 1000 : 1)) : null; };
function webCall(a, p, form, ms = 9000) {      // these switches have a very small web server: one short request at a time
  return new Promise((done, fail) => {
    const body = form ? new URLSearchParams(form).toString() : '', [h, port] = a.address.split(':');
    const q = http.request({ host: h, port: +port || 80, path: p, method: form ? 'POST' : 'GET', agent: false, timeout: ms, insecureHTTPParser: true, headers: { Referer: `http://${a.address}/`, ...(a.cookie && { Cookie: a.cookie }), ...(form && { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }) } }, r => {
      let b = ''; r.setEncoding('latin1'); r.on('data', c => { b += c; if (b.length > 600000) q.destroy(new Error('page too long')); }); r.on('end', () => done({ status: r.statusCode, html: b })); r.on('error', fail); });
    q.on('timeout', () => q.destroy(new Error('no answer'))); q.on('error', fail); q.end(body || undefined);
  });
}
const webLoggedOut = r => /location\.replace\(["']\/login\.cgi["']\)/.test(r.html) || (/login\.cgi/i.test(r.html) && /type=["']?password/i.test(r.html));
async function webLogin(a, user, password) {
  const first = await webCall(a, '/login.cgi'); if (first.status !== 200 || !/login\.cgi|type=["']?password/i.test(first.html)) throw new Refused('This switch has another web page than the one this app knows. Choose SNMP instead.');
  const hash = md5(user + password); a.cookie = 'admin=' + hash; a.at = Date.now();
  const r = await webCall(a, '/login.cgi', { username: user, password, language: 'EN', Response: hash }); if (webLoggedOut(r)) throw new Refused('The switch did not accept this username and password.');
  const i = await webCall(a, '/info.cgi'); if (webLoggedOut(i)) throw new Refused('The switch did not accept this username and password.'); if (!/Firmware Version|Device Model/i.test(i.html)) throw new Refused('This switch has another web page than the one this app knows. Choose SNMP instead.');
}
async function webPage(a, p) {
  let r = await webCall(a, p);
  if (webLoggedOut(r)) { if (Date.now() - a.at < (QUICK ? 300 : 30000)) throw new Error('someone else is logged in'); await webLogin(a, a.user, a.password); r = await webCall(a, p); if (webLoggedOut(r)) throw new Error('someone else is logged in'); }
  if (r.status !== 200) throw new Error('answered ' + r.status); return r.html;
}
const members = v => { const ports = []; let odd = false; for (const x of String(v || '').split(',').map(y => y.trim()).filter(y => y && !/^-+$|^none$/i.test(y))) { const m = /^(\d+)(?:-(\d+))?$/.exec(x); if (!m) { odd = true; continue; } for (let i = +m[1]; i <= +(m[2] || m[1]) && ports.length < 128; i++) ports.push(i); } return { ports, odd }; };
async function webVlans(a) {
  const soft = p => webPage(a, p).catch(() => ''), html = await soft('/vlan.cgi?page=static'), based = await soft('/vlan.cgi?page=port_based'); let odd = false;
  const list = trs(html).filter(c => c.length >= 5 && /^\d{1,4}$/.test(c[0]) && +c[0] > 0 && +c[0] < 4095).map(c => { const [m, t, u] = [members(c[2]), members(c[3]), members(c[4])]; odd ||= m.odd || t.odd || u.odd; return { id: +c[0], name: text40(c[1]), tagged: t.ports, untagged: u.ports }; });
  const pvid = new Map(trs(based).filter(c => c.length >= 3 && portNo(c[0]) && /^\d+$/.test(c[1])).map(c => [portNo(c[0]), { id: +c[1], accept: /un-?tag/i.test(c[2]) ? 2 : /tag/i.test(c[2]) ? 1 : 0 }]));
  return { list: list.length ? list : null, pvid, form: /vlanPort_0/.test(html) && !odd && pvid.size > 0, odd };
}
async function webRead(a) {
  const t = Date.now(), rows = trs(await webPage(a, '/port.cgi')), stats = trs(await webPage(a, '/port.cgi?page=stats')), head = stats.find(c => c.some(x => /Link Status/i.test(x))) || [], col = re => head.findIndex(x => re.test(x));
  if (!a.info || t - a.info.t > 600000) { const f = Object.fromEntries(trs(await webPage(a, '/info.cgi')).filter(c => c.length === 2)); a.info = { t, model: f['Device Model'] || '', firmware: f['Firmware Version'] || '', mac: upMac(f['MAC Address']) }; }
  if (!a.table || t - a.table.t > (QUICK ? 600 : 15000)) a.table = { t, list: trs(await webPage(a, '/mac.cgi?page=fwd_tbl').catch(() => '')).filter(c => c.length >= 5 && upMac(c[1])).map(c => ({ mac: upMac(c[1]), vlan: +c[2] || null, port: portNo(c[4]) })) };
  if (!a.slow || t - a.slow.t > (QUICK ? 900 : 60000)) { const lim = trs(await webPage(a, '/port.cgi?page=bw_ctrl').catch(() => '')).filter(c => c.length === 3 && portNo(c[0])); a.slow = { t, vlans: await webVlans(a), limits: new Map(lim.map(c => [portNo(c[0]), c.slice(1).map(x => { const m = /^(\d+)/.exec(x); return m ? +m[1] : 0; })])) }; }
  const cfg = new Map(rows.filter(c => c.length >= 2 && portNo(c[0]) && /^(en|dis)able/i.test(c[1])).map(c => [portNo(c[0]), c])), seen = new Map(stats.filter(c => c.length >= 4 && portNo(c[0])).map(c => [portNo(c[0]), c])); if (!cfg.size) throw new Error('the port list was not understood');
  const cell = (c, i) => i >= 0 && /^\d+$/.test(c?.[i] || '') ? +c[i] : null, [tb, rb, tp, rp, te, re] = [/tx.*(byte|octet)/i, /rx.*(byte|octet)/i, /tx.*good.*pkt|tx.*packet/i, /rx.*good.*pkt|rx.*packet/i, /tx.*bad/i, /rx.*bad/i].map(col), linkAt = col(/Link Status/i);
  const act = levels(a, new Map([...seen].filter(([, c]) => cell(c, tp) != null && cell(c, rp) != null).map(([n, c]) => [n, { t: Date.now(), tx: cell(c, tp), rx: cell(c, rp) }])));
  const ports = [...cfg].sort((x, y) => x[0] - y[0]).map(([n, c]) => { const s = seen.get(n), on = linkAt >= 0 && s ? /up/i.test(s[linkAt]) : /\d/.test(c[3] || ''), v = tb >= 0 && rb >= 0 ? portRate(a, n, cell(s, rb) ?? NaN, cell(s, tb) ?? NaN) : null, lim = a.slow.limits.get(n);
    return { n, name: 'Port ' + n, on, enabled: /^en/i.test(c[1]), speed: on ? linkRate(c[3]) : null, down: v ? on ? v.tx : 0 : null, up: v ? on ? v.rx : 0 : null, act: act.get(n) || null, bad: (cell(s, te) || 0) + (cell(s, re) || 0), pvid: a.slow.vlans.pvid.get(n)?.id ?? null, limIn: lim ? lim[0] : null, limOut: lim ? lim[1] : null }; });
  return { model: a.info.model, firmware: a.info.firmware, mac: a.info.mac, uptime: null, ports, vlans: a.slow.vlans.list, macs: a.table.list, can: { port: cfg.values().next().value.length >= 6, limit: a.slow.limits.size > 0, vlan: a.slow.vlans.form, save: true, reboot: true }, why: a.slow.vlans.odd ? 'This switch has a trunk group, so VLANs can only be viewed here.' : a.slow.vlans.list && !a.slow.vlans.form ? 'The firmware of this switch has another VLAN page, so VLANs can only be viewed here.' : '' };
}
async function webSend(a, p, form) { const r = await webCall(a, p, form, 15000); if (webLoggedOut(r)) throw new Refused('The switch ended the login. Try again in a minute.'); const m = /alertmsg=([^'"&]+)/.exec(r.html); if (m) { let why = m[1]; try { why = decodeURIComponent(why.replace(/\+/g, ' ')); } catch {} throw new Refused('The switch answered: ' + clean(why)); } if (r.status >= 400) throw new Refused('The switch did not accept this.'); }
const web = {
  // Its speed and flow control are sent in the same form, so they are read first and sent back unchanged.
  async port(a, n, on) {
    const html = await webPage(a, '/port.cgi'), c = trs(html).find(x => x.length >= 6 && portNo(x[0]) === n), norm = v => String(v || '').replace(/[\s/]/g, '').toLowerCase().replace(/(\d)m/, '$1'), form = html.split(/<form\b/i).find(f => new RegExp('<option\\s+value=["\']?' + (n - 1) + '["\']?[^>]*>\\s*Port\\s*' + n + '\\b', 'i').test(f)) || '', list = /<select\b[^>]*name=["']?speed_duplex[\s\S]*?<\/select>/i.exec(form)?.[0] || '', speed = [...list.matchAll(/<option\s+value=["']?(\d+)["']?[^>]*>([^<]*)/gi)].find(m => norm(m[2]) === norm(c?.[2]));
    if (!c || !speed) throw new Refused('This switch’s port page is different from the one this app knows, so nothing was changed.'); await webSend(a, '/port.cgi', { portid: n - 1, state: on ? 1 : 0, speed_duplex: speed[1], flow: /^on/i.test(c[4]) ? 1 : 0, cmd: 'port' });
  },
  limit: (a, n, dir, kbps) => webSend(a, '/port.cgi?page=bwctrl', { portid: n - 1, type: dir === 'in' ? 0 : 1, state: kbps ? 1 : 0, rate: kbps || 'Unlimited', cmd: 'bandwidthcontrol' }),
  vlan: (a, v, all) => webSend(a, '/vlan.cgi?page=static', { vid: v.id, name: v.name, ...Object.fromEntries(all.map(n => ['vlanPort_' + (n - 1), v.untagged.includes(n) ? 0 : v.tagged.includes(n) ? 1 : 2])) }),
  vlanDel: (a, id) => webSend(a, '/vlan.cgi?page=getRmvVlanEntry', { ['remove_' + id]: 'on', Delete: '    Delete    ' }),
  pvid: (a, n, id) => webSend(a, '/vlan.cgi?page=port_based', { ports: n - 1, pvid: id, vlan_accept_frame_type: a.slow.vlans.pvid.get(n)?.accept ?? 0 }),
  save: a => webSend(a, '/save.cgi', { cmd: 'save' }), reboot: a => webSend(a, '/reboot.cgi', { cmd: 'reboot' }).catch(e => { if (e instanceof Refused) throw e; })
};

// ---- SNMP: a small client of our own (version 2c, or 1 for old switches)
const ber = (t, b) => Buffer.concat([Buffer.from(b.length < 128 ? [t, b.length] : b.length < 256 ? [t, 0x81, b.length] : [t, 0x82, b.length >> 8, b.length & 255]), b]);
const berNum = (n, t = 2) => { const a = []; let v = BigInt(n); do { a.unshift(Number(v & 255n)); v >>= 8n; } while (v > 0n); if (a[0] & 128) a.unshift(0); return ber(t, Buffer.from(a)); };
const berOid = o => { const p = o.split('.').map(Number), out = [p[0] * 40 + p[1]]; for (const x of p.slice(2)) { const s = [x % 128]; for (let y = Math.floor(x / 128); y > 0; y = Math.floor(y / 128)) s.unshift(y % 128 | 128); out.push(...s); } return ber(6, Buffer.from(out)); };
function berRead(b, at = 0) {
  if (at + 2 > b.length) throw new Error('bad SNMP answer'); const t = b[at]; let n = b[at + 1], i = at + 2; if (n & 128) { const c = n & 127; if (!c || c > 4 || i + c > b.length) throw new Error('bad SNMP answer'); n = b.readUIntBE(i, c); i += c; } if (i + n > b.length) throw new Error('bad SNMP answer'); return { t, v: b.subarray(i, i + n), end: i + n };
}
const berList = b => { const out = []; for (let i = 0; i < b.length;) { const x = berRead(b, i); out.push(x); i = x.end; } return out; };
const uintOf = b => { let n = 0n; for (const x of b) n = n << 8n | BigInt(x); return Number(n); };
const oidOf = b => { const out = [Math.min(2, Math.floor(b[0] / 40))]; out.push(b[0] - out[0] * 40); let v = 0; for (const x of b.subarray(1)) { v = v * 128 + (x & 127); if (!(x & 128)) { out.push(v); v = 0; } } return out.join('.'); };
let snmpId = crypto.randomInt(1, 2 ** 30);
function snmp(a, type, binds, { max = 0, community = a.read, ms = 1500, tries = 3 } = {}) {      // type: 0 get, 1 next, 3 set, 5 bulk
  const id = snmpId = (snmpId + 1) % 2 ** 31, [h, port] = a.address.split(':'), pdu = ber(0xa0 | type, Buffer.concat([berNum(id), berNum(0), berNum(type === 5 ? max : 0), ber(0x30, Buffer.concat(binds.map(([o, v]) => ber(0x30, Buffer.concat([berOid(o), v || Buffer.from([5, 0])])))))]));
  const packet = ber(0x30, Buffer.concat([berNum(a.v), ber(4, Buffer.from(community, 'latin1')), pdu]));
  return new Promise((done, fail) => {
    const c = dgram.createSocket('udp4'); let n = 0, timer; const end = (f, v) => { clearTimeout(timer); try { c.close(); } catch {} f(v); }, go = () => { if (n++ >= tries) return end(fail, new Error('no SNMP answer')); c.send(packet, +port || 161, h, e => e && end(fail, e)); timer = setTimeout(go, ms); };
    c.on('error', e => end(fail, e)); c.on('message', (m, from) => { if (from.address !== h) return; let x; try { const [, , p] = berList(berRead(m).v), f = berList(p.v); if (uintOf(f[0].v) !== id) return; x = { error: uintOf(f[1].v), list: berList(f[3].v).map(y => { const [o, v] = berList(y.v); return { oid: oidOf(o.v), t: v.t, v: v.t === 4 || v.t === 0x40 ? Buffer.from(v.v) : v.t === 6 ? oidOf(v.v) : uintOf(v.v) }; }) }; } catch (e) { return end(fail, e); } end(done, x); }); go();
  });
}
async function walk(a, base, most = 6000) {      // one column of a table -> Map(index -> value)
  const out = new Map(); let at = base; while (out.size < most) {
    const r = await snmp(a, a.v ? 5 : 1, [[at]], { max: 25 }); if (r.error || !r.list.length) break; let last = at;
    for (const x of r.list) { if (!x.oid.startsWith(base + '.') || x.t >= 0x80 || out.has(x.oid.slice(base.length + 1))) return out; out.set(x.oid.slice(base.length + 1), x.v); last = x.oid; } if (last === at) break; at = last;
  } return out;
}
const IF = '1.3.6.1.2.1.2.2.1.', IFX = '1.3.6.1.2.1.31.1.1.1.', BR = '1.3.6.1.2.1.17.', VS = BR + '7.1.4.3.1.', bitsOf = b => { const out = []; if (Buffer.isBuffer(b)) for (let i = 0; i < b.length * 8; i++) if (b[i >> 3] & (128 >> i % 8)) out.push(i + 1); return out; };
async function snmpLogin(a) {
  for (const v of [1, 0]) { a.v = v; const r = await snmp(a, 0, [['1.3.6.1.2.1.1.1.0'], ['1.3.6.1.2.1.1.5.0'], ['1.3.6.1.2.1.1.3.0']], { tries: 2 }).catch(() => null); if (r && !r.error) return r.list; }
  throw new Refused('No SNMP answer. Turn on SNMP (version 2c) in the settings of the switch, allow this computer’s address, and check the community name.');
}
async function snmpRead(a) {
  const t = Date.now(), txt = v => Buffer.isBuffer(v) ? text40(v.toString('utf8')) : '';
  if (!a.map || t - a.map.t > (QUICK ? 900 : 60000)) {
    const [descr, type, name, alias, base] = [await walk(a, IF + '2'), await walk(a, IF + '3'), await walk(a, IFX + '1'), await walk(a, IFX + '18'), await walk(a, BR + '1.4.1.2')], sys = await snmp(a, 0, [['1.3.6.1.2.1.1.1.0'], ['1.3.6.1.2.1.1.5.0'], ['1.3.6.1.2.1.1.3.0']]), real = i => [6, 62, 69, 117].includes(type.get(String(i)));
    let list = [...base].map(([n, i]) => ({ n: +n, i: String(i) })).filter(x => real(x.i)); const byBridge = list.length > 0; if (!byBridge) list = [...type.keys()].filter(real).filter(i => !/^(cpu|vlan|loopback|lo\b|br|mgmt)/i.test(txt(name.get(i)) || txt(descr.get(i)))).map((i, k) => ({ n: k + 1, i }));
    if (!list.length) throw new Error('no ports in the SNMP answer'); const vn = await walk(a, VS + '1'), eg = await walk(a, VS + '2'), un = await walk(a, VS + '4'), pv = await walk(a, BR + '7.1.4.5.1.1');
    a.map = { t, byBridge, list: list.sort((x, y) => x.n - y.n).slice(0, 128).map(x => ({ ...x, name: txt(name.get(x.i)) || txt(descr.get(x.i)) || 'Port ' + x.n, alias: txt(alias.get(x.i)) })), sys: txt(sys.list[0]?.v), host: txt(sys.list[1]?.v), eg, un, pvid: pv, vlans: eg.size ? [...eg.keys()].filter(k => /^\d+$/.test(k)).map(k => { const all = bitsOf(eg.get(k)), u = bitsOf(un.get(k)); return { id: +k, name: txt(vn.get(k)), tagged: all.filter(p => !u.includes(p)), untagged: all.filter(p => u.includes(p)) }; }) : null };
  }
  if (!a.table || t - a.table.t > (QUICK ? 600 : 15000)) { let f = await walk(a, BR + '7.1.2.2.1.2'), q = true; if (!f.size) { f = await walk(a, BR + '4.3.1.2'); q = false; } a.table = { t, list: [...f].map(([k, port]) => { const p = k.split('.').map(Number); return { mac: p.slice(-6).map(x => x.toString(16).padStart(2, '0')).join(':').toUpperCase(), vlan: q && p.length > 6 ? p[0] : null, port }; }).filter(x => isMac(x.mac) && x.port > 0) }; }
  const { list, vlans, pvid, byBridge } = a.map, up = await walk(a, IF + '8'), admin = await walk(a, IF + '7'); let rx = await walk(a, IFX + '6'), tx = await walk(a, IFX + '10'); if (!rx.size) { rx = await walk(a, IF + '10'); tx = await walk(a, IF + '16'); } const fast = await walk(a, IFX + '15'), slow = fast.size ? null : await walk(a, IF + '5'), bad = await walk(a, IF + '14'), sys = await snmp(a, 0, [['1.3.6.1.2.1.1.3.0']]);
  if (!up.size) throw new Error('no port status in the SNMP answer'); const own = vlans && list.map(p => p.n), only = l => l.filter(p => own.includes(p));
  const ports = list.map(p => { const on = up.get(p.i) === 1, v = portRate(a, p.i, rx.get(p.i) ?? NaN, tx.get(p.i) ?? NaN); return { n: p.n, name: p.alias && p.alias !== p.name ? p.name + ' · ' + p.alias : p.name, on, enabled: admin.get(p.i) !== 2, speed: on ? (fast.get(p.i) ?? Math.round((slow?.get(p.i) || 0) / 1e6)) || null : null, down: on ? v.tx : 0, up: on ? v.rx : 0, act: null, bad: bad.get(p.i) || 0, pvid: byBridge ? pvid.get(String(p.n)) ?? null : null, limIn: null, limOut: null }; });
  return { model: a.map.host && a.map.sys ? a.map.host + ' · ' + a.map.sys : a.map.sys || a.map.host, firmware: '', mac: '', uptime: Math.round((sys.list[0]?.v || 0) / 100) || null, ports, vlans: vlans && vlans.map(v => ({ ...v, tagged: only(v.tagged), untagged: only(v.untagged) })), macs: byBridge ? a.table.list : [], can: { port: !!a.write, limit: false, vlan: !!a.write && !!vlans && byBridge, save: false, reboot: false }, why: a.write ? '' : 'To change ports and VLANs, add the write community of the switch.' };
}
async function snmpSet(a, binds) { if (!a.write) throw new Refused('Add the write community of the switch first.'); const r = await snmp(a, 3, binds, { community: a.write, ms: 5000, tries: 1 }); if (r.error) throw new Refused('The switch did not accept this. Check that its write community may change this.'); }
// Only the bits of the ports you chose change. Trunk groups and the switch's own ports keep theirs.
const bitsFor = (old, all, want) => { const b = Buffer.alloc(Math.max(old?.length || 0, Math.ceil(Math.max(...all, 1) / 8))); if (Buffer.isBuffer(old)) old.copy(b); for (const n of all) { const m = 128 >> (n - 1) % 8, i = n - 1 >> 3; if (want.includes(n)) b[i] |= m; else b[i] &= ~m; } return ber(4, b); };
const viaSnmp = {
  port: (a, n, on) => snmpSet(a, [[IF + '7.' + a.map.list.find(p => p.n === n).i, berNum(on ? 1 : 2)]]),
  async vlan(a, v, all) { const k = String(v.id), old = a.map.eg.get(k), e = bitsFor(old, all, [...v.tagged, ...v.untagged]), u = bitsFor(a.map.un.get(k), all, v.untagged), name = [VS + '1.' + k, ber(4, Buffer.from(v.name))]; await snmpSet(a, old ? [[VS + '2.' + k, e], [VS + '4.' + k, u]] : [[VS + '5.' + k, berNum(4)], name, [VS + '2.' + k, e], [VS + '4.' + k, u]]); if (old && v.renamed) await snmpSet(a, [name]); },
  vlanDel: (a, id) => snmpSet(a, [[VS + '5.' + id, berNum(6)]]), pvid: (a, n, id) => snmpSet(a, [[BR + '7.1.4.5.1.1.' + n, berNum(id, 0x42)]]), save: null
};
const SWITCHES = { web: { read: webRead, ...web }, snmp: { read: snmpRead, ...viaSnmp } };

// Ports that lead to this computer or to a router. Turning them off would cut you off.
function keepPorts(d) {
  if (!d?.macs?.length) return null; const own = new Set(ownMacs()), ips = new Set(settings.routers.map(host)); for (const r of settings.routers) if (active[r.id]?.s?.mac) own.add(active[r.id].s.mac); for (const [mac, x] of Object.entries(usage.known)) if (ips.has(x.ip)) own.add(mac); for (const [ip, h] of owners) if (ips.has(ip) && h.at(-1)) own.add(h.at(-1).mac);
  const out = [...new Set(d.macs.filter(m => own.has(m.mac) && m.port).map(m => m.port))]; return out.length ? out : null;
}
async function openSwitch(x, login) {
  const a = { address: x.address, seen: new Map() }; if (x.kind === 'web') { Object.assign(a, { user: login.user, password: login.password }); await webLogin(a, a.user, a.password); } else { const [read, write] = login.password.split('\n'); Object.assign(a, { read, write: write || '' }); await snmpLogin(a); } return a;
}
async function startSwitch(id) {
  const x = switchOf(id); if (!x || sw[id]?.busy) return; const a = sw[id] ??= {}; clearTimeout(a.timer); a.busy = true;
  try { const l = logins['@' + id]; if (!l) { a.error = 'Enter its login again.'; a.stop = true; return; } let password = l.password; if (l.secret) password = Buffer.from(await dpapi('Unprotect', l.secret), 'base64').toString(); const s = await openSwitch(x, { user: l.user, password }); if (switchOf(id) !== x) return; Object.assign(a, { s, stop: false }); a.timer = setTimeout(readSwitch, 0, id); }
  catch (e) { a.error = e instanceof Refused ? e.message : 'Can’t reach this switch. Trying again…'; a.failed ||= Date.now(); a.timer = setTimeout(startSwitch, e instanceof Refused && x.kind === 'web' ? 600000 : QUICK ? 600 : 30000, id); } finally { a.busy = false; }
}
async function readSwitch(id) {
  const x = switchOf(id), a = sw[id]; if (!x || !a?.s) return; const s = a.s; clearTimeout(a.timer);
  try { const d = await inTurn(s, () => SWITCHES[x.kind].read(s)); if (sw[id] !== a || a.s !== s) return; const label = m => nameOf(m) === 'Unknown device' ? '' : nameOf(m); a.data = d; a.error = ''; a.good = Date.now(); a.failed = 0; const keep = keepPorts(d); watchCables(id, x.name, d.ports.filter(p => p.enabled).map(p => ({ name: p.name, kind: 'lan', on: p.on, who: keep?.includes(p.n) ? [] : d.macs.filter(m => m.port === p.n).map(m => label(m.mac)).filter(Boolean).concat(p.on ? [] : a.had?.[p.n] || []) }))); a.had = Object.fromEntries(d.ports.map(p => [p.n, d.macs.filter(m => m.port === p.n).map(m => label(m.mac)).filter(Boolean).slice(0, 4)])); }
  catch (e) { if (sw[id] !== a || a.s !== s) return; if (!a.error) console.error(clean(x.name) + ':', e.message); a.error = e instanceof Refused ? e.message : 'Can’t reach this switch. Trying again…'; a.failed ||= Date.now(); cableAway(id); }
  if (sw[id] === a) a.timer = setTimeout(readSwitch, a.error ? Math.max(SWPOLL, QUICK ? 300 : 8000) : SWPOLL, id);
}
function watchSwitches(now = Date.now()) { for (const x of settings.switches) { const a = sw[x.id]; once('switch-' + x.id, !!a?.failed && now - a.failed > (QUICK ? 700 : 120000), () => alertUser('cable', 'Switch ' + clean(x.name) + ' is not answering', 'Check its power and its cable. Everything connected to it may be offline.'), () => alertUser('cable', 'Switch ' + clean(x.name) + ' is answering again', clock())); } }
async function changeSwitch(b) {
  const x = switchOf(b.id);
  if (b.action === 'add' || b.action === 'login') {
    const kind = b.action === 'add' ? b.kind : x?.kind, address = b.action === 'add' ? plainAddress(b.address) : x?.address, user = String(b.user || '').trim().slice(0, 64) || 'admin', read = String(b.password ?? ''), write = String(b.write || '').trim();
    if (!Object.hasOwn(SWITCHES, String(kind))) throw new Refused('Choose the type of switch.'); if (!homeAddress(address)) throw new Refused('Enter a home network address, such as 192.168.1.2.'); if (!canSave) throw new Refused('Logins can’t be saved safely on this computer.');
    if (b.action === 'add' && settings.switches.some(y => y.address === address)) throw new Refused('A switch with this address is already here.'); if (b.action === 'add' && settings.switches.length >= 12) throw new Refused('12 switches is the most this app can show.');
    if (read.length > 100 || write.length > 100 || /[\r\n]/.test(read + write) || (kind === 'snmp' && !read.trim())) throw new Refused(kind === 'snmp' ? 'Enter the community name, often public.' : 'This password can’t be used.');
    const password = kind === 'snmp' ? read.trim() + '\n' + write : read, y = x || { id: 'sw_' + crypto.randomBytes(4).toString('hex'), kind, name: text40(b.name) || 'Switch', address, full: false }; let s;
    try { s = await openSwitch(y, { user, password }); } catch (e) { if (e instanceof Refused) throw e; throw new Refused('Nothing answered at this address. Check it and try again.'); }
    await saveLogin('@' + y.id, kind === 'snmp' ? '' : user, password); if (!x) settings.switches.push(y); saveSettings(); clearTimeout(sw[y.id]?.timer); sw[y.id] = { s }; await readSwitch(y.id); return { id: y.id };
  }
  if (!x) throw new Refused('Unknown switch.');
  if (b.action === 'edit') { if (text40(b.name)) x.name = text40(b.name); if ('full' in b) x.full = !!b.full; saveSettings(); return {}; }
  if (b.action === 'remove') { clearTimeout(sw[x.id]?.timer); delete sw[x.id]; sockets.delete(x.id); settings.switches = settings.switches.filter(y => y !== x); settings.quiet = settings.quiet.filter(q => !q.startsWith(x.id + '|')); delete told['switch-' + x.id]; delete logins['@' + x.id]; store('logins.json', logins); saveSettings(); return {}; }
  throw new Refused('Bad request.');
}
async function controlSwitch(b) {
  const x = switchOf(b.id), a = sw[x?.id], k = x && SWITCHES[x.kind], d = a?.data; if (!x) throw new Refused('Unknown switch.'); if (!x.full) throw new Refused('Changes are off for this switch. Turn on "Allow changes" first.'); if (!d || a.error) throw new Refused('The switch can’t be reached right now.');
  const s = a.s, keep = keepPorts(d) || [], all = d.ports.map(p => p.n), n = Number(b.port), port = d.ports.find(p => p.n === n), need = (c, t) => { if (!c) throw new Refused(t); }, vid = Number(b.vlan), okId = Number.isInteger(vid) && vid > 0 && vid < 4095, name = port?.name; let jobs = [], title, check = () => true;
  const mode = (v, p) => v?.untagged.includes(p) ? 'u' : v?.tagged.includes(p) ? 't' : '-', vlanNow = id => d.vlans?.find(v => v.id === id), stay = 'This port leads to your router or to this computer. ';
  if (['port', 'limit', 'pvid', 'access'].includes(b.what)) need(port, 'Unknown port.');
  switch (b.what) {
    case 'port': need(d.can.port, 'This switch can’t do this here.'); need(b.on || !keep.includes(n), stay + 'Turning it off would cut you off.'); jobs = [() => k.port(s, n, !!b.on)]; title = name + ' turned ' + (b.on ? 'on' : 'off'); check = z => z.ports.find(p => p.n === n)?.enabled === !!b.on; break;
    case 'limit': { const v = Number(b.kbps || 0), dir = b.dir === 'in' ? 'in' : 'out'; need(d.can.limit, 'This switch has no traffic limit here.'); need(Number.isInteger(v) && (v === 0 || (v >= 64 && v <= 10000000)), 'Enter a limit from 1 to 10000 Mbps, or nothing for no limit.'); jobs = [() => k.limit(s, n, dir, v)]; title = `${name}: ${dir === 'in' ? 'upload' : 'download'} limit ${v ? Math.round(v / 100) / 10 + ' Mbps' : 'removed'}`; check = z => { const y = z.ports.find(p => p.n === n)?.[dir === 'in' ? 'limIn' : 'limOut'] ?? -1; return v ? y > 0 && Math.abs(y - v) <= Math.max(64, v * .1) : y === 0; }; break; }
    case 'vlan': { need(d.can.vlan, 'VLANs can only be viewed on this switch.'); need(okId, 'A VLAN number is from 1 to 4094.'); const old = vlanNow(vid), ports = b.ports && typeof b.ports === 'object' ? b.ports : {}, nm = String(b.name ?? old?.name ?? '').replace(/[^\w -]/g, '').trim().slice(0, 16) || 'VLAN' + vid, v = { id: vid, name: nm, renamed: !!old && nm !== old.name, tagged: [], untagged: [] };
      for (const p of all) { const was = mode(old, p), want = ['u', 't', '-'].includes(ports[p]) ? ports[p] : was; if (keep.includes(p) && want !== was && (want === 'u' || was === 'u')) throw new Refused(d.ports.find(y => y.n === p).name + ' leads to your router or to this computer. It can be added to a VLAN as tagged, but not moved.'); if (want === 'u') v.untagged.push(p); if (want === 't') v.tagged.push(p); }
      jobs = [() => k.vlan(s, v, all)]; title = (old ? 'VLAN ' + vid + ' changed' : 'VLAN ' + vid + ' made'); check = z => { const y = z.vlans?.find(q => q.id === vid); return !!y && all.every(p => mode(y, p) === mode(v, p)); }; break; }
    case 'vlanDel': need(d.can.vlan, 'VLANs can only be viewed on this switch.'); need(okId && vlanNow(vid), 'Unknown VLAN.'); need(vid !== 1, 'VLAN 1 is the main network of the switch and can’t be removed.'); { const used = d.ports.filter(p => p.pvid === vid); need(!used.length, 'Still used by ' + used.map(p => p.name).join(', ') + '. Move them to another VLAN first.'); } jobs = [() => k.vlanDel(s, vid)]; title = 'VLAN ' + vid + ' removed'; check = z => !z.vlans?.some(v => v.id === vid); break;
    case 'access': { need(d.can.vlan, 'VLANs can only be viewed on this switch.'); const to = vlanNow(vid), from = d.vlans.filter(v => v.id !== vid && v.untagged.includes(n)); need(to, 'Make this VLAN first.'); need(!keep.includes(n), stay + 'Moving it to another VLAN would cut you off.'); const put = (v, m) => ({ ...v, tagged: v.tagged.filter(p => p !== n), untagged: [...v.untagged.filter(p => p !== n), ...(m === 'u' ? [n] : [])].sort((p, q) => p - q) });
      jobs = [() => k.vlan(s, put(to, 'u'), all), () => k.pvid(s, n, vid), ...from.map(v => () => k.vlan(s, put(v, '-'), all))]; title = name + ' moved to VLAN ' + vid; check = z => z.ports.find(p => p.n === n)?.pvid === vid && z.vlans.filter(v => v.untagged.includes(n)).map(v => v.id).join() === String(vid); break; }
    case 'reboot': need(d.can.reboot, 'This switch has no restart here.'); await inTurn(s, () => k.reboot(s)); logIt(clean(x.name) + ': restarted'); return {};
    default: throw new Refused('Bad request.');
  }
  // First the change, then a look whether the switch still answers, and only then it is saved for good.
  let done = false, seen = false; cableAway(x.id); await inTurn(s, async () => { for (const j of jobs) await j(); for (const ms of [800, 2500, 5000]) { await later2(ms); s.slow = s.map = s.table = null; const z = await k.read(s).catch(() => null); if (z) { seen = true; a.data = z; if (check(z)) { done = true; break; } } } if (seen && k.save) await k.save(s); });
  if (!seen) throw new Refused('The switch does not answer after this change.' + (k.save ? ' It was not saved: unplug the power of the switch for 10 seconds and its old settings come back.' : ' If it stays silent, restart the switch.')); logIt(clean(x.name) + ': ' + clean(title));
  return { message: !done ? 'Sent, but the switch does not show the change yet. Check it in a minute.' : k.save ? '' : 'Done. If this is gone after a restart of the switch, save its settings once on its own page.' };
}
const switchesNow = () => settings.switches.map(x => { const a = sw[x.id], d = a?.data, keep = keepPorts(d); return { id: x.id, kind: x.kind, name: x.name, address: x.address, full: !!x.full, error: a?.error || (d ? '' : 'Reading the switch…'), ...(d && { model: d.model, firmware: d.firmware, uptime: d.uptime, can: d.can, why: d.why, vlans: d.vlans, keep, ports: d.ports.map(p => { const on = d.macs.filter(m => m.port === p.n); return { ...p, count: on.length, quiet: settings.quiet.includes(cableKey(x.id, p.name)), devices: on.slice(0, keep?.includes(p.n) ? 3 : 8).map(m => ({ mac: m.mac, name: nameOf(m.mac) === 'Unknown device' ? makerOf(m.mac) || '' : nameOf(m.mac) })) }; }) }) }; });

// ---------- both homes on one page ----------
// The other home sends a short summary, never a login or a control. Question and answer are encrypted with a key that only your two homes have.
const far = {}, seenAsk = new Map(), badAsk = new Map(), SHAREPORT = 48100, sealKey = k => crypto.createHash('sha256').update('my-network homes ' + k).digest();
const seal = (key, way, o) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', sealKey(key), iv); c.setAAD(Buffer.from(way)); return Buffer.concat([iv, c.update(JSON.stringify(o)), c.final(), c.getAuthTag()]).toString('base64'); };
const unseal = (key, way, t) => { const b = Buffer.from(String(t), 'base64'), c = crypto.createDecipheriv('aes-256-gcm', sealKey(key), b.subarray(0, 12)); c.setAAD(Buffer.from(way)); c.setAuthTag(b.subarray(-16)); return JSON.parse(Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString()); };
const isTail = a => { const m = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?::(\d{1,5}))?$/.exec(a); return !!m && +m[1] >= 64 && +m[1] <= 127 && +m[2] < 256 && +m[3] < 256 && +(m[4] || 80) <= 65535; };
async function keyOf(n) { const l = logins[n]; if (!l) return ''; return secrets[n] ??= l.secret ? Buffer.from(await dpapi('Unprotect', l.secret), 'base64').toString() : l.password; }
function summary() {
  const v = view(null), all = Object.values(v.status).flatMap(s => s.devices || []), top = root(v), t = top && v.status[top.id];
  return { v: 1, name: settings.share.name, t: Date.now(), online: quality.online, since: settings.outages[0] && !settings.outages[0].to ? settings.outages[0].from : null, ms: quality.points.at(-1)?.ms ?? null, down: t?.down ?? null, up: t?.up ?? null, on: new Set(all.map(d => d.mac)).size, off: v.offline.length, today: t?.today ? { down: t.today.down, up: t.today.up } : null, month: v.month && { down: v.month.down, up: v.month.up },
    routers: v.routers.map(r => { const s = v.status[r.id]; return { name: r.name, kind: r.kind, ok: s.state === 'ok', message: s.state === 'ok' ? '' : s.message || 'Not logged in', internet: String(s.internet || ''), down: s.down ?? null, up: s.up ?? null, count: s.devices?.length ?? 0, fibre: s.fibre || '', jacks: (s.jacks || []).slice(0, 12).map(j => ({ name: j.name, kind: j.kind, on: j.on, speed: j.speed, down: j.down, up: j.up })) }; }),
    switches: switchesNow().map(x => ({ name: x.name, ok: !x.error, jacks: (x.ports || []).slice(0, 52).map(p => ({ name: p.name, kind: 'lan', on: p.on, speed: p.speed, down: p.down, up: p.up, act: p.act })) })), events: settings.events.filter(e => e.type !== 'control').slice(0, 6).map(e => ({ t: e.t, type: e.type, title: e.title })) };
}
let shareDoor = null, shareError = '';
function openShare() {
  shareDoor?.close(); shareDoor?.closeAllConnections?.(); shareDoor = null; shareError = ''; if (!settings.share.on) return;
  const door = http.createServer(async (q, r) => {
    const from = (q.socket.remoteAddress || '').replace('::ffff:', ''), now = Date.now(), b = badAsk.get(from), no = () => { r.writeHead(404); r.end(); }; q.socket.setTimeout(8000, () => q.destroy());
    try {
      if (q.method !== 'POST' || !(homeAddress(from) || isTail(from) || from.startsWith('127.') || from === '::1') || (b && b.n >= 10 && now - b.t < 60000)) return no();
      let s = ''; for await (const c of q) if ((s += c).length > 2000) return no(); const key = await keyOf('@share'); let ask; try { ask = unseal(key, 'ask', s); } catch { badAsk.set(from, { t: now, n: (b && now - b.t < 60000 ? b.n : 0) + 1 }); if (badAsk.size > 500) badAsk.clear(); return no(); }
      for (const [n, t] of seenAsk) if (now - t > 1200000) seenAsk.delete(n); const early = Math.abs(now - ask.t) > 600000, old = seenAsk.has(ask.n); seenAsk.set(ask.n, now); r.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); r.end(seal(key, 'answer ' + ask.n, early ? { bad: 'clock' } : old ? { bad: 'again' } : summary()));
    } catch (e) { console.error('Other home:', e.message); if (!r.headersSent) no(); }
  });
  door.on('error', e => { shareError = e.code === 'EADDRINUSE' ? 'This port is already used by another program. Choose another one.' : 'The port could not be opened.'; console.error('Sharing:', e.message); }); door.maxConnections = 20; door.listen(settings.share.port, process.env.SHARE_HOST || '0.0.0.0'); shareDoor = door;
}
async function askHome(address, key) {
  const n = crypto.randomBytes(16).toString('hex'), r = await fetch('http://' + (/:\d+$/.test(address) ? address : address + ':' + SHAREPORT) + '/', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(9000), body: seal(key, 'ask', { t: Date.now(), n }) }); if (r.status === 404) throw new Refused('The other home did not accept the key. Copy it again from there.'); if (!r.ok) throw new Error('answered ' + r.status);
  const s = await r.text(); if (s.length > 300000) throw new Error('too long'); let d; try { d = unseal(key, 'answer ' + n, s); } catch { throw new Refused('This address is not a My Network that shares its home.'); } if (d.bad === 'clock') throw new Refused('The clocks of the two homes are more than 10 minutes apart. Set them right first.'); if (d.bad || d.v !== 1) throw new Error('no summary'); return d;
}
// What comes from the other home is made plain again before the page gets it.
function plainHome(d) {
  const n = v => Number.isFinite(v) && v >= 0 ? v : null, s = (v, l = 60) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').slice(0, l), arr = (v, m) => Array.isArray(v) ? v.slice(0, m).filter(x => x && typeof x === 'object') : [], sum = v => v && typeof v === 'object' ? { down: n(v.down) || 0, up: n(v.up) || 0 } : null, jack = j => ({ name: s(j.name, 30), kind: ['wan', 'fibre'].includes(j.kind) ? j.kind : 'lan', on: !!j.on, speed: n(j.speed), down: n(j.down), up: n(j.up), act: j.act && typeof j.act === 'object' ? { down: Math.min(3, n(j.act.down) || 0), up: Math.min(3, n(j.act.up) || 0) } : null });
  return { name: s(d.name, 40), t: n(d.t), online: typeof d.online === 'boolean' ? d.online : null, since: n(d.since), ms: n(d.ms), down: n(d.down), up: n(d.up), on: n(d.on) || 0, off: n(d.off) || 0, today: sum(d.today), month: sum(d.month), routers: arr(d.routers, 12).map(r => ({ name: s(r.name, 40), kind: Object.hasOwn(KINDS, String(r.kind)) ? r.kind : 'other', ok: !!r.ok, message: s(r.message, 160), internet: s(r.internet, 30), down: n(r.down), up: n(r.up), count: n(r.count) || 0, fibre: s(r.fibre, 20), jacks: arr(r.jacks, 12).map(jack) })), switches: arr(d.switches, 12).map(x => ({ name: s(x.name, 40), ok: !!x.ok, jacks: arr(x.jacks, 52).map(jack) })), events: arr(d.events, 6).map(e => ({ t: n(e.t), type: /^[a-z]{1,12}$/.test(e.type) ? e.type : 'router', title: s(e.title, 120) })) };
}
async function readHomes(now = Date.now()) {
  await Promise.all(settings.homes.map(async h => {
    const a = far[h.id] ??= { t: 0 }; if (a.busy || now - a.t < (QUICK ? 400 : now - lastView < 20000 ? 5000 : 60000)) return; a.busy = true; a.t = now;
    try { const d = plainHome(await askHome(h.address, await keyOf('@' + h.id))); if (!settings.homes.includes(h)) return; a.data = d; a.good = Date.now(); a.error = ''; a.failed = 0; } catch (e) { if (!a.error) console.error('Other home:', e.message); a.error = e instanceof Refused ? e.message : 'No answer. Is Tailscale connected in both homes?'; a.failed ||= Date.now(); } finally { a.busy = false; }
    // Quiet while this home itself has no internet: then the other home is not the problem.
    if (quality.online !== false) once('home-' + h.id, !!a.failed && Date.now() - a.failed > (QUICK ? 900 : 300000), () => alertUser('home', clean(h.name) + ' is not answering', 'Its internet, its power, or the Tailscale connection may be down.'), () => alertUser('home', clean(h.name) + ' is answering again', clock()));
    once('homenet-' + h.id, a.data?.online === false && !a.error, () => alertUser('home', clean(h.name) + ': internet is down', 'The other home still answers, but has no internet.'), () => alertUser('home', clean(h.name) + ': internet is back', clock()));
  }));
}
const homesNow = () => ({ list: settings.homes.map(h => { const a = far[h.id]; return { id: h.id, name: h.name, address: h.address, error: a?.error || (a?.data ? '' : 'Asking the other home…'), good: a?.good || null, data: a?.data || null }; }), share: { on: settings.share.on, name: settings.share.name, port: settings.share.port, key: !!logins['@share'], error: shareError, addresses: Object.values(os.networkInterfaces()).flat().filter(i => i?.family === 'IPv4' && (isTail(i.address) || homeAddress(i.address)) && !i.internal).map(i => ({ ip: i.address, tail: isTail(i.address) })) } });
async function changeHomes(b) {
  if (b.action === 'share') {
    const port = Number(b.port || settings.share.port); if (!Number.isInteger(port) || port < 1024 || port > 65535 || [PORT, 48099, 8123].includes(port)) throw new Refused('Choose a port from 1024 to 65535, such as 48100.'); if (!canSave) throw new Refused('The key can’t be saved safely on this computer.');
    if (b.on && !logins['@share']) { delete secrets['@share']; await saveLogin('@share', '', crypto.randomBytes(32).toString('base64url')); } settings.share = { on: !!b.on, name: text40(b.name) || settings.share.name || 'My home', port }; saveSettings(); openShare(); return b.on ? { key: await keyOf('@share') } : {};
  }
  if (b.action === 'key') { if (!logins['@share']) throw new Refused('Turn on sharing first.'); return { key: await keyOf('@share') }; }
  if (b.action === 'newkey') { delete secrets['@share']; await saveLogin('@share', '', crypto.randomBytes(32).toString('base64url')); return { key: await keyOf('@share') }; }
  if (b.action === 'add') {
    const address = plainAddress(b.address), key = String(b.key || '').trim(); if (!homeAddress(address) && !isTail(address)) throw new Refused('Enter the Tailscale address of the other home, such as 100.101.102.103.'); if (!/^[\w-]{43}$/.test(key)) throw new Refused('The key has 43 letters and numbers. Copy it completely.'); if (settings.homes.length >= 6) throw new Refused('6 homes is the most this app can show.'); if (settings.homes.some(h => h.address === address)) throw new Refused('This home is already here.');
    let d; try { d = plainHome(await askHome(address, key)); } catch (e) { if (e instanceof Refused) throw e; throw new Refused('Nothing answered at this address. Check that sharing is on in the other home and that Tailscale is connected in both homes.'); }
    const h = { id: 'home_' + crypto.randomBytes(4).toString('hex'), name: text40(b.name) || d.name || 'Other home', address }; await saveLogin('@' + h.id, '', key); settings.homes.push(h); far[h.id] = { t: Date.now(), data: d, good: Date.now(), error: '' }; saveSettings(); return { id: h.id };
  }
  const h = settings.homes.find(x => x.id === b.id); if (!h) throw new Refused('Unknown home.'); if (b.action === 'edit') { h.name = text40(b.name) || h.name; saveSettings(); return {}; }
  if (b.action === 'remove') { settings.homes = settings.homes.filter(x => x !== h); delete far[h.id]; delete logins['@' + h.id]; delete secrets['@' + h.id]; delete told['home-' + h.id]; delete told['homenet-' + h.id]; store('logins.json', logins); saveSettings(); return {}; } throw new Refused('Bad request.');
}

// ---------- full access: Cudy and Netlink ----------
// Off until you turn it on. These routers do not put an old setting back by themselves, so every change is read back,
// and My Network keeps the old value for "Put back".
const FULL = ['openwrt', 'cudy', 'netlink'], ownChange = {};
const fullTurn = async (k, job) => { const s = setupOf(k); try { return await inTurn(s, () => job(s)); } catch (e) { if (e instanceof LoggedOut) throw new Refused(router(k).kind === 'netlink' ? 'The router ended the login. Type its code again on the Dashboard, then try once more.' : 'The router ended the login. Try again in a minute.'); throw e; } };
async function readBack(check, steps = [1500, 3000, 5000, 8000, 12000]) { for (const ms of steps) { await later2(ms); if (await check().catch(() => false)) return true; } return false; }
// ---- Cudy: fills in the router's own forms, as its page does
async function cudyPage(s, p, soft) { const r = await cudyFetch(s, LUCI + 'admin/' + p); if (isLogin(r) || (r.status >= 300 && r.status < 400 && /login|luci\/?$/i.test(r.to || ''))) throw new LoggedOut(); if (r.status !== 200) { if (soft) return ''; throw new Refused('This Cudy has no such page.'); } return r.html; }
function cbiForm(html) {
  const h = /<form\b[^>]*\bname="cbi"[^>]*>/i.exec(html || ''); if (!h) return null; const end = html.indexOf('</form>', h.index), body = html.slice(h.index, end < 0 ? undefined : end), fields = new Map(), options = {}, buttons = [], needs = {};
  for (const m of body.matchAll(/<(input|select|textarea|button)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/gi)) {
    const tagName = m[1].toLowerCase(), a = ' ' + m[2], name = attrOf(a, 'name'), type = (attrOf(a, 'type') || '').toLowerCase(); if (!name) continue;
    if (tagName === 'button' || type === 'submit') { buttons.push(name); continue; } if (['button', 'file', 'image'].includes(type) || (['checkbox', 'radio'].includes(type) && !/\schecked\b/i.test(a))) continue;
    if (tagName === 'select') { const all = [...(m[3] || '').matchAll(/<option\b([^>]*)>/gi)].map(o => ({ v: attrOf(' ' + o[1], 'value') ?? '', on: /\bselected\b/i.test(o[1]) })); if (/\.select$/.test(attrOf(a, 'id') || '') && fields.has(name)) continue; options[name] = all.map(o => o.v); fields.set(name, (all.find(o => o.on) || all[0])?.v ?? ''); } else fields.set(name, tagName === 'textarea' ? text(m[3] || '') : attrOf(a, 'value') ?? '');
  }
  for (const m of html.matchAll(/cbi_d_add\("([^"]+)",\s*(\{[^}]*\})/g)) try { (needs[m[1]] ??= []).push(JSON.parse(m[2])); } catch {}
  return { action: attrOf(h[0], 'action') || '', fields, options, buttons, needs };
}
// Fields that the router's page hides for the chosen settings are left out, exactly as in a browser.
function shownFields(f, over = {}) {
  const m = new Map(f.fields); for (const [n, v] of Object.entries(over)) { if (!m.has(n)) throw new Refused('This Cudy page is different from the one this app knows, so nothing was changed.'); m.set(n, String(v)); }
  for (let again = true; again;) { again = false; for (const n of [...m.keys()]) { if (!n.startsWith('cbid.')) continue; const rule = f.needs['cbi-' + n.slice(5).replace(/\./g, '-')]; if (rule && !rule.some(r => Object.entries(r).every(([x, v]) => String(v).startsWith('!') || m.get(x) === v))) { m.delete(n); m.delete('cbi.cbe.' + n.slice(5)); again = true; } } } return m;
}
async function cudyPost(s, from, f, over, button, extra = {}) {
  const inside = p => { try { const u = new URL(p, s.base + LUCI + 'admin/'); return u.origin === new URL(s.base).origin && u.pathname.startsWith(LUCI) ? u.pathname + u.search : ''; } catch { return ''; } }, m = shownFields(f, over); m.set('timeclock', String(Math.floor(Date.now() / 1000))); if (button) m.set(button, ''); for (const [n, v] of Object.entries(extra)) m.set(n, v);
  const head = { Referer: s.base + LUCI + 'admin/' + from, Origin: s.base }; let r = await cudyFetch(s, inside(f.action) || LUCI + 'admin/' + from, { method: 'POST', headers: head, body: new URLSearchParams([...m]) });
  for (let i = 0; i < 4 && [301, 302, 303, 307].includes(r.status); i++) { const to = inside(r.to || ''); if (!to) break; r = await cudyFetch(s, to, { headers: head }); } if (isLogin(r)) throw new LoggedOut(); if (r.status >= 400) throw new Refused('The router did not accept this.');
  const why = /class="[^"]*alert-danger[^"]*cbi[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(r.html); if (why) throw new Refused('The router answered: ' + text(why[1]).slice(0, 160));
  const go = /\$\.post\(\s*['"]([^'"]*servicectl\/restart\/[^'"]*)['"]\s*,\s*\{\s*token:\s*['"]([^'"]+)/.exec(r.html);
  if (go && inside(go[1])) { await cudyFetch(s, inside(go[1]), { method: 'POST', headers: head, body: new URLSearchParams({ token: go[2] }) }).catch(() => {}); for (let i = 0; i < 20; i++) { await later2(1500); const x = await cudyFetch(s, LUCI + 'admin/servicectl/status').catch(() => null); if (x && /finish/i.test(x.html)) break; } } return r.html;
}
// Rows of its tables: read by heading, because the cells can hold plain text or a field.
function cudyRows(html, config) {
  const heads = [...(/<thead[\s\S]*?<\/thead>/i.exec(html || '')?.[0] || '').matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(m => text(m[1])), out = [];
  for (const [row] of (html || '').matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) { const id = new RegExp('cbi\\.rts\\.' + config + '\\.(\\w+)').exec(row)?.[1] || new RegExp('cbid\\.' + config + '\\.(\\w+)\\.').exec(row)?.[1]; if (!id) continue;
    const c = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => { const i = [...m[1].matchAll(/<input\b[^>]*>/gi)].find(x => /^cbid\./.test(attrOf(x[0], 'name') || '')), o = /<option\b[^>]*\bselected\b[^>]*>([^<]*)/i.exec(m[1]); return i ? attrOf(i[0], 'value') || '' : o ? text(o[1]) : text(m[1]); }), get = re => c[heads.findIndex(h => re.test(h))] || ''; out.push({ id, get, del: row.includes('cbi.rts.' + config + '.' + id) }); } return out;
}
async function cudySetup(s) {
  const get = p => cudyPage(s, p, true), combo = await get('network/wireless/config/combo'), one = /name="cbid\.wireless\.smart\.connect"[^>]*value="1"/.test(combo), wp = 'network/wireless/config/' + (one ? 'combine' : 'uncombine'), wf = cbiForm(await get(wp)), gf = cbiForm(await get('network/wireless/guest')), fw = await get('network/forwards'), ar = await get('network/arpbind'), dn = cbiForm(await get('network/dns')), up = cbiForm(await get('network/upnp')), sec = cbiForm(await get('network/firewall')), lan = cbiForm(await get('network/lan/config'));
  const bandOf = n => ({ 0: '2.4 GHz', 1: '5 GHz', 2: '6 GHz' })[/^wlan(\d)/.exec(n)?.[1]] || 'Both bands', nets = (f, guest) => [...(f?.fields.keys() || [])].map(n => /^cbid\.wireless\.(wlan\d*)\.ssid$/.exec(n)?.[1]).filter(Boolean).map(id => { const v = x => f.fields.get(`cbid.wireless.${id}.${x}`); return { id, was: v('ssid'), name: v('ssid'), band: id === 'wlan' ? 'Both bands' : bandOf(id), open: v('encryption') === 'none', company: false, on: v('disabled') !== '1', guest, canOff: v('disabled') != null }; });
  const radios = [...(wf?.fields.keys() || [])].map(n => /^cbid\.wireless\.(?:(wlan\d+)\.channel|wlan\.(wlan\d+)_channel)$/.exec(n)).filter(Boolean).map(m => { const id = m[1] || m[2], pre = m[1] ? `cbid.wireless.${id}.channel` : `cbid.wireless.wlan.${id}_channel`, shown = ['', '2', '3', '4'].map(x => pre + x).filter(n => wf.fields.has(n)), adv = `cbid.wireless.${m[1] || 'wlan'}.advanced`, live = [...shownFields(wf, wf.fields.has(adv) ? { [adv]: 1 } : {}).keys()].filter(n => shown.includes(n)), at = live[0] || shown[0]; return { id, band: bandOf(id), channel: wf.fields.get(at) === '0' ? 'auto' : wf.fields.get(at), on: true, locked: false, channels: (wf.options[at] || []).filter(v => v !== '0'), at, shown, adv }; });
  const ip = lan?.fields.get('cbid.network.lan.ipaddr'), mask = lan?.fields.get('cbid.network.lan.netmask'), bits = net.isIPv4(mask || '') ? Math.round(32 - Math.log2(2 ** 32 - num4(mask))) : 24, dk = [...(dn?.fields.keys() || [])].find(n => /\._dns$/.test(n)), dv = x => dn?.fields.get(dk + x) || '', uk = [...(up?.fields.keys() || [])].find(n => /^cbid\.upnpd\..*\.enabled$/.test(n)), sk = x => [...(sec?.fields.keys() || [])].find(n => n.startsWith('cbid.firewall.') && n.endsWith('.' + x));
  const forwards = cudyRows(fw, 'firewall').map(r => ({ id: r.id, name: r.get(/^name/i), proto: r.get(/protocol/i), port: r.get(/external.*port/i), to: r.get(/internal.*(ip|address)/i), toPort: r.get(/internal.*port/i), on: true, fixedOn: true, del: r.del })).map(x => ({ ...x, was: [x.name, x.port, x.to].join('|') })), fixed = cudyRows(ar, 'arpbind').map(r => ({ id: r.id, name: r.get(/comment|name|description/i), mac: upMac(r.get(/mac/i)) || r.get(/mac/i), ip: r.get(/\bip\b/i), del: r.del })).map(x => ({ ...x, was: [x.mac, x.ip].join('|') }));
  const switches = [uk && { id: 'upnp', name: 'UPnP', text: 'Lets games and apps open ports by themselves. Safer when off.', on: up.fields.get(uk) === '1' }, sk('spi') && { id: 'spi', name: 'Firewall (SPI)', text: 'Keep it on. It blocks unknown traffic from the internet.', on: sec.fields.get(sk('spi')) === '1', warn: 'Turning this off makes your home easier to attack.' }, sk('dos') && { id: 'dos', name: 'Attack protection (DoS)', text: 'Blocks floods of traffic.', on: sec.fields.get(sk('dos')) === '1' }, sk('ping') && { id: 'ping', name: 'Answer to ping from the internet', text: 'Safer when off.', on: sec.fields.get(sk('ping')) === '1' }].filter(Boolean);
  if (!wf && !fw && !sec) throw new Refused('This Cudy did not show its settings. Its firmware may have other pages.');
  return { form: { wp, wf, gf, dn, dk, up, uk, sec, sk }, out: { lan: ip ? ip + '/' + bits : '', routes: true, wanZone: true, noGuestMake: true, radios, wifi: [...nets(wf, false), ...nets(gf, true)], forwards, fixed, dns: dk && dv('') === 'manual' ? [dv('1'), dv('2')].filter(Boolean) : [], dnsMode: dk ? dv('') : '', dnsOk: !!dk, dnsMost: 2, rules: [], switches } };
}
async function cudyChange(k, s, c) {
  const { form: f, out: now } = await cudySetup(s), again = async () => (await cudySetup(s)).out, find = (l, what) => { const x = l.find(y => y.id === c.id && (c.was == null || y.was === c.was)) || (c.was != null && l.find(y => y.was === c.was)); if (!x) throw new Refused('This ' + what + ' changed on the router in the meantime. Open the settings again.'); return x; };
  const wifiPost = (x, over) => cudyPost(s, x.guest ? 'network/wireless/guest' : f.wp, x.guest ? f.gf : f.wf, Object.fromEntries(Object.entries(over).map(([n, v]) => [`cbid.wireless.${x.id}.${n}`, v])), 'cbi.apply'), same = (l, x) => l.wifi.find(y => y.id === x.id), ownHere = x => active[k]?.data?.devices.some(d => ownMacs().includes(d.mac) && /wi-?fi|2\.4G|5G|6G/i.test(d.link)); let title, from = '', to = '', undo = null, check;
  const lone = () => { const ip = String(c.ip ?? '').trim(), [a, m] = now.lan.split('/'), size = 2 ** (32 - m); if (!net.isIPv4(ip) || !now.lan || Math.floor(num4(ip) / size) !== Math.floor(num4(a) / size) || ip === a || num4(ip) % size === 0 || num4(ip) % size === size - 1) throw new Refused('Enter an address inside this router’s own network' + (now.lan ? ' (' + now.lan + ').' : '.')); return ip; };
  // A new row: the router first makes an empty one, then its form is filled in and saved.
  const addRow = async (page, config, button, values) => { const list = cbiForm(await cudyPage(s, page)); if (!list?.buttons.includes(button)) throw new Refused('This Cudy page is different from the one this app knows, so nothing was changed.'); const fresh = cbiForm(await cudyPost(s, page, list, {}, button)), id = [...(fresh?.fields.keys() || [])].map(n => new RegExp('^cbid\\.' + config + '\\.(\\w+)\\.').exec(n)?.[1]).filter(Boolean).at(-1); if (!id) throw new Refused('The router did not open an empty line, so nothing was changed.'); await cudyPost(s, page, fresh, Object.fromEntries(Object.entries(values).map(([n, v]) => [`cbid.${config}.${id}.${n}`, v])), 'cbi.apply'); };
  const dropRow = async (page, config, x) => { if (!x.del) throw new Refused('The router shows no delete button for this line.'); await cudyPost(s, page, cbiForm(await cudyPage(s, page)), {}, `cbi.rts.${config}.${x.id}`); const left = cbiForm(await cudyPage(s, page)); if (left?.buttons.includes('cbi.apply')) await cudyPost(s, page, left, {}, 'cbi.apply'); };
  switch (c.what) {
    case 'ssid': { const x = find(now.wifi, 'Wi-Fi'), n = wifiName(c.value); if (!x.on) throw new Refused('Turn this Wi-Fi on first.'); title = 'Wi-Fi name, ' + x.band + (x.guest ? ' guests' : ''); from = x.name; to = n; if (from === to) break; await wifiPost(x, { ssid: n }); undo = { what: 'ssid', id: x.id, was: n, value: x.name }; check = async () => same(await again(), x)?.name === n; break; }
    case 'key': { const x = find(now.wifi, 'Wi-Fi'), p = wifiKey(c.value); if (!x.on) throw new Refused('Turn this Wi-Fi on first.'); title = 'Wi-Fi password, ' + x.name; from = x.open ? 'none' : 'hidden'; to = 'changed'; const v = { key: p, ...(x.open && { encryption: 'psk2' }) }; await wifiPost(x, v); check = async () => { const z = (await cudySetup(s)).form, q = x.guest ? z.gf : z.wf; return q?.fields.get(`cbid.wireless.${x.id}.key`) === p; }; break; }
    case 'wifi': { const x = find(now.wifi, 'Wi-Fi'), on = !!c.on; if (!x.canOff) throw new Refused('This Wi-Fi has no switch here.'); if (!on && !x.guest && ownHere(x)) throw new Refused('My Network itself may use this Wi-Fi. Turning it off could cut it off for good.'); title = (x.guest ? 'Guest Wi-Fi, ' : 'Wi-Fi, ') + x.band; from = x.on ? 'on' : 'off'; to = on ? 'on' : 'off'; if (from === to) break; await wifiPost(x, { disabled: on ? 0 : 1 }); undo = { what: 'wifi', id: x.id, on: !on }; check = async () => same(await again(), x)?.on === on; break; }
    case 'channel': { const x = now.radios.find(r => r.id === c.id), v = String(c.value), raw = v === 'auto' ? '0' : v; if (!x || (v !== 'auto' && !x.channels.includes(v))) throw new Refused('This channel is not available here.'); title = 'Channel, ' + x.band; from = x.channel; to = v; if (from === to) break; await cudyPost(s, f.wp, f.wf, { ...(f.wf.fields.has(x.adv) && { [x.adv]: 1 }), ...Object.fromEntries(x.shown.filter(n => f.wf.options[n]?.includes(raw)).map(n => [n, raw])) }, 'cbi.apply'); undo = { what: 'channel', id: x.id, value: x.channel }; check = async () => (await again()).radios.find(r => r.id === x.id)?.channel === v; break; }
    case 'forwardAdd': { const proto = { tcp: 'tcp', udp: 'udp', both: 'tcp udp' }[c.proto]; if (!proto) throw new Refused('Choose TCP, UDP or both.'); const port = portOf(c.port), ip = lone(), inner = c.toPort ? portOf(c.toPort) : port, name = text40(c.name).replace(/[^\w -]/g, '').slice(0, 24).trim() || 'Port ' + port; if (now.forwards.some(x => x.port === port)) throw new Refused('This port is already forwarded.'); title = 'Port forward ' + name; from = 'none'; to = `port ${port} to ${ip}:${inner}`; await addRow('network/forwards', 'firewall', 'cbi.cts.firewall.redirect.', { name, proto, src_dport: port, dest_ip: ip, dest_port: inner }); const hit = l => l.forwards.find(x => x.port === port && x.to === ip); undo = { what: 'forwardDel', was: [name, port, ip].join('|') }; check = async () => !!hit(await again()); break; }
    case 'forwardDel': { const x = find(now.forwards, 'port forward'); title = 'Port forward ' + (x.name || x.port); from = `port ${x.port} to ${x.to}`; to = 'removed'; await dropRow('network/forwards', 'firewall', x); undo = { what: 'forwardAdd', name: x.name, port: x.port, proto: /udp/i.test(x.proto) ? /tcp/i.test(x.proto) ? 'both' : 'udp' : 'tcp', ip: x.to, toPort: x.toPort }; check = async () => !(await again()).forwards.some(y => y.was === x.was); break; }
    case 'fixedAdd': { const mac = String(c.mac || '').trim().toUpperCase().replace(/-/g, ':'), ip = lone(), name = String(c.name || '').replace(/[^\w -]/g, '').slice(0, 24).trim(); if (!isMac(mac)) throw new Refused('Choose a device.'); if (now.fixed.some(x => x.ip === ip || x.mac === mac)) throw new Refused('This device or address is already in the list.'); title = 'Fixed address ' + (name || mac); from = 'none'; to = ip; await addRow('network/arpbind', 'arpbind', 'cbi.cts.arpbind.arpbind.', { ipaddr: ip, macaddr: mac, ...(name && { comment: name }) }); undo = { what: 'fixedDel', was: [mac, ip].join('|') }; check = async () => (await again()).fixed.some(x => x.mac === mac && x.ip === ip); break; }
    case 'fixedDel': { const x = find(now.fixed, 'address'); title = 'Fixed address ' + (x.name || x.mac); from = x.ip; to = 'removed'; await dropRow('network/arpbind', 'arpbind', x); undo = { what: 'fixedAdd', mac: x.mac, ip: x.ip, name: x.name }; check = async () => !(await again()).fixed.some(y => y.was === x.was); break; }
    case 'dns': { const list = [...new Set((Array.isArray(c.value) ? c.value : []).map(x => String(x).trim()).filter(Boolean))]; if (!f.dk) throw new Refused('This router has no DNS settings here.'); if (list.length > 2 || list.some(x => !net.isIPv4(x))) throw new Refused('Enter one or two addresses, such as 1.1.1.1.'); title = 'DNS servers'; from = now.dnsMode === 'dot' ? 'DNS over TLS' : now.dns.join(', ') || 'from the provider'; to = list.join(', ') || 'from the provider'; if (from === to) break; await cudyPost(s, 'network/dns', f.dn, { [f.dk]: list.length ? 'manual' : 'auto', ...(list.length && { [f.dk + '1']: list[0], [f.dk + '2']: list[1] || '' }) }, 'cbi.apply'); undo = now.dnsMode === 'dot' ? null : { what: 'dns', value: now.dns }; check = async () => { const z = await again(); return z.dns.join() === list.join() && z.dnsMode === (list.length ? 'manual' : 'auto'); }; break; }
    case 'switch': { const x = now.switches.find(y => y.id === c.id), on = !!c.on; if (!x) throw new Refused('Unknown setting.'); title = x.name; from = x.on ? 'on' : 'off'; to = on ? 'on' : 'off'; if (from === to) break; if (x.id === 'upnp') await cudyPost(s, 'network/upnp', f.up, { [f.uk]: on ? 1 : 0 }, '', { 'cbi.toggle': '1' }); else await cudyPost(s, 'network/firewall', f.sec, { [f.sk(x.id)]: on ? 1 : 0 }, 'cbi.apply'); undo = { what: 'switch', id: x.id, on: !on }; check = async () => (await again()).switches.find(y => y.id === x.id)?.on === on; break; }
    default: throw new Refused('This can’t be changed here on a Cudy.');
  }
  return { title, from, to, undo, check };
}
// ---- Netlink
const REMOTE = { telnet: 'Telnet', ftp: 'FTP', web: 'Web page', https: 'Secure web page', ssh: 'SSH', tftp: 'TFTP' };
function sacForm(html) {      // its boxes are filled in by a script, so both are read
  const tags = [...html.matchAll(/<input\b[^>]*>/gi)].map(m => m[0]), out = {}, say = (n, how) => [...html.matchAll(new RegExp('\\b' + n + '\\.' + how + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|(\\w+))', 'g'))].at(-1), said = (n, how) => { const m = say(n, how); return m ? m[1] ?? m[2] ?? m[3] : null; };
  for (const t of tags) { const n = attrOf(t, 'name'), type = (attrOf(t, 'type') || '').toLowerCase(); if (!/^[lw]_\w+$/.test(n || '') || n === 'l_icmp') continue; if (type === 'checkbox') { const v = said(n, 'checked'); out[n] = { box: true, on: v != null ? /^(true|1)$/.test(v) : /\schecked\b/i.test(t) }; } else out[n] = { v: said(n, 'value') ?? attrOf(t, 'value') ?? '' }; } return out;
}
// Addresses, DNS, Dynamic DNS, blocking and the restart plan. What this model does not show stays null.
const planAt = p => (p.hour === '0' && p.minute === '0' ? ['04', '00'] : [p.hour.padStart(2, '0'), p.minute.padStart(2, '0')]), PROTO = { 0: 'TCP/UDP', 1: 'TCP', 2: 'UDP' }, rowOf = r => Object.fromEntries(r.kv), hguRows = html => hguFilter(html).rules, wholeRow = r => 'd' + [['name', r.name], ...r.kv].map(([n, v]) => packed(n) + packed(v)).join('') + 'e', boxOfPage = (html, n) => attrOf([...html.matchAll(/<input\b[^>]*>/gi)].map(m => m[0]).find(t => attrOf(t, 'name') === n) || '', 'value') ?? '';
const PLAIN = /^[a-zA-Z0-9%@.,~+=_*&()[\]:]+$/, DDNS = { noip: ['No-IP', 'noipusername', 'noippassword'], dyndns: ['DynDNS', 'dynusername', 'dynpassword'], tzo: ['TZO', 'tzoemail', 'tzokey'], oray: ['Oray', 'orayusername', 'oraypassword'], gnudip: ['GnuDIP', 'gnudipusername', 'gnudippassword'] };
// The form for the home network, with the values it shows. Null when it is not understood: a half-filled form could cut everybody off.
function hguDhcp(html) {
  const last = html.slice(html.lastIndexOf('<script')), v = n => boxOfPage(html, n), at = re => (re.exec(last) || [])[1], mode = at(/ipv4landnsmode\.value\s*=\s*"?([012])/), lease = at(/lease_time\s*=\s*(\d+)/), same = at(/ipMaskMode\.selectedIndex\s*=\s*([01])/) ?? '0', form = { uIp: v('uIp'), uMask: v('uMask'), uDhcpType: at(/uDhcpType\[(\d)\]\.checked\s*=\s*true/), dhcpRangeStart: v('dhcpRangeStart'), dhcpRangeEnd: v('dhcpRangeEnd'), ipMaskMode: same, ...(same === '1' && { ipMask: v('ipMask') }), ulTime: lease, ipv4landnsmode: mode };
  if (form.uDhcpType !== '1' || !mode || !['60', '3600', '86400', '604800'].includes(lease) || ['uIp', 'uMask', 'dhcpRangeStart', 'dhcpRangeEnd'].some(n => !net.isIPv4(form[n]))) return null;
  return { form, mode, dns: mode === '1' ? [...new Set([v('Ipv4Dns1'), v('Ipv4Dns2')].filter(x => net.isIPv4(x)))] : [], lan: form.uIp + '/' + Math.round(32 - Math.log2(2 ** 32 - num4(form.uMask))) };
}
async function netlinkMore(s) {
  const get = (p, mark) => hguPage(s, p, mark).catch(e => { if (e instanceof LoggedOut) return ''; throw e; }), x = {};
  const dh = await get('net_dhcpd.asp', /formDhcpServer/); x.dhcp = dh ? hguDhcp(dh) : null;
  const fx = await get('net_mopreipaddr.asp', /formMacAddrBase/); x.fixed = fx ? hguRows(fx).map(rowOf).filter(r => r.macAddr_Dhcp) : null;
  const dd = await get('app_ddns_show.asp', /formDDNS/); x.ddns = dd ? { on: /ddnsEnable\s*=\s*true/.test(dd), rows: hguRows(dd) } : null;
  const fc = await get('secu_portfilter_cfg.asp', /formPortFilter/), bl = fc && await get('secu_portfilter_blk.asp', /formPortFilterBlack/); x.ips = bl ? { on: /ipfilterEnable\s*=\s*true/.test(fc), white: /whtflag\s*=\s*true/.test(fc), rows: hguRows(bl).map(rowOf) } : null;
  const ur = await get('secu_urlfilter_cfg.asp', /formURL/); x.sites = ur ? { on: /urlfilterEnble\s*=\s*true/.test(ur), white: !/urlFilterMode\s*=\s*false/.test(ur), rows: hguRows(ur).map(rowOf) } : null;
  const sc = await get('sys_schedule.asp', /formSysSchedule/), n = k => (new RegExp('var ' + k + '\\s*=\\s*(\\d+)').exec(sc) || [])[1]; x.plan = sc && n('_day') != null ? { day: +n('_day'), hour: n('_hour') || '0', minute: n('_minute') || '0' } : null; return x;
}
// Fills in the router's Wi-Fi password form with what it shows, and only the password is new.
function hguKeyForm(html, i, key) {
  const v = n => { const m = [...html.matchAll(new RegExp('\\b_' + n + "\\[0\\]\\s*=\\s*(?:'((?:[^'\\\\]|\\\\.)*)'|(\\d+))", 'g'))].at(-1); return m ? m[1]?.replace(/\\(.)/g, '$1') ?? m[2] : null; }, how = v('encrypt'), n11 = v('wlan_isNmode') === '1', bits = (x, n) => !!(Number(x) & n), out = {};
  if (boxOfPage(html, 'wlan_idx') !== String(i)) throw new Refused('The router opened another Wi-Fi than the one you chose, so nothing was changed.');
  if (!['2', '4', '6'].includes(how) || v('wpaAuth') !== '2' || v('enable1X') !== '0' || v('wpaPSKFormat') !== '0' || ['wpaGroupRekeyTime', 'uCipher', 'wpa2uCipher', 'wepAuth', 'wepLen', 'wepKeyFormat', 'dotIEEE80211W', 'sha256', 'rsPort', 'rsIpAddr', 'rsPassword'].some(n => v(n) == null)) throw new Refused('This Wi-Fi is protected in a way this app does not know, so nothing was changed. Use the router’s own page.');
  const a1 = bits(v('uCipher'), 1) && !(how === '4' && n11), a2 = bits(v('uCipher'), 2) && !(how === '2' && n11), b1 = bits(v('wpa2uCipher'), 1) && !(how !== '6' && n11), b2 = bits(v('wpa2uCipher'), 2);
  if ((how !== '4' && !a1 && !a2) || (how !== '2' && !b1 && !b2)) throw new Refused('The router does not show how this Wi-Fi is protected, so nothing was changed.');
  const long = Number(v('wepLen')) || 1, hex = Number(v('wepKeyFormat')) + 1;
  Object.assign(out, { wlanDisabled: 'OFF', isNmode: v('wlan_isNmode') || '0', wpaSSID: '0', security_method: how, auth_type: ['open', 'shared', 'both'][+v('wepAuth')] || 'both', wepEnabled: 'ON', length0: String(long), format0: String(hex), key0: '*'.repeat(long === 1 ? (hex === 1 ? 5 : 10) : hex === 1 ? 13 : 26), wpaAuth: 'psk', dotIEEE80211W: v('dotIEEE80211W'), sha256: v('sha256'), ...(a1 && { ciphersuite_t: '1' }), ...(a2 && { ciphersuite_a: '1' }), ...(b1 && { wpa2ciphersuite_t: '1' }), ...(b2 && { wpa2ciphersuite_a: '1' }), gk_rekey: v('wpaGroupRekeyTime'), pskFormat: '0', pskValue: key, wapiPskFormat: '0', wapiPskValue: '', wepKeyLen: long === 1 ? 'wep64' : 'wep128', radiusIP: v('rsIpAddr'), radiusPort: v('rsPort'), radiusPass: v('rsPassword'), wapiASIP: '0.0.0.0', wlan_idx: String(i), 'submit-url': '/admin/wlwpa.asp', save: 'Apply Changes', csrftoken: hguToken(html) });
  return { form: out, now: v('wpaPSK') };
}
async function netlinkSetup(s) {
  const nets = hguNets(await hguPage(s, 'status_wlan_info_11n.asp', /RSSI/)), a = s.audit = await hguAudit(s), nat = await hguPage(s, 'app_nat_vrtsvr_cfg.asp', /formVrtsrv/).catch(() => ''), acc = await hguPage(s, 'rmtacc.asp', /formSAC/).catch(() => ''), sac = acc && sacForm(acc), more = await netlinkMore(s), CH = { '2.4 GHz': ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13'], '5 GHz': ['36', '40', '44', '48', '149', '153', '157', '161'] };
  const raw = nat ? hguFilter(nat).rules : [], forwards = raw.map((r, i) => { const x = Object.fromEntries(r.kv), port = x.wanStartPort === x.wanEndPort ? String(x.wanStartPort ?? '') : x.wanStartPort + '-' + x.wanEndPort; return { id: String(i), name: String(x.svrName || ''), proto: PROTO[x.protoType] || '', port, to: String(x.serverIp || ''), toPort: String(x.lanPort ?? ''), on: +x.enable === 1, fixedOn: true, del: true, was: [x.svrName, x.protoType, port, x.serverIp, x.lanPort].join('|') }; });
  const switches = [a.low != null && { id: 'level', name: 'Firewall on High', text: 'Safer. Low lets more traffic through. High can stop some games or video calls.', on: !a.low }, a.dosOff != null && { id: 'dos', name: 'Attack protection (DoS)', text: 'Blocks floods of traffic.', on: !a.dosOff }, a.upnp != null && { id: 'upnp', name: 'UPnP', text: 'Lets games and apps open ports by themselves. Safer when off.', on: a.upnp }, a.dmz && { id: 'dmz', name: 'DMZ', text: 'One device is completely open to the internet. It can only be turned off here.', on: true, only: false },
    ...(sac ? Object.keys(REMOTE).filter(x => sac['w_' + x]?.on).map(x => ({ id: 'w_' + x, name: 'Open to the internet: ' + REMOTE[x], text: 'It can only be turned off here.', on: true, only: false, warn: 'Some providers use this to help you from outside. Ask yours if you are not sure. Your own access at home stays.' })) : []),
    more.plan && { id: 'plan', name: 'Restart by itself', text: more.plan.day ? 'The router restarts at ' + more.plan.hour.padStart(2, '0') + ':' + more.plan.minute.padStart(2, '0') + ' by its own clock, ' + (more.plan.day === 254 ? 'every day' : 'on some days') + '. Its login ends each time.' : 'On: the router restarts every day at ' + planAt(more.plan).join(':') + ' by its own clock. Its login ends each time.', on: !!more.plan.day },
    more.ddns?.rows.length && { id: 'ddns', name: 'Dynamic DNS', text: 'Keeps your Dynamic DNS name pointed at your home.', on: more.ddns.on }, more.ips && !more.ips.white && (more.ips.on || more.ips.rows.length) && { id: 'ips', name: 'Block by address', text: 'Uses the list of blocked addresses below.', on: more.ips.on }, more.sites && !more.sites.white && (more.sites.on || more.sites.rows.length) && { id: 'sites', name: 'Block websites', text: 'Uses the list of blocked websites below.', on: more.sites.on }].filter(Boolean);
  return { raw, sac, acc, more, out: { lan: more.dhcp?.lan || '', routes: true, wanZone: !!nat && !!more.dhcp, noAdd: 'New port forwards are made on the router’s own page: Application, NAT.', noFixed: !more.fixed || !more.dhcp, radios: nets.map(n => ({ id: String(n.i), band: n.band, channel: String(n.channel), on: n.on, locked: !n.on, why: 'Turn this Wi-Fi on first', channels: CH[n.band] || [] })), wifi: nets.map(n => ({ id: String(n.i), was: n.name, name: n.name, band: n.band, open: false, company: !n.on, on: n.on, guest: false, canOff: true })), forwards, fixed: (more.fixed || []).map((r, i) => { const mac = upMac(r.macAddr_Dhcp), name = nameOf(mac); return { id: String(i), name: name === 'Unknown device' ? '' : name, mac, ip: String(r.ipAddr_Dhcp || ''), was: mac + '|' + r.ipAddr_Dhcp }; }), dns: more.dhcp?.dns || [], dnsOk: !!more.dhcp, dnsMost: 2, rules: [], switches,
    ddns: more.ddns && { list: more.ddns.rows.map(rowOf).map(r => ({ host: String(r.hostname || ''), user: String(r.username || ''), service: DDNS[r.provider]?.[0] || String(r.provider || ''), was: r.provider + '|' + r.hostname })), services: Object.entries(DDNS).map(([id, x]) => [id, x[0]]) },
    ips: more.ips && { on: more.ips.on, white: more.ips.white, list: more.ips.rows.map(r => { const p = r.dportStart && r.dportStart !== '0' && r.dportStart !== 0 ? r.dportStart + (r.dportEnd && r.dportEnd !== r.dportStart ? '-' + r.dportEnd : '') : ''; return { text: (r.sipStart || 'All devices') + (r.sipEnd && r.sipEnd !== r.sipStart ? ' to ' + r.sipEnd : ''), port: String(p), was: String(r.filterName || '') }; }) }, sites: more.sites && { on: more.sites.on, white: more.sites.white, list: more.sites.rows.map(r => String(r.url || '')) } } };
}
async function netlinkChange(k, s, c) {
  const own = ownMacs().some(m => s.mid?.wifi.has(m)) || (active[k]?.data?.devices || []).some(d => ownMacs().includes(d.mac) && /wi-?fi/i.test(d.link || '')), notOwn = why => { if (own) throw new Refused('My Network itself uses this router’s Wi-Fi. ' + why); }, gone = () => new Refused('This changed on the router in the meantime. Open the settings again.');
  const { raw, sac, acc, more, out: now } = await netlinkSetup(s); let title, from = '', to = '', undo = null, check; const wifiSend = async (i, over) => { await hgu(s, '/boaform/formWlanRedirect?redirect-url=/wlbasic.asp&wlan_idx=' + i); const f = hguWifiForm(await hguPage(s, 'wlbasic.asp', /formWlanSetup/), i, over); try { await hguSend(s, '/boaform/admin/formWlanSetup', '/wlbasic.asp', f.on); } catch (e) { if (e instanceof LoggedOut || e instanceof Refused) throw e; } }, nets = async () => hguNets(await hguPage(s, 'status_wlan_info_11n.asp', /RSSI/)), form = async (page, mark, to2, fields) => { const html = await hguPage(s, page, mark); await hguSend(s, to2, '/' + page, { ...fields(html), csrftoken: hguToken(html) }); };
  const lone = () => { const ip = String(c.ip ?? '').trim(), [a, m] = now.lan.split('/'), size = 2 ** (32 - m); if (!net.isIPv4(ip) || !now.lan || Math.floor(num4(ip) / size) !== Math.floor(num4(a) / size) || ip === a || num4(ip) % size === 0 || num4(ip) % size === size - 1) throw new Refused('Enter an address inside this router’s own network' + (now.lan ? ' (' + now.lan + '), but not the router itself.' : '.')); return ip; };
  const ipSwitch = on => form('secu_portfilter_cfg.asp', /formPortFilter/, '/boaform/admin/formPortFilter', h => { if (on && /whtflag\s*=\s*true/.test(h)) throw new Refused('The router uses its white list. This app does not touch that.'); return { ipfilterEnable: on ? 'on' : 'off', action: 'sw', 'submit-url': '' }; }), siteBoxes = on => ({ urlfilterEnble: on ? 'on' : 'off', ...(on && { urlFilterMode: 'off' }) });
  const siteSend = on => form('secu_urlfilter_cfg.asp', /formURL/, '/boaform/admin/formURL', () => ({ urlfilterEnble: on ? 'on' : 'off', ...(!on && { urlFilterMode: 'off' }), action: 'sw', bcdata: 'le', 'submit-url': '' }));
  // Turned on in white list mode, only the listed websites would open. So it is checked, and turned off again at once.
  const siteSwitch = async on => { await siteSend(on); if (!on) return; await later2(1000); const y = (await netlinkMore(s)).sites; if (y?.on && y.white) { await siteSend(false); throw new Refused('The router went into Whitelist mode, so website blocking was turned off again. Choose BlackList on the router’s own page first.'); } };
  switch (c.what) {
    case 'ssid': { const x = now.wifi.find(y => y.id === c.id && y.was === c.was), n = wifiName(c.value); if (!x) throw new Refused('This changed on the router in the meantime. Open the settings again.'); if (!x.on) throw new Refused('Turn this Wi-Fi on first.'); if (/[^\x20-\x7e]/.test(n)) throw new Refused('Use only plain letters, numbers and signs for this router.'); title = 'Wi-Fi name, ' + x.band; from = x.name; to = n; if (from === to) break; notOwn('Changing its name could cut it off for good.'); await wifiSend(+x.id, { ssid: n }); undo = { what: 'ssid', id: x.id, was: n, value: x.name }; check = async () => (await nets()).find(y => String(y.i) === x.id)?.name === n; break; }
    case 'channel': { const x = now.radios.find(y => y.id === c.id), v = String(c.value); if (!x || !x.on || (v !== 'auto' && !x.channels.includes(v))) throw new Refused('This channel is not available here.'); title = 'Channel, ' + x.band; from = x.channel; to = v; if (from === to) break; await wifiSend(+x.id, { chan: v === 'auto' ? '0' : v }); undo = x.channels.includes(x.channel) ? { what: 'channel', id: x.id, value: x.channel } : null; check = async () => { const y = (await nets()).find(z => String(z.i) === x.id); return !!y?.on && (v === 'auto' || String(y.channel) === v); }; break; }
    case 'wifi': { const x = now.wifi.find(y => y.id === c.id), on = !!c.on; if (!x) throw new Refused('Unknown Wi-Fi.'); title = 'Wi-Fi, ' + x.band; from = x.on ? 'on' : 'off'; to = on ? 'on' : 'off'; if (from === to) break; if (!on) notOwn('Turning it off could cut it off for good.'); await hguWifi(s, x.band, on); undo = { what: 'wifi', id: x.id, on: !on }; check = async () => (await nets()).find(y => String(y.i) === x.id)?.on === on; break; }
    case 'forwardDel': { const i = now.forwards.findIndex(y => y.was === c.was), x = now.forwards[i]; if (!x) throw new Refused('This changed on the router in the meantime. Open the settings again.'); title = 'Port forward ' + (x.name || x.port); from = `port ${x.port} to ${x.to}${x.toPort ? ':' + x.toPort : ''}`; to = 'removed'; const r = raw[i], y = rowOf(r); if (x.on && !y.remotehost && x.to !== now.lan.split('/')[0] && /^\d+(-\d+)?$/.test(x.port)) undo = { what: 'forwardAdd', name: x.name, port: x.port, proto: { 0: 'both', 1: 'tcp', 2: 'udp' }[y.protoType], ip: x.to, toPort: x.toPort }; await form('app_nat_vrtsvr_cfg.asp', /formVrtsrv/, '/boaform/admin/formVrtsrv', () => ({ action: 'delete', bcdata: 'ld' + [['name', r.name], ...r.kv].map(([n, v]) => packed(n) + packed(v)).join('') + 'ee', 'submit-url': '' })); check = async () => !(await netlinkSetup(s)).out.forwards.some(y => y.was === x.was); break; }
    case 'key': { const x = now.wifi.find(y => y.id === c.id && y.was === c.was), key = wifiKey(c.value); if (!x) throw gone(); if (!x.on) throw new Refused('Turn this Wi-Fi on first.'); notOwn('Changing its password could cut it off for good.'); const open = async () => { await hgu(s, '/boaform/formWlanRedirect?redirect-url=/wlwpa.asp&wlan_idx=' + x.id); return hguKeyForm(await hguPage(s, 'wlwpa.asp', /formWlEncrypt/), +x.id, key); }, f = await open(); title = 'Wi-Fi password, ' + x.band; from = 'old password'; to = f.now === key ? from : 'new password'; if (from === to) break; try { await hguSend(s, '/boaform/admin/formWlEncrypt', '/wlwpa.asp', f.form); } catch (e) { if (e instanceof LoggedOut || e instanceof Refused) throw e; } check = async () => (await open()).now === key; break; }
    case 'forwardAdd': {
      const ports = portOf(c.port), [p1, p2 = p1] = ports.split('-').map(Number), there = String(c.toPort ?? '').trim() ? portOf(c.toPort) : String(p1), ip = lone(), proto = { tcp: 1, udp: 2, both: 0 }[c.proto], name = (String(c.name ?? '').trim().replace(/[^a-zA-Z0-9.]+/g, '_').replace(/^_+|_+$/g, '') || 'Port_' + p1).slice(0, 30); if (proto == null || there.includes('-')) throw new Refused('Choose the type, and one port at the device.'); if (!now.wanZone) throw new Refused('This router did not show its port forwards.');
      const clash = raw.map(rowOf).find(x => p1 <= +x.wanEndPort && p2 >= +x.wanStartPort && (!proto || !+x.protoType || proto === +x.protoType)); if (clash) throw new Refused('This port is already forwarded to ' + clash.serverIp + '. Remove that one first.');
      title = 'Port forward ' + name; from = 'closed'; to = 'port ' + ports + ' to ' + ip + ':' + there;
      await form('app_nat_vrtsvr_add.asp', /formVrtsrv/, '/boaform/admin/formVrtsrv', h => { const free = [...h.matchAll(/numToConfig\s*=\s*(\d+)/g)].at(-1); if (free && +free[1] < 1) throw new Refused('The router’s list of port forwards is full.'); return { action: 'add', bcdata: 'l' + wholeRow({ name: '', kv: [['svrName', name], ['wanStartPort', p1], ['wanEndPort', p2], ['protoType', proto], ['lanPort', +there], ['serverIp', ip], ['enable', '1'], ['remotehost', '']] }) + 'e', 'submit-url': '/app_nat_vrtsvr_cfg.asp' }; });
      const was = [name, proto, ports, ip, there].join('|'); undo = { what: 'forwardDel', was }; check = async () => (await netlinkSetup(s)).out.forwards.some(y => y.was === was && y.on); break; }
    case 'fixedAdd': {
      const mac = upMac(c.mac), ip = lone(); if (!mac) throw new Refused('Choose a device first.'); if (!more.fixed) throw new Refused('This router did not show its fixed addresses.'); if (more.fixed.length >= 10) throw new Refused('The router keeps 10 fixed addresses at most. Remove one first.');
      if (more.fixed.some(x => upMac(x.macAddr_Dhcp) === mac)) throw new Refused('This device already has a fixed address. Remove that one first.'); if (more.fixed.some(x => x.ipAddr_Dhcp === ip)) throw new Refused('This address already belongs to another device.');
      title = 'Fixed address ' + (clean(c.name) || mac); from = 'none'; to = ip; await form('net_addbindmac.asp', /formMacAddrBase/, '/boaform/formMacAddrBase', () => ({ macAddr_Dhcp: mac.replace(/:/g, '-').toLowerCase(), ipAddr_Dhcp: ip, action: 'sv', 'submit-url': '/net_mopreipaddr.asp' })); undo = { what: 'fixedDel', was: mac + '|' + ip }; check = async () => (await netlinkMore(s)).fixed?.some(x => upMac(x.macAddr_Dhcp) === mac && x.ipAddr_Dhcp === ip); break; }
    case 'fixedDel': { const x = now.fixed.find(y => y.was === c.was), r = more.fixed?.find(y => upMac(y.macAddr_Dhcp) + '|' + y.ipAddr_Dhcp === c.was); if (!x || !r) throw gone(); title = 'Fixed address ' + (x.name || x.mac); from = x.ip; to = 'removed'; await form('net_mopreipaddr.asp', /formMacAddrBase/, '/boaform/formMacAddrBase', () => ({ macAddr_Dhcp: r.macAddr_Dhcp, ipAddr_Dhcp: r.ipAddr_Dhcp, action: 'rm', 'submit-url': '' })); undo = { what: 'fixedAdd', mac: x.mac, ip: x.ip, name: x.name }; check = async () => { const l = (await netlinkMore(s)).fixed; return !!l && !l.some(y => upMac(y.macAddr_Dhcp) + '|' + y.ipAddr_Dhcp === x.was); }; break; }
    case 'dns': {
      const list = [...new Set((Array.isArray(c.value) ? c.value : []).map(x => String(x).trim()).filter(Boolean))], d = more.dhcp; if (!d) throw new Refused('The router’s DNS page is different from the one this app knows, so nothing was changed.'); if (list.length > 2 || list.some(x => !net.isIPv4(x) || /^(0|127)\.|\.(0|255)$/.test(x))) throw new Refused('Enter one or two addresses, such as 1.1.1.1.');
      const mode = list.length ? '1' : ['0', '2'].includes(c.mode) ? c.mode : '0', say = (m, l) => m === '1' ? l.join(', ') || '–' : m === '2' ? 'the provider’s, straight to your devices' : 'from the provider'; title = 'DNS servers'; from = say(d.mode, d.dns); to = say(mode, list); if (from === to) break;
      await form('net_dhcpd.asp', /formDhcpServer/, '/boaform/formDhcpServer', h => { const f = hguDhcp(h); if (!f) throw gone(); return { ...f.form, ipv4landnsmode: mode, ...(mode === '1' && { Ipv4Dns1: list[0], Ipv4Dns2: list[1] || list[0] }), 'submit-url': '' }; }); undo = { what: 'dns', value: d.dns, mode: d.mode }; check = async () => { const y = (await netlinkMore(s)).dhcp; return y?.mode === mode && y.dns.join() === list.join(); }; break; }
    case 'ddnsAdd': {
      const p = DDNS[c.provider], name = String(c.host ?? '').trim(), user = String(c.user ?? '').trim(), pass = String(c.password ?? ''); if (!more.ddns || !p) throw new Refused('Choose a Dynamic DNS service.'); if (!/^[a-zA-Z0-9.-]{1,32}$/.test(name)) throw new Refused('Enter the name from your Dynamic DNS service, such as myhome.ddns.net. The router takes 32 characters at most.'); if (!/^[\w.:@!~#$%^&*()+=?\/-]{1,35}$/.test(user) || !PLAIN.test(pass) || pass.length > 32) throw new Refused('The router does not take this username or password. It allows 32 letters, numbers and the signs % @ . , ~ + = _ * & ( ) [ ] :'); if (more.ddns.rows.some(r => rowOf(r).hostname === name)) throw new Refused('This name is already on the router. Remove it first.');
      title = 'Dynamic DNS ' + name; from = 'none'; to = p[0]; await form('app_ddns_add.asp', /formDDNS/, '/boaform/admin/formDDNS', h => { const row = /push\(new it_nr\("[^"]*INTERNET[^"]*"[^\n]*?"ifIndex",\s*(\d+)/.exec(h); if (!row) throw new Refused('The router did not show its internet connection, so nothing was changed.'); return { provider: c.provider, hostname: name, ifname: row[1], ...Object.fromEntries(Object.values(DDNS).flatMap(x => [[x[1], ''], [x[2], '']])), [p[1]]: user, [p[2]]: pass, action: 'ad', 'submit-url': '/app_ddns_show.asp' }; }); undo = { what: 'ddnsDel', was: c.provider + '|' + name }; check = async () => (await netlinkSetup(s)).out.ddns?.list.some(y => y.was === c.provider + '|' + name); break; }
    case 'ddnsDel': { const r = more.ddns?.rows.find(y => rowOf(y).provider + '|' + rowOf(y).hostname === c.was); if (!r) throw gone(); title = 'Dynamic DNS ' + rowOf(r).hostname; from = DDNS[rowOf(r).provider]?.[0] || 'on the router'; to = 'removed'; await form('app_ddns_show.asp', /formDDNS/, '/boaform/admin/formDDNS', () => ({ ...(more.ddns.on && { ddnsEnable: 'on' }), action: 'rm', bcdata: 'l' + wholeRow(r) + 'e', 'submit-url': '' })); check = async () => { const l = (await netlinkSetup(s)).out.ddns; return !!l && !l.list.some(y => y.was === c.was); }; break; }
    case 'ipAdd': {
      const ip = lone(), port = String(c.port ?? '').trim() ? portOf(c.port) : '', proto = { any: 0, both: 1, tcp: 2, udp: 3 }[c.proto || 'any'], [q1, q2 = q1] = port.split('-'); if (!more.ips) throw new Refused('This router did not show its address blocking.'); if (more.ips.white) throw new Refused('The router uses its white list, and then the black list does nothing. Empty the white list on the router’s own page first.'); if (proto == null || (port && !proto)) throw new Refused('With a port, choose TCP, UDP or both.'); if (proto && !port) throw new Refused('Enter the port, or choose everything.'); if (Object.values(os.networkInterfaces()).flat().some(i => i?.address === ip)) throw new Refused('My Network itself uses this address.'); if (more.ips.rows.length >= 16) throw new Refused('The router keeps 16 blocks at most. Remove one first.');
      const name = ('mn_' + ip.split('.').slice(2).join('.') + (port ? '_' + 'btu'[proto - 1] + q1 : '')).slice(0, 22); if (more.ips.rows.some(r => r.filterName === name)) throw new Refused('This is already blocked.'); title = 'Block ' + ip + (port ? ', port ' + port : ''); from = 'allowed'; to = 'blocked';
      await form('secu_portfilter_blkadd.asp', /formPortFilterBlack/, '/boaform/admin/formPortFilterBlack', () => ({ filterName: name, IpProtocolType: '1', protoType: String(proto), protoTypeV6: '5', sipStart: ip, sipEnd: ip, smask: '', dipStart: '', dipEnd: '', dmask: '', sip6Start: '', sip6End: '', sip6PrefixLen: '', dip6Start: '', dip6End: '', dip6PrefixLen: '', sportStart: '', sportEnd: '', dportStart: port && q1, dportEnd: port && q2, action: 'ad', 'submit-url': '/secu_portfilter_blk.asp' }));
      await later2(1000); if (!more.ips.on) { if (!(await netlinkMore(s)).ips?.rows.some(r => r.filterName === name)) throw new Refused('The router did not add this block, so blocking stays off.'); await ipSwitch(true); } undo = { what: 'ipDel', was: name }; check = async () => { const y = (await netlinkMore(s)).ips; return !!y?.on && !y.white && y.rows.some(r => r.filterName === name); }; break; }
    case 'ipDel': { const x = now.ips?.list.find(y => y.was === c.was); if (!x) throw gone(); title = 'Block ' + x.text; from = 'blocked'; to = 'removed'; await form('secu_portfilter_blk.asp', /formPortFilterBlack/, '/boaform/admin/formPortFilterBlack', () => ({ action: 'rm', bcdata: 'ld' + packed('filterName') + packed(x.was) + 'ee', 'submit-url': '' })); check = async () => { const y = (await netlinkMore(s)).ips; return !!y && !y.rows.some(r => r.filterName === x.was); }; break; }
    case 'siteAdd': {
      const site = String(c.site ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[\/?#:].*$/, ''); if (!more.sites) throw new Refused('This router did not show its website blocking.'); if (more.sites.on && more.sites.white) throw new Refused('The router is in Whitelist mode: it opens only the websites on its list. This app does not touch that.'); if (!goodHost(site) || !/\.[a-z][a-z0-9-]+$/.test(site) || site.length > 99) throw new Refused('Enter a website such as example.com.'); if (more.sites.rows.some(r => r.url === site)) throw new Refused('This website is already blocked.'); if (more.sites.white) throw new Refused('The router’s website list is set to Whitelist. Choose BlackList on its own page first.');
      title = 'Block ' + site; from = 'allowed'; to = 'blocked'; await form('secu_urlfilter_add.asp', /formURL/, '/boaform/admin/formURL', () => ({ url: site, action: 'ad', 'submit-url': '/secu_urlfilter_cfg.asp' })); await later2(1000);
      if (!more.sites.on) { if (!(await netlinkMore(s)).sites?.rows.some(r => r.url === site)) throw new Refused('The router did not add this website, so blocking stays off.'); await siteSwitch(true); } undo = { what: 'siteDel', was: site }; check = async () => { const y = (await netlinkMore(s)).sites; return !!y?.on && y.rows.some(r => r.url === site); }; break; }
    case 'siteDel': { const i = more.sites?.rows.findIndex(r => r.url === c.was) ?? -1; if (i < 0) throw gone(); title = 'Block ' + c.was; from = 'blocked'; to = 'removed'; await form('secu_urlfilter_cfg.asp', /formURL/, '/boaform/admin/formURL', h => { if (rowOf(hguRows(h)[i] || { kv: [] }).url !== c.was) throw gone(); return { ...siteBoxes(more.sites.on), action: 'rm', bcdata: 'ld' + packed('idx') + packed(i) + 'ee', 'submit-url': '' }; }); check = async () => { const y = (await netlinkMore(s)).sites; return !!y && !y.rows.some(r => r.url === c.was); }; break; }
    case 'switch': { const x = now.switches.find(y => y.id === c.id), on = !!c.on; if (!x) throw new Refused('This setting is not here any more. Open the settings again.'); if (x.only === false && on) throw new Refused('This can only be turned off here.'); title = x.name; from = x.on ? 'on' : 'off'; to = on ? 'on' : 'off'; if (from === to) break; const apply = { apply: 'Apply Changes' };
      if (x.id === 'level') await form('secu_firewall_level.asp', /filterLevel/, '/boaform/admin/formFirewall', () => ({ filterLevel: on ? '2' : '0', ...apply, 'submit-url': '' })); else if (x.id === 'dos') await form('secu_firewall_dosprev.asp', /dosEnble/, '/boaform/admin/formDos', () => ({ dosEnble: on ? 'on' : 'off', ...apply, 'submit-url': '/secu_firewall_dosprev.asp' }));
      else if (x.id === 'upnp') await form('app_upnp.asp', /formUpnp/, '/boaform/admin/formUpnp', h => { const sel = /<select\b[^>]*name=["']?ext_if[\s\S]*?<\/select>/i.exec(h)?.[0] || '', o = /<option\b[^>]*>/i.exec(sel)?.[0]; return { daemon: on ? '1' : '0', ...(on && o && { ext_if: attrOf(o, 'value') || '' }), save: 'Save', 'submit-url': '/app_upnp.asp' }; });
      else if (x.id === 'dmz') await form('fw-dmz.asp', /dmzcap/, '/boaform/formDMZ', h => ({ dmzcap: '0', ip: attrOf([...h.matchAll(/<input\b[^>]*>/gi)].map(m => m[0]).find(t => attrOf(t, 'name') === 'ip') || '', 'value') || '0.0.0.0', save: 'Save/Apply', 'submit-url': '/fw-dmz.asp' }));
      else if (x.id === 'plan') { const [h, m] = on ? planAt(more.plan) : [more.plan.hour, more.plan.minute]; await form('sys_schedule.asp', /formSysSchedule/, '/boaform/admin/formSysSchedule', () => ({ ...(on && { mon: '1', tue: '2', wen: '3', thr: '4', fri: '5', sat: '6', sun: '7' }), hour: String(+h), minute: String(+m), action: 'set', 'submit-url': '/sys_schedule.asp', day: on ? '254' : '0' })); }
      else if (x.id === 'ddns') await form('app_ddns_show.asp', /formDDNS/, '/boaform/admin/formDDNS', () => ({ ...(on && { ddnsEnable: 'on' }), action: 'sw', bcdata: 'le', 'submit-url': '' })); else if (x.id === 'ips') await ipSwitch(on); else if (x.id === 'sites') await siteSwitch(on);
      else { // The boxes for your own home must be known for sure: without them nobody could log in any more.
        if (!sac.l_web?.on) throw new Refused('The boxes for access from your own home could not be read, so nothing was changed.'); const out = {}; for (const [n, v] of Object.entries(sac)) if (v.box) { if (v.on && n !== x.id) out[n] = '1'; } else out[n] = v.v; await hguSend(s, '/boaform/formSAC', '/rmtacc.asp', { ...out, set: 'Submit', 'submit-url': '/rmtacc.asp', csrftoken: hguToken(acc) }); }
      undo = x.only === false ? null : { what: 'switch', id: x.id, on: !on }; check = async () => { const y = (await netlinkSetup(s)).out.switches.find(z => z.id === x.id); return x.only === false ? !y : y?.on === on; }; break; }
    default: throw new Refused('Change this on the router’s own page.');
  }
  return { title, from, to, undo, check };
}
const FORMS = { cudy: { read: cudySetup, change: cudyChange }, netlink: { read: netlinkSetup, change: netlinkChange } };
const readForms = async k => ({ ...(await fullTurn(k, s => FORMS[router(k).kind].read(s))).out, kind: router(k).kind, changes: changesOf(k) });
const changesOf = k => settings.changes.filter(c => c.router === k).slice(0, 20).map(c => ({ id: c.id, t: c.t, title: c.title, from: c.from, to: c.to, undo: !!c.undo && !c.undone, undone: !!c.undone }));
async function changeForms(k, c, back) {
  if (radioBusy) throw new Refused('Another change is still running.'); radioBusy = true;
  try {
    const r = await fullTurn(k, async s => { const x = await FORMS[router(k).kind].change(k, s, c); if (x.from === x.to) throw new Refused('Nothing changed.'); ownChange[k] = Date.now(); x.sure = await readBack(x.check); ownChange[k] = Date.now(); s.slow = null; s.mid = null; return x; });
    if (!back) { settings.changes.unshift({ id: crypto.randomBytes(6).toString('hex'), t: Date.now(), router: k, title: r.title, from: r.from, to: r.to, undo: r.undo }); settings.changes.length = Math.min(settings.changes.length, 60); } logIt(clean(router(k).name) + ': ' + clean(r.title) + (back ? ' put back' : ' changed'));
    return { message: r.sure ? '' : 'Sent, but the router does not show the change yet. Open the settings again in a minute to check.' };
  } finally { radioBusy = false; }
}
async function undoForms(k, id) { const c = settings.changes.find(x => x.id === id && x.router === k); if (!c?.undo || c.undone) throw new Refused('This change can’t be put back here.'); const r = await changeForms(k, c.undo, true); c.undone = true; saveSettings(); return r; }

// ---------- what the page shows ----------
const root = v => v.routers.find(r => !r.parent && v.routers.some(x => x.parent === r.id) && v.status[r.id].state === 'ok') || v.routers.find(r => v.status[r.id].state === 'ok');
function view(mine) {                              // mine = null: everything
  const status = {}, online = new Set(), now = Date.now(), keep = keepers(), under = behind();
  const extra = d => { const o = Object.hasOwn(settings.devices, d.mac) ? settings.devices[d.mac] : {}, k = known(d.mac), b = blockOf(d.mac), own = keep.has(d.mac, d.ip);
    const seenOn = d.time === '' ? usage.on?.[d.mac]?.at(-1) : null;
    return { ...d, ...(seenOn && { time: Math.round((now - seenOn[0]) / 1000) }), given: o.name || '', type: o.type || '', trusted: !!o.trusted, watch: !!o.watch, home: !!o.home, limit: o.limit || 0, group: o.group || '', via: o.via || '', auto: under.get(d.mac) || '', sched: o.sched || null, isNew: !!k?.isNew && !o.trusted, first: k?.first, today: today(d.mac), paused: b && !(own && !b.off) ? b.off : null, ...(own && { own }) }; };
  const routers = settings.routers.map(r => {
    const a = active[r.id], box = r.kind !== 'openwrt' ? boxOf(r) : null, g = a?.data?.gateway;
    return { id: r.id, kind: r.kind, name: r.name, address: r.address, prefix: r.prefix || '', lan: r.lan || 0, full: !!r.full, noBlock: whyNot(r.id), user: KINDS[r.kind].user,
      via: r.via || 'auto', parent: r.via === 'none' ? null : router(r.via)?.id || (g && settings.routers.find(x => x !== r && host(x) === g.trim())?.id) || null, items: box?.items || [], reboot: r.kind === 'openwrt' ? !!a?.data && a.data.can.reboot : (native(r) && !!a?.data && !a.error) || pressable(box?.reboot),
      wifi: native(r) ? Object.fromEntries((a?.data && !a.error ? a.data.wifi : []).map((w, i, list) => [w.band, list.some(x => x.band === w.band && x.status === 'Enabled') ? 'on' : 'off'])) : box ? Object.fromEntries(Object.entries(box.wifi).map(([b, e]) => [b, usable(e) ? e.state : null])) : {} };
  });
  for (const { id: k } of settings.routers) {
    const a = active[k], l = loginFor(k), saved = l ? { user: l.user, bad: savedBad[k], fixed: !Object.hasOwn(logins, k), auto: !!l.auto, autoAt: autoAt[k] || 0 } : null;
    if (!a || (mine && !mine.has(k) && !open(k))) { status[k] = { state: 'login', message: a ? undefined : ended[k], saved, ...(rest[k] > now && { rest: true }) }; continue; }
    if (a.error || !a.data) { status[k] = { state: 'error', message: a.error || 'Reading the router…', saved }; continue; }
    for (const d of a.data.devices) online.add(d.mac);
    const days = Object.keys(usage.days).sort().reverse().filter(x => usage.days[x][k]).map(x => ({ day: x, down: usage.days[x][k].down, up: usage.days[x][k].up }));
    status[k] = { state: 'ok', ...a.data, total: undefined, audit: undefined, finger: undefined, blocks: undefined, safety: safety(router(k)), saved, days: days.slice(0, 31), today: days[0]?.day === dayOf(now) ? days[0] : { down: 0, up: 0 }, devices: a.data.devices.map(extra) };
  }
  const any = !mine || mine.size > 0 || settings.routers.some(r => r.kind === 'other');
  // Offline = seen before, but not connected now. Only judged when its router can be read.
  return { ha: HA, switches: any ? switchesNow() : [], homes: any ? homesNow() : null, quiet: settings.quiet, servers: serversNow(any), scan: any ? scanView() : null, tool: any ? tool : { busy: false }, canSave, now, zone: clock(now), routers, status, test, jobs: settings.jobs, controlError: HA ? found.error : '', extras: settings.extras, auto: settings.auto, weekly: settings.weekly, guard: settings.guard, ports: any ? ports : { t: 0, checked: 0, list: [] }, rules: settings.rules, month: any ? { ...months(), limit: settings.month.limit, day: settings.month.day, router: settings.month.router } : null, heal: { on: settings.heal.on, router: settings.heal.router, wait: settings.heal.wait }, daily: { on: settings.daily.on, time: settings.daily.time }, mqtt: settings.mqtt.on, fibres: any ? Object.fromEntries(settings.routers.filter(r => usage.fibre?.[r.id]).map(r => [r.id, usage.fibre[r.id]])) : {}, pub: any ? { ip: pub.ip, country: pub.country, server: pub.server } : null,
    links: any ? Object.fromEntries(settings.routers.filter(r => usage.link?.[r.id]).map(r => [r.id, usage.link[r.id].slice(-288)])) : {},
    boxes: HA ? Object.entries(found.boxes).map(([id, b]) => ({ id, name: b.name || id })) : [], choices: HA ? found.choices : [], tests: settings.tests.slice(0, 20),
    offline: Object.entries(usage.known).filter(([mac, x]) => status[x.router]?.state === 'ok' && !online.has(mac)).map(([mac, x]) => extra({ ...x, mac })),
    events: any ? settings.events.slice(0, 60) : [], outages: settings.outages.slice(0, 20), quality: { online: quality.online, points: quality.points } };
}

// ---------- changes asked for by the page ----------
const text40 = v => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40);
const isExtra = id => settings.extras.some(x => x.id === id);
// "Connected through": a device, a router or something you added by hand. Loops are refused.
function through(id, self) {
  id = String(id || ''); if (!id) return '';
  if (id === self || !(known(id) || isExtra(id) || (isExtra(self) && router(id)))) throw new Refused('Choose something else for "Connected through".');
  for (let x = id, n = 0; x && n < 50; n++) { if (x === self) throw new Refused('That would make a loop.'); x = settings.devices[x]?.via || settings.extras.find(e => e.id === x)?.via; }
  return id;
}
function setDevice(o, b) {
  if ('name' in b) o.name = text40(b.name);
  if ('type' in b) o.type = /^[a-z]{0,12}$/.test(b.type) ? b.type : '';
  if ('group' in b) o.group = text40(b.group);
  for (const x of ['trusted', 'watch', 'home']) if (x in b) o[x] = !!b[x];
  if ('limit' in b) { const n = Number(b.limit || 0); if (!(n >= 0 && n <= 100000)) throw new Refused('Enter the limit in GB.'); o.limit = n; delete o.limitDay; }
  if ('sched' in b) { const s = b.sched || {}; if (s.on && (minutes(s.from) == null || minutes(s.to) == null || s.from === s.to)) throw new Refused('Enter two different times for the night pause.'); o.sched = { on: !!s.on, from: minutes(s.from) == null ? '22:00' : s.from, to: minutes(s.to) == null ? '06:00' : s.to }; }
  return o;
}
function changeDevice(b) {
  const mac = String(b.mac || '').toUpperCase();
  if (!isMac(mac) || !known(mac)) throw new Refused('Unknown device.');
  const via = 'via' in b ? through(b.via, mac) : null, o = setDevice({ ...settings.devices[mac] }, b); if (via != null) o.via = via;
  settings.devices[mac] = o; if (o.trusted) delete usage.known[mac].isNew;
  dirty = true; saveSettings();
}
function changeExtras(b) {
  if (b.action === 'add') {
    if (settings.extras.length >= 40) throw new Refused('40 is the most you can add.');
    const x = { id: 'x_' + crypto.randomBytes(4).toString('hex'), name: text40(b.name), type: /^[a-z]{1,12}$/.test(b.type) ? b.type : 'switch' }; if (!x.name) throw new Refused('Enter a name.');
    settings.extras.push(x); try { x.via = through(b.via, x.id); if (!x.via) throw new Refused('Choose what it is connected to.'); } catch (e) { settings.extras.pop(); throw e; }
    saveSettings(); return { id: x.id };
  }
  const x = settings.extras.find(e => e.id === b.id); if (!x || b.action !== 'remove') throw new Refused('Unknown item.');
  // What was behind it moves up one step.
  for (const o of [...Object.values(settings.devices), ...settings.extras]) if (o.via === x.id) o.via = settings.extras.includes(o) || !router(x.via) ? x.via : '';
  settings.extras = settings.extras.filter(e => e !== x); saveSettings(); return {};
}
function monthBody(m) {
  const limit = Number(m.limit || 0), day = Number(m.day || 1); if (!(limit >= 0 && limit <= 1000000)) throw new Refused('Enter the limit in GB.'); if (!Number.isInteger(day) || day < 1 || day > 28) throw new Refused('Choose a day from 1 to 28.');
  return { limit, day, router: router(m.router) ? m.router : '' };
}
function guardBody(x) { const upload = Number(x.upload || 0); if (!(upload >= 0 && upload <= 10000)) throw new Refused('Enter the upload in GB.'); return { change: !!x.change, cameras: !!x.cameras, upload, cable: x.cable !== false }; }
function healBody(x) { const wait = Number(x.wait); if (!Number.isInteger(wait) || wait < 5 || wait > 120) throw new Refused('Choose 5 to 120 minutes.'); return { on: !!x.on, router: router(x.router) ? x.router : '', wait }; }
async function changeSettings(b) {
  if (b.daily) { if (minutes(b.daily.time) == null) throw new Refused('Enter a time for the daily summary.'); settings.daily = { ...settings.daily, on: !!b.daily.on, time: b.daily.time }; }
  if (b.mqtt) {
    if (!HA) throw new Refused('This works in the Home Assistant app only.');
    if (b.mqtt.on) { try { await sendMqtt(view(null), true); } catch { throw new Refused('Home Assistant has no working MQTT yet. Install the Mosquitto broker app and add the MQTT integration, then try again.'); } }
    settings.mqtt = { on: !!b.mqtt.on }; if (!b.mqtt.on) await forgetMqtt(settings.routers.map(r => r.id));
  }
  if (b.auto) { if (minutes(b.auto.time) == null) throw new Refused('Enter a time for the nightly test.'); settings.auto = { ...settings.auto, on: !!b.auto.on, time: b.auto.time }; }
  if (b.weekly) settings.weekly = { ...settings.weekly, on: !!b.weekly.on };
  if (b.guard) settings.guard = guardBody(b.guard);
  if (b.quiet) { const key = String(b.quiet.key), where = key.split('|')[0]; if (key.length > 120 || !key.includes('|') || (where && !router(where) && !switchOf(where))) throw new Refused('Bad request.'); settings.quiet = settings.quiet.filter(q => q !== key); if (b.quiet.on && settings.quiet.length < 300) settings.quiet.push(key); }
  if (b.fine) { if (!/^[0-9a-f]{16}$/.test(b.fine.key)) throw new Refused('Bad request.'); if (b.fine.on) settings.fine[b.fine.key] = true; else delete settings.fine[b.fine.key]; }
  if (b.month) settings.month = { ...settings.month, ...monthBody(b.month) };
  if (b.heal) { const x = healBody(b.heal); if (x.on && !router(x.router)) throw new Refused('Choose a router.'); settings.heal = { ...settings.heal, ...x }; }
  saveSettings();
}
// ---------- backup: names, settings and history, never logins ----------
const backup = () => ({ app: 'my-network', version: 1, saved: new Date().toISOString(), settings: { routers: settings.routers, devices: settings.devices, extras: settings.extras, auto: settings.auto, weekly: settings.weekly, month: { limit: settings.month.limit, day: settings.month.day, router: settings.month.router }, heal: { on: settings.heal.on, router: settings.heal.router, wait: settings.heal.wait }, daily: { on: settings.daily.on, time: settings.daily.time }, guard: settings.guard, quiet: settings.quiet, switches: settings.switches, rules: settings.rules, outages: settings.outages, tests: settings.tests }, usage: { days: usage.days, known: usage.known } });
function restore(b) {
  const s = b.settings, u = b.usage, obj = x => x && typeof x === 'object' && !Array.isArray(x) ? x : {}, arr = x => Array.isArray(x) ? x : [], num = x => Number.isFinite(x) && x >= 0 ? x : 0, idOk = x => /^(cudy|tplink|(cudy|openwrt|other|netlink|tplink|asus|fritz)_[0-9a-f]{8})$/.test(x);
  if (b.app !== 'my-network' || !s || !u) throw new Refused('This is not a My Network backup.');
  const routers = [];
  for (const r of arr(s.routers).slice(0, 12)) if (r && idOk(r.id) && Object.hasOwn(KINDS, String(r.kind)) && homeAddress(r.address) && !routers.some(x => x.id === r.id || x.address === r.address)) routers.push({ id: r.id, kind: r.kind, name: text40(r.name) || r.kind, address: r.address, ...(/^[a-z0-9_]{1,80}$/.test(r.prefix) && { prefix: r.prefix }), ...(Number.isInteger(r.lan) && r.lan > 0 && r.lan <= 8 && { lan: r.lan }), ...(idOk(r.via) && { via: r.via }) });
  const devices = {}, days = {}, seen = {};
  for (const [mac, o] of Object.entries(obj(s.devices))) if (isMac(mac)) try { devices[mac] = setDevice({}, obj(o)); if (isMac(o.via) || /^x_[0-9a-f]{8}$/.test(o.via)) devices[mac].via = o.via; } catch {}
  const extras = arr(s.extras).slice(0, 40).filter(x => x && /^x_[0-9a-f]{8}$/.test(x.id)).map(x => ({ id: x.id, name: text40(x.name) || 'Switch', type: /^[a-z]{1,12}$/.test(x.type) ? x.type : 'switch', via: isMac(x.via) || idOk(x.via) || /^x_[0-9a-f]{8}$/.test(x.via) ? x.via : '' }));
  for (const [day, r] of Object.entries(obj(u.days)).slice(-92)) if (/^\d{4}-\d\d-\d\d$/.test(day)) { days[day] = {}; for (const [id, x] of Object.entries(obj(r))) if (idOk(id)) { const dev = {}; for (const [mac, v] of Object.entries(obj(x?.dev))) if (isMac(mac)) dev[mac] = { down: num(v?.down), up: num(v?.up) }; days[day][id] = { down: num(x?.down), up: num(x?.up), dev }; } }
  for (const [mac, x] of Object.entries(obj(u.known))) if (isMac(mac) && x && idOk(x.router)) seen[mac] = { name: String(x.name || '').slice(0, 80), ip: String(x.ip || '').slice(0, 45), link: String(x.link || '').slice(0, 40), router: x.router, last: num(x.last), ...(x.first && { first: num(x.first) }) };
  // A saved login stays only with the same router at the same address.
  for (const old of [...settings.routers]) if (!routers.some(r => r.id === old.id && r.kind === old.kind && r.address === old.address)) { const a = active[old.id]; drop(old.id); clearTimeout(retry[old.id]); if (a) signOut(old.id, a.s); delete logins[old.id]; delete savedBad[old.id]; }
  store('logins.json', logins);
  Object.assign(settings, { routers, devices, extras, outages: arr(s.outages).slice(0, 100).filter(o => num(o?.from)).map(o => ({ from: o.from, to: num(o.to) || o.from })), tests: arr(s.tests).slice(0, 50).filter(x => num(x?.t)).map(x => Object.fromEntries(['t', 'ping', 'jitter', 'down', 'up', 'bytes'].map(k => [k, num(x[k])]))) });
  if (minutes(s.auto?.time) != null) settings.auto = { on: !!s.auto.on, time: s.auto.time }; if (s.weekly) settings.weekly = { on: !!s.weekly.on };
  try { if (s.month) settings.month = monthBody(s.month); } catch {} try { if (s.heal) { const x = healBody(s.heal); settings.heal = { ...settings.heal, ...x, on: x.on && !!x.router }; } } catch {}
  if (minutes(s.daily?.time) != null) settings.daily = { on: !!s.daily.on, time: s.daily.time };
  try { if (s.guard) settings.guard = guardBody(s.guard); } catch {}
  if (Array.isArray(s.switches)) {
    const list = []; for (const x of s.switches.slice(0, 12)) if (x && /^sw_[0-9a-f]{8}$/.test(x.id) && Object.hasOwn(SWITCHES, String(x.kind)) && homeAddress(x.address) && !list.some(y => y.id === x.id || y.address === x.address)) list.push({ id: x.id, kind: x.kind, name: text40(x.name) || 'Switch', address: x.address, full: false });
    // A saved login stays only with the same switch at the same address.
    for (const old of settings.switches) if (!list.some(x => x.id === old.id && x.kind === old.kind && x.address === old.address)) { clearTimeout(sw[old.id]?.timer); delete sw[old.id]; delete logins['@' + old.id]; } store('logins.json', logins); settings.switches = list; for (const x of list) startSwitch(x.id);
  }
  settings.quiet = arr(s.quiet).filter(q => typeof q === 'string' && q.includes('|') && q.length <= 120).slice(0, 300);
  settings.rules = []; for (const x of arr(s.rules).slice(0, 40)) try { settings.rules.push(setRule(x)); } catch {}
  optionAddress(); Object.assign(usage, { days, known: seen }); dirty = true; save(); saveSettings(); for (const r of settings.routers) if (HA || open(r.id)) connect(r.id);
  return { message: `Restored ${routers.length} routers and ${Object.keys(devices).length} device settings.` };
}
function changeRouters(b) {
  const name = text40(b.name);
  if (b.action === 'add') {
    const address = plainAddress(b.address);
    if (!Object.hasOwn(KINDS, String(b.kind))) throw new Refused('Choose the type of router.');
    if (!homeAddress(address)) throw new Refused('Enter a home network address, such as 192.168.1.1.');
    if (settings.routers.some(r => r.address === address)) throw new Refused('A router with this address is already here.');
    if (settings.routers.length >= 12) throw new Refused('12 routers is the most this app can show.');
    const id = b.kind + '_' + crypto.randomBytes(4).toString('hex');
    settings.routers.push({ id, kind: b.kind, name: name || KINDS[b.kind].name, address }); saveSettings(); if (open(id)) { connect(id); findControls(); } return { id };
  }
  const r = router(b.id); if (!r) throw new Refused('Unknown router.');
  if (b.action === 'brand') {                        // same router, now with its login
    const kind = active[r.id]?.data?.found; if (r.kind !== 'other' || !kind) throw new Refused('This router shows no login that this app knows.');
    drop(r.id); clearTimeout(retry[r.id]); r.kind = kind; saveSettings(); return {};
  }
  if (b.action === 'edit') {
    if ('via' in b) { const v = String(b.via); if (!['auto', 'none'].includes(v)) { if (!router(v)) throw new Refused('Unknown router.'); for (let x = router(v), n = 0; x && n < 13; n++) { if (x === r) throw new Refused('That would make a loop.'); x = router(x.via); } } r.via = v; }
    if (name) r.name = name; if ('prefix' in b) r.prefix = /^[a-z0-9_]{0,80}$/.test(b.prefix) ? b.prefix : ''; if ('lan' in b) { const n = Number(b.lan); if (!Number.isInteger(n) || n < 0 || n > 8) throw new Refused('Choose 0 to 8 ports.'); r.lan = n; } if ('full' in b) { if (!FULL.includes(r.kind)) throw new Refused('Full access works for Cudy, Netlink and OpenWrt.'); r.full = !!b.full; } saveSettings(); return {}; }
  if (b.action === 'remove') {
    if (settings.jobs.some(j => j.router === r.id)) throw new Refused('Its Wi-Fi is off on a timer. Turn the Wi-Fi on first.');
    const s = active[r.id]?.s; drop(r.id); clearTimeout(retry[r.id]); delete logins[r.id]; delete savedBad[r.id]; store('logins.json', logins);
    if (s) KINDS[r.kind].logout(s).catch(() => {});
    settings.routers = settings.routers.filter(x => x !== r); for (const [mac, x] of Object.entries(usage.known)) if (x.router === r.id) delete usage.known[mac];
    if (HA && settings.mqtt.on) forgetMqtt([r.id]); if (usage.fibre) delete usage.fibre[r.id]; delete settings.finger[r.id]; settings.changes = settings.changes.filter(c => c.router !== r.id); sockets.delete(r.id); settings.quiet = settings.quiet.filter(q => !q.startsWith(r.id + '|'));
    if (settings.heal.router === r.id) Object.assign(settings.heal, { on: false, router: '' }); if (settings.month.router === r.id) settings.month.router = '';
    settings.rules = settings.rules.filter(x => x.body.router !== r.id); if (usage.baseline) delete usage.baseline[r.id]; dirty = true; saveSettings(); return {};
  }
  throw new Refused('Bad request.');
}
async function control(b, can, byRule) {
  const alertLog = byRule ? () => {} : logIt;
  if (b.action === 'pause') {
    const mac = String(b.mac || '').toUpperCase(); if (!isMac(mac) || !known(mac) || !can(known(mac).router)) throw new Refused('Unknown device.');
    const ok = await setPause(mac, !!b.on); alertLog(nameOf(mac) + (b.on ? ': internet blocked' : ': unblocked'));
    return { message: ok ? '' : 'Sent, but the router has not confirmed it yet. Check again in a minute.' };
  }
  if (b.action === 'group') {
    const g = text40(b.group); if (!g) throw new Refused('Unknown group.');
    const message = await pauseGroup(g, !!b.on, can); alertLog(g + (b.on ? ': internet blocked' : ': unblocked')); return { message: message && 'Done. ' + message };
  }
  if (b.action === 'ports') { if (ports.busy) throw new Refused('The check is already running.'); checkPorts(can).catch(e => console.error('Ports:', e.message)); return {}; }
  if (b.action === 'scan') { if (look.busy) throw new Refused('The scan is already running.'); scanAll(can).catch(e => console.error('Scan:', e.message)); return {}; }
  if (b.action === 'tool') return runTool(b);
  if (b.action === 'adblock') { const mins = Number(b.minutes || 0), ok = await setAd(!!b.on, mins); alertLog('Ad blocker turned ' + (b.on ? 'on' : 'off' + (mins ? ' for ' + mins + ' minutes' : ''))); return { message: ok ? '' : 'Sent, but not confirmed yet.' }; }
  if (b.action === 'switch') return controlSwitch(b);
  const r = router(b.router); if (!r || !can(r.id)) throw new Refused('Unknown router.');
  if (b.action === 'setup') return changeSetup(r.id, b.change || {}); if (b.action === 'undo') return undoSetup(r.id, String(b.id));
  if (b.action === 'wifi') {
    if (r.kind !== 'cudy' && !native(r)) throw new Refused(r.kind === 'openwrt' ? 'Wi-Fi on this router is locked, because it can carry your internet.' : 'This app has no Wi-Fi control for this type of router.');
    if (!HA && r.kind === 'cudy') throw new Refused('This works in the Home Assistant app only.');
    if (!BANDS.includes(b.band)) throw new Refused('Bad request.');
    const mins = Number(b.minutes || 0); if (!b.on && !(mins >= 0 && mins <= 1440)) throw new Refused('Choose a time up to 24 hours.');
    const others = settings.jobs.filter(j => j.router !== r.id || j.band !== b.band);
    // The timer is saved before the Wi-Fi goes off, so it always comes back.
    settings.jobs = !b.on && mins ? [...others, { router: r.id, band: b.band, at: Date.now() + mins * 60000 }] : b.on ? settings.jobs : others;
    if (!saveSettings()) throw new Refused('The timer could not be saved, so nothing was changed.');
    let ok; try { ok = await setWifi(r.id, b.band, !!b.on); } catch (e) { if (!b.on) { settings.jobs = others; saveSettings(); } throw e; }
    if (b.on && ok) { settings.jobs = others; }
    alertLog(`${clean(r.name)}: ${b.band} Wi-Fi turned ${b.on ? 'on' : 'off' + (mins ? ' for ' + mins + ' minutes' : '')}`); saveSettings();
    return { message: ok ? '' : 'Sent, but the router has not confirmed it yet. Check again in a minute.' };
  }
  if (b.action === 'entity') {
    if (!HA || r.kind === 'openwrt') throw new Refused('This works in the Home Assistant app only.');
    const name = boxOf(r)?.items?.find(x => x.id === b.id)?.name, ok = await setItem(r, String(b.id), b.value); if (active[r.id]) active[r.id].s.slow = null;
    alertLog(`${clean(r.name)}: ${clean(name)}${b.value == null ? '' : ' ' + (b.value === true ? 'on' : b.value === false ? 'off' : clean(b.value))}`); return { message: ok ? '' : 'Sent, but the router has not confirmed it yet. Check again in a minute.' };
  }
  if (b.action === 'radio' || b.action === 'restartwifi') {
    if (r.kind !== 'openwrt' || !active[r.id]?.data) throw new Refused('Log in to this router first.');
    const { s, data } = active[r.id];
    if (b.action === 'radio') { const x = data.sets.find(y => y.id === b.radio); if (!x) throw new Refused('Unknown Wi-Fi.'); await setRadio(s, x.id, !!b.on); alertLog(`${clean(r.name)}: ${x.band} Wi-Fi ${b.on ? 'on' : 'off'}`); return {}; }
    for (const x of data.sets.filter(y => y.on)) try { await ubus(s, 'file', 'exec', { command: '/sbin/wifi', params: ['up', x.id] }); } catch (e) { if (e instanceof LoggedOut) throw new Refused('This router did not allow it.'); if (/failed/.test(e.message)) throw e; }
    s.slow = null; alertLog(clean(r.name) + ': Wi-Fi restarted'); return {};
  }
  if (b.action === 'reboot') {
    if (native(r) && active[r.id]?.data) await onRouter(r.id, KINDS[r.kind].reboot);
    else if (native(r) && !HA) throw new Refused('Log in to this router first.');
    else if (r.kind !== 'openwrt') {
      if (!HA) throw new Refused('This works in the Home Assistant app only.');
      const e = boxOf(r)?.reboot; if (!pressable(e)) throw new Refused('Home Assistant has no working restart button for this router.');
      await ha('/services/button/press', { entity_id: e.id });
    } else {
      if (!active[r.id]) throw new Refused('Log in to this router first.');
      try { await ubus(active[r.id].s, 'file', 'exec', { command: '/sbin/reboot' }); }
      catch (e) { if (e instanceof LoggedOut) throw new Refused('This router did not allow the restart.'); if (/failed/.test(e.message)) throw e; }   // no answer: it is already restarting
    }
    alertLog(clean(r.name) + ': restarted'); return {};
  }
  throw new Refused('Bad request.');
}
function logIt(title) { settings.events.unshift({ t: Date.now(), type: 'control', title, text: '' }); settings.events.length = Math.min(settings.events.length, 200); saveSettings(); }

// ---------- web server ----------
function send(res, code, data, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(data));
}
async function readJson(req, most = 4096) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw new Refused('Bad request.');
  let b = '';
  for await (const c of req) if ((b += c).length > most) throw new Refused('Request too large.');
  try { const o = JSON.parse(b); if (o && typeof o === 'object') return o; } catch {} throw new Refused('Bad request.');
}
const LOCAL = !HA && ['127.0.0.1', 'localhost', '::1'].includes(HOST);
http.createServer(async (req, res) => {
  try {
    // Home Assistant checks who you are; only its own proxy may connect.
    if (HA && (req.socket.remoteAddress || '').replace('::ffff:', '') !== INGRESS) return send(res, 403, { message: 'Open this from Home Assistant.' });
    // Other websites must not reach the saved login by pointing their name at this computer.
    if (LOCAL && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '')) return send(res, 403, { message: 'Open this page as localhost.' });
    const url = req.url.split('?')[0];
    if (req.method === 'GET' && url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': HA ? 'SAMEORIGIN' : 'DENY' });
      return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    }
    let id = /(?:^|;\s*)dash=([0-9a-f]{64})/.exec(req.headers.cookie || '')?.[1];
    const mine = HA ? null : sessions.get(id) || new Set(), can = k => !mine || mine.has(k) || open(k), member = !mine || mine.size > 0 || settings.routers.some(r => r.kind === 'other');
    if (req.method === 'GET' && url === '/api/status') { lastView = Date.now(); return send(res, 200, view(mine)); }
    if (req.method === 'GET' && url === '/api/setup') { const id = new URL(req.url, 'http://x').searchParams.get('router'); if (!router(id) || !can(id)) throw new Refused('Unknown router.'); return send(res, 200, await readSetup(id)); }
    if (req.method === 'GET' && url === '/api/code') { const id = new URL(req.url, 'http://x').searchParams.get('router'); if (router(id)?.kind !== 'netlink') throw new Refused('Unknown router.'); return send(res, 200, await hguCode(id)); }
    if (req.method === 'GET' && url === '/api/find') return send(res, 200, await findRouter());
    if (req.method === 'GET' && url === '/api/report') { if (!member) throw new Refused('Log in to a router first.'); return send(res, 200, [1, 7, 30].map(report)); }
    if (req.method === 'GET' && url === '/api/timeline') { if (!member) throw new Refused('Log in to a router first.'); return send(res, 200, timeline()); }
    if (req.method === 'GET' && ['/api/backup', '/api/history'].includes(url)) {
      if (!member) throw new Refused('Log in to a router first.');
      const mac = new URL(req.url, 'http://x').searchParams.get('mac'); if (url === '/api/history' && !isMac(mac)) throw new Refused('Unknown device.');
      return send(res, 200, url === '/api/backup' ? backup() : historyOf(mac));
    }
    if (req.method !== 'POST') return send(res, 404, { message: 'Not found' });
    const body = await readJson(req, url === '/api/restore' ? 8e6 : 4096), k = body.router;
    if (url === '/api/routers') return send(res, 200, changeRouters(body));
    if (['/api/device', '/api/control', '/api/speedtest', '/api/extras', '/api/rules', '/api/settings', '/api/restore', '/api/service', '/api/switch', '/api/homes'].includes(url)) {
      // A new, empty copy may restore a backup before its first login.
      if (!member && !(url === '/api/restore' && !settings.routers.length)) throw new Refused('Log in to a router first.');
      if (url === '/api/extras') return send(res, 200, changeExtras(body));
      if (url === '/api/switch') return send(res, 200, await changeSwitch(body));
      if (url === '/api/homes') return send(res, 200, await changeHomes(body));
      if (url === '/api/service') return send(res, 200, await changeService(body));
      if (url === '/api/rules') return send(res, 200, changeRules(body));
      if (url === '/api/settings') { await changeSettings(body); return send(res, 200, {}); }
      if (url === '/api/restore') return send(res, 200, restore(body));
      if (url === '/api/device') { changeDevice(body); return send(res, 200, {}); }
      if (url === '/api/control') return send(res, 200, await control(body, can));
      if (busyTest()) throw new Refused('A speed test is already running.');
      speedTest(); return send(res, 200, {});
    }
    if (!['/api/login', '/api/logout', '/api/forget', '/api/auto'].includes(url)) return send(res, 404, { message: 'Not found' });
    if (!router(k)) throw new Refused('Unknown router.');
    if (open(k)) throw new Refused('This router needs no login.');
    if (url === '/api/logout') {
      if (mine?.delete(k) && active[k] && ![...sessions.values()].some(m => m.has(k))) { const s = active[k].s; drop(k, ''); save(); await signOut(k, s); }
      return send(res, 200, {});
    }
    if (url === '/api/forget') { delete logins[k]; delete savedBad[k]; store('logins.json', logins); return send(res, 200, {}); }
    if (url === '/api/auto') {
      if (router(k).kind !== 'netlink') throw new Refused('Only a Netlink asks for a code.'); if (!Object.hasOwn(logins, k)) throw new Refused('Save the password first.');
      if (body.auto === true) { logins[k].auto = true; delete savedBad[k]; } else delete logins[k].auto; store('logins.json', logins);
      if (HA && logins[k].auto && !active[k]) await connect(k); return send(res, 200, {});
    }
    const self = body.auto === true && router(k).kind === 'netlink', user = String(body.user || '').trim(), password = String(body.password ?? ''), code = self ? body.saved ? AUTO : FRESH : body.code == null ? undefined : String(body.code).trim().slice(0, 12);
    if (self && !body.saved && !(body.save && canSave)) throw new Refused('To log in by itself, the app must save the password.');
    let s = null;
    if (!body.saved) {
      if (!user) throw new Refused('Enter a username.'); if (password.length > 100) throw new Refused('This password is too long.');
      s = await signIn(k, password, user, code);
      if ((body.save ?? HA) && canSave) await saveLogin(k, user, password, self);
      else if (body.save === false && Object.hasOwn(logins, k)) { delete logins[k]; delete savedBad[k]; store('logins.json', logins); }
    } else if (!active[k]) s = await useSaved(k, code);    // already reading this router: just show it
    else if (!loginFor(k)) throw new Refused('No login is saved for this router.');
    const old = active[k];
    if (mine) { if (!sessions.has(id)) { id = crypto.randomBytes(32).toString('hex'); sessions.set(id, new Set()); } sessions.get(id).add(k); }
    if (s) {
      clearTimeout(old?.timer); clearTimeout(retry[k]); delete rest[k]; active[k] = { s, good: Date.now() }; delete ended[k];
      if (old) signOut(k, old.s);
      await read(k);
    }
    return send(res, 200, {}, mine ? { 'Set-Cookie': `dash=${id}; HttpOnly; SameSite=Strict; Path=/` } : {});
  } catch (e) {
    if (!(e instanceof Refused)) console.error(e.message);
    send(res, e instanceof Refused ? 400 : 502, { message: e instanceof Refused ? e.message : /Home Assistant/.test(e.message) ? 'Home Assistant did not accept this.' : 'Can’t reach this router.' });
  }
}).listen(PORT, HOST, () => {
  console.log(HA ? 'My Network is running. Time here: ' + clock() : `Open http://localhost:${PORT}`);
  for (const r of settings.routers) if (HA || open(r.id)) connect(r.id);
  if (HA) listen();
  for (const x of settings.switches) startSwitch(x.id); openShare();
  check(); setInterval(check, CHECK); services(); setInterval(services, FAST ? 300 : 3000);
});
