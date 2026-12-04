'use strict';
// Ayrıştırıcı testleri: gerçek dosya adı ve gerçek log parçalarıyla.
const assert = require('assert');
const { parseScreenshotName, parseApplicationLog, parsePushLog, parseBackendLog } = require('../src/parsers');

// Gerçek ekran görüntüsü adı (kullanıcının klasöründen)
const s = parseScreenshotName('2026-09-17[23-24]_209.82, 4.66, 309.25_-0.00047, -0.99960, 0.02335, -0.01596_13.81 (0).png');
assert.ok(s, 'konumlu ad ayrıştırılmalı');
assert.deepStrictEqual(s.position, { x: 209.82, y: 4.66, z: 309.25 });
assert.strictEqual(s.takenAt, '2026-09-17 23:24');
assert.ok(s.forward.z < -0.99, 'bu görüntüde oyuncu -Z yönüne bakıyor');

// Konumsuz eski ad -> null
assert.strictEqual(parseScreenshotName('2026-09-15[21-19]_11.25 (0).png'), null);

// Gerçek application log satırı
const app = parseApplicationLog(
  '2026-12-03 18:35:52.140|1.3.5.1.48982|Info|application|scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset\n'
);
assert.deepStrictEqual(app, [{ kind: 'raid-map', time: '2026-12-03 18:35:52.140', scene: 'maps/customs_preset.bundle', nameId: 'bigmap', guess: 'customs' }]);
// Interchange sahnesinde "_preset" eki yok (json.tarkov.dev scenePath: maps/shopping_mall.bundle)
assert.strictEqual(
  parseApplicationLog('2026-12-03 18:35:52.140|1.3.5.1.48982|Info|application|scene preset path:maps/shopping_mall.bundle rcid:Interchange.scenespreset.asset')[0].scene,
  'maps/shopping_mall.bundle'
);

// Gerçek push-notifications bloğu
const push = parsePushLog(`2026-12-03 13:47:58.721|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived
{
  "type": "new_message",
  "message": {
    "type": 10,
    "text": "quest started",
    "templateId": "5c0be13186f7746f016734aa description"
  }
}
2026-12-03 13:47:58.721|1.3.5.1.48982|Info|push-notifications|NotificationMessageProcessor.ProcessMessage | Received notification: Type: ChatMessageReceived
`);
assert.strictEqual(push.length, 1);
assert.strictEqual(push[0].questId, '5c0be13186f7746f016734aa');
assert.strictEqual(push[0].status, 'started');

// Gerçek backend satırları: mod değişimi (aynı oturumda Season -> PvE)
const modes = parseBackendLog(`2026-12-03 18:25:58.758|1.3.5.1.48982|Info|backend|---> Request HTTPS, id [1]: URL: https://gw-pvp.escapefromtarkov.com/client/game/mode.
2026-12-03 18:25:59.140|1.3.5.1.48982|Info|backend|---> Request HTTPS, id [2]: URL: https://gw-pvp-season.escapefromtarkov.com/client/game/start.
2026-12-03 18:34:19.783|1.3.5.1.48982|Info|backend|---> Request HTTPS, id [80]: URL: https://gw-pve.escapefromtarkov.com/client/game/start.
`);
assert.deepStrictEqual(modes.map((m) => m.mode), ['pvp-season', 'pve']);

// Raid geçmişi: gerçek application log satırları (PvE yerel raid 18:35, iptal edilen yükleme + sunuculu raid 19:52)
const { createRaidTracker, raidDuration, mergeRaids } = require('../src/raids');
const L = (t, m) => `2026-12-03 ${t}|1.3.5.1.48982|Info|application|${m}`;
const raidLog = [
  L('18:35:52.140', 'scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset'),
  L('18:36:11.560', 'LocationLoaded:15.84 real:19.75 diff:3.91'),
  L('18:36:13.827', '[Transit] Flag:None, RaidId:6b118c6b0fbd34814c095725, Count:0, Locations:bigmap -> '),
  L('18:36:28.542', 'GC mode switched to Disabled'),
  L('18:36:42.944', 'GameStarted:41.43(0) real:51.14(0) diff:9.7'),
  L('18:48:26.107', 'GC mode switched to Enabled'),
  L('19:52:14.532', 'scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset'),
  L('19:52:28.739', 'BEClient exit'),
  L('19:52:38.716', 'scene preset path:maps/customs_preset.bundle rcid:bigmap.scenespreset.asset'),
  L('19:54:03.845', 'GameStarted:76.42(11.33) real:86.85(11.98) diff:10.43'),
  L('19:54:03.947', '[Transit] `68d68d07bb46b78afc11ff75` Count:0, EventPlayer:False'),
  L('20:13:54.304', 'GC mode switched to Enabled'),
  L('20:20:00.000', 'scene preset path:maps/woods_preset.bundle rcid:Woods.scenespreset.asset'),
  L('20:21:00.000', 'GameStarted:1(0) real:1(0) diff:0'),
].join('\n');
const tracker = createRaidTracker({ modeAt: () => 'pve' });
const raids = [];
for (const ev of parseApplicationLog(raidLog)) {
  const r = tracker.feed(ev);
  if (r) raids.push(r);
}
assert.strictEqual(raids.length, 2, 'iptal edilen yükleme raid sayılmamalı');
assert.strictEqual(raids[0].map, 'customs');
assert.strictEqual(raids[0].raidId, '6b118c6b0fbd34814c095725');
assert.strictEqual(raids[0].endReason, 'menu');
assert.strictEqual(Math.round(raidDuration(raids[0]) / 1000), 11 * 60 + 43);
assert.strictEqual(raids[1].raidId, '68d68d07bb46b78afc11ff75', 'GameStarted sonrası gelen Transit satırı da işlenmeli');
assert.strictEqual(raids[1].queued, '2026-12-03 19:52:38.716');
assert.strictEqual(tracker.current.map, 'woods', 'süren raid');
const closed = tracker.close();
assert.strictEqual(closed.endReason, 'closed');
assert.strictEqual(raidDuration(closed), null);
const merged = mergeRaids([raids[0]], [raids[0], raids[1]]);
assert.strictEqual(merged.length, 2);
assert.strictEqual(merged[0].start, '2026-12-03 19:54:03.845', 'yeniden eskiye');

console.log('Tüm ayrıştırıcı testleri geçti.');
