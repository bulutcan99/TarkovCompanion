'use strict';
// Ekip: bir kurucu + bir katılan, yerel makinede (127.0.0.1) birbirini görüyor mu?
const assert = require('assert');
const { createSquad, cleanMember } = require('../src/squad');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // temizleme: kötü veri reddedilir
  assert.strictEqual(cleanMember({ id: 'x' }), null);
  const c = cleanMember({ id: '0123456789abcdef', name: '<b>Ali</b>', map: 'customs', pos: { x: 1, y: 2, z: 3 }, needs: [{ id: 'bad', n: 1 }, { id: '5449016a4bdc2d6f028b456f', n: 2 }] });
  assert.strictEqual(c.name, 'bAli/b');
  assert.strictEqual(c.needs.length, 1);
  const cq = cleanMember({ id: '0123456789abcdef', quests: [{ id: '5936d90786f7742b1420ba5b', left: ['5967733e86f774602332fc84', '<x>'] }, { id: 'bad id!', left: [] }, { id: '59674cd986f7744ab26e32f2' }] });
  assert.deepStrictEqual(cq.quests, [{ id: '5936d90786f7742b1420ba5b', left: ['5967733e86f774602332fc84'] }]);

  let hostSt = null;
  let memberSt = null;
  const host = createSquad({ getSelf: () => ({ name: 'Kurucu', map: 'customs', pos: { x: 10, y: 0, z: 20 }, yaw: 90, needs: [{ id: '5449016a4bdc2d6f028b456f', n: 3 }] }), onChange: (s) => (hostSt = s) });
  const member = createSquad({ getSelf: () => ({ name: 'Katılan', map: 'customs', pos: { x: -5, y: 1, z: 7 }, yaw: 0, needs: null, quests: [{ id: '5936d90786f7742b1420ba5b', left: ['5967733e86f774602332fc84'] }] }), onChange: (s) => (memberSt = s) });
  const st = await host.host(18766);
  assert.strictEqual(st.role, 'host');
  const code = `TYS1-127.0.0.1-${st.port}-${st.codes[0].code.split('-').pop()}`;
  assert.strictEqual(/Kod|code/i.test(member.join('yanlış').error), true);
  member.join(code);
  for (let i = 0; i < 40 && !(memberSt?.members.length === 2 && hostSt?.members.length === 2); i++) await wait(100);
  assert.strictEqual(hostSt.members.length, 2, 'kurucu katılanı görmeli');
  assert.strictEqual(memberSt.members.length, 2, 'katılan kurucuyu görmeli');
  const k = memberSt.members.find((m) => m.name === 'Kurucu');
  assert.deepStrictEqual(k.pos, { x: 10, y: 0, z: 20 });
  assert.strictEqual(k.needs[0].n, 3);
  const kat = hostSt.members.find((m) => m.name === 'Katılan');
  assert.strictEqual(kat.quests[0].left[0], '5967733e86f774602332fc84', 'kurucu katılanın görevlerini görmeli');
  // yanlış anahtar: 404
  const bad = createSquad({ getSelf: () => ({ name: 'X' }), onChange: () => {} });
  let badSt = null;
  const bad2 = createSquad({ getSelf: () => ({ name: 'X' }), onChange: (s) => (badSt = s) });
  bad2.join(`TYS1-127.0.0.1-${st.port}-${'0'.repeat(32)}`);
  for (let i = 0; i < 30 && !badSt?.error; i++) await wait(100);
  assert.ok(/geçersiz|invalid/i.test(badSt.error), 'yanlış kodla bağlanmamalı');
  bad.leave();
  bad2.leave();
  member.leave();
  host.leave();
  console.log('Ekip testleri geçti.');
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
