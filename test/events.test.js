'use strict';
// Yeni log olayları: kuyruk süresi, sunucu/bölge, bağlantı istatistiği, flea satışı, sigorta.
// Satırlar gerçek loglardan (Tarkov 1.3.5.1, 2026-12-03); flea satışı belgelenmiş yapıya göre örnek.
const assert = require('assert');
const { parseApplicationLog, parsePushLog, parseNetworkLog } = require('../src/parsers');

const app = [
  '2026-12-03 19:52:47.323|1.3.5.1.48982|Info|application|MatchingCompleted:7.26 real:10.33 diff:3.06',
  "2026-12-03 19:52:48.516|1.3.5.1.48982|Debug|application|TRACE-NetworkGameCreate profileStatus: 'Profileid: 68d68d07bb46b78afc11ff75, Status: Busy, RaidMode: Online, Ip: 212.102.48.246, Port: 17006, Location: bigmap, Sid: es-mdr02lgs021_6b1191c24716d653963bb452_03.12.26_18-58-58, GameMode: deathmatch, shortId: MLYWS7'",
  '2026-12-03 19:52:48.517|1.3.5.1.48982|Debug|application|TRACE-NetworkGameCreate 4',
  '2026-12-03 19:52:53.305|1.3.5.1.48982|Info|application|LocationLoaded:10.48 real:16.31 diff:5.83',
  '2026-12-03 18:35:51.800|1.3.5.1.48982|Info|application|MatchingCompleted:0 real:0 diff:0',
].join('\n');
const ev = parseApplicationLog(app);
const matched = ev.filter((e) => e.kind === 'matched');
assert.strictEqual(matched.length, 2);
assert.strictEqual(matched[0].queueSec, 10.33);
assert.strictEqual(matched[1].queueSec, 0, 'PvE yerel raid: kuyruk yok');
const srv = ev.find((e) => e.kind === 'server');
assert.deepStrictEqual(
  { ip: srv.ip, port: srv.port, location: srv.location, country: srv.country, city: srv.city, dc: srv.dc, shortId: srv.shortId, raidMode: srv.raidMode },
  { ip: '212.102.48.246', port: 17006, location: 'bigmap', country: 'ES', city: 'mdr', dc: 'es-mdr02lgs021', shortId: 'MLYWS7', raidMode: 'Online' }
);
assert.strictEqual(ev.find((e) => e.kind === 'loaded').loadSec, 16.31);
assert.strictEqual(ev.filter((e) => e.kind === 'server').length, 1, '"TRACE-NetworkGameCreate 4" olay değil');

const net = parseNetworkLog(
  [
    '2026-12-03 19:52:48.527|1.3.5.1.48982|Info|network-connection|Connect (address: 212.102.48.246:17006)',
    '2026-12-03 20:13:54.308|1.3.5.1.48982|Info|network-connection|Statistics (address: 212.102.48.246:17006, rtt: 81.125, lose: 0, sent: 257347, received: 130887)',
  ].join('\n')
);
assert.deepStrictEqual(net.map((e) => e.kind), ['net-connect', 'net-stats']);
assert.strictEqual(net[1].rtt, 81.125);
assert.strictEqual(net[1].lost, 0);

const flea = {
  type: 'new_message',
  eventId: 'x',
  dialogId: '5ac3b934156ae10c4430e83c',
  message: {
    _id: 'm1',
    uid: '5ac3b934156ae10c4430e83c',
    type: 4,
    dt: 1764787200,
    templateId: '5bdabfb886f7743e152e867e 0',
    systemData: { buyerNickname: 'Kartal', soldItem: '5734758f24597738025ee253', itemCount: 1 },
    items: { stash: 's', data: [{ _id: 'p', _tpl: '5449016a4bdc2d6f028b456f', upd: { StackObjectsCount: 48500 } }] },
  },
};
const push = [
  '2026-12-03 20:30:01.000|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived',
  JSON.stringify(flea, null, 2),
  '2026-12-03 20:30:01.001|1.3.5.1.48982|Info|push-notifications|NotificationMessageProcessor.ProcessMessage | Received notification: Type: ChatMessageReceived',
  '2026-12-03 20:40:01.000|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived',
  JSON.stringify({ type: 'new_message', message: { type: 4, templateId: '5bdabfe486f7743e1665df6e 0', systemData: { soldItem: '5734758f24597738025ee253', itemCount: 2 } } }),
  '2026-12-03 20:50:01.000|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived',
  JSON.stringify({ type: 'new_message', message: { type: 8, templateId: 'x', items: { data: [{}, {}, {}] }, maxStorageTime: 172800 } }),
].join('\n');
const pe = parsePushLog(push);
const sold = pe.find((e) => e.kind === 'flea-sold');
assert.ok(sold, 'flea satışı bulunmalı');
assert.strictEqual(sold.itemId, '5734758f24597738025ee253');
assert.strictEqual(sold.count, 1);
assert.strictEqual(sold.buyer, 'Kartal');
assert.deepStrictEqual(sold.pay, { RUB: 48500 });
assert.strictEqual(pe.find((e) => e.kind === 'flea-expired').count, 2);
assert.strictEqual(pe.find((e) => e.kind === 'insurance').items, 3);
assert.ok(!pe.some((e) => e.kind === 'quest'), 'flea/sigorta görev sayılmamalı');

// Oturum özeti
const os = require('os');
const path = require('path');
const { createSession } = require('../src/gamesession');
const sent = [];
const ses = createSession({ file: path.join(os.tmpdir(), `tq-session-test-${process.pid}.json`), send: (ch, p) => sent.push([ch, p]), raidMinutes: (m) => ({ customs: 35 })[m] });
for (const e of [...ev, ...net, ...pe]) ses.ingest(e, false, 'pve');
ses.ingest({ kind: 'raid-map', time: '2026-12-03 19:52:50.000', nameId: 'bigmap', guess: 'customs' }, false);
ses.ingest({ kind: 'raid-start', time: '2026-12-03 19:54:03.845' }, false);
const sum = ses.summary();
assert.strictEqual(sum.queueByMap.customs.n, 1, 'kuyruk süresi haritaya bağlanmalı (sunucu satırındaki Location)');
assert.strictEqual(sum.queueByMap.customs.avg, 10);
assert.strictEqual(sum.server.dc, 'es-mdr02lgs021');
assert.strictEqual(sum.net.rtt, 81);
assert.strictEqual(sum.raid.minutes, 35);
assert.strictEqual(sum.raid.endAt - sum.raid.startAt, 35 * 60e3);
assert.strictEqual(sum.flea.recent.length, 2);
ses.ingest({ kind: 'raid-start', time: '2026-12-03 19:54:03.845' }, false);
assert.strictEqual(sent.length, 0, 'eski olaylar bildirim üretmez');

console.log('Yeni log olayı testleri geçti.');
