const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const {maxBytes, readSession, compareSessions, keyUsage} = require('../recorder-analytics.js');
const {meanTenths, meanDifference, sortedHolds} = require('../recorder-analytics.js');
const {mapReadings} = require('../analytics-map.js');

const v1 = readFileSync(join(__dirname, 'fixtures/analytics/session-v1.json'));
const v2 = readFileSync(join(__dirname, 'fixtures/analytics/session-v2.json'));
const v3 = readFileSync(join(__dirname, '../recorder/example-session-v3.json'));
const decode = session => readSession(Buffer.from(JSON.stringify(session)));
const example = () => JSON.parse(v2);
const key = (physicalId, downs = 1) => ({
  physicalId, downs, completedHolds: downs, interruptedHolds: 0, totalHoldMs: 0
});

test('T33: v1 and v2 have identical analytics without double-counting repeats or chords', () => {
  for (const file of [v1, v2]) {
    const data = readSession(file);
    assert.equal(data.activeMs, 440);
    assert.equal(data.totalDowns, 2n);
    assert.equal(data.rateTenths, 2727n);
    assert.equal(data.gapMs, 60);
    assert.equal(data.gapCount, 3);
    assert.equal(data.quality.status, 'partial');
    assert.equal(data.quality.failureCode, null);
    assert.deepEqual(data.keys.map(row => [row.label, row.count]), [['Q', 1], ['Левый Alt', 1]]);
    assert.deepEqual(data.chords.map(row => [row.label, row.count]), [['Левый Alt + Q', 1]]);
  }
  const legacy = JSON.parse(v1);
  legacy.recorderVersion = '0.1.0';
  legacy.keys[0].repeatMakes = 400;
  assert.equal(decode(legacy).totalDowns, 2n);
});

test('T34: recovery, zero active time and a clean session without presses', () => {
  for (const file of [v1, v2]) {
    const session = JSON.parse(file);
    session.endedUtc = null;
    session.quality.crashRecovered = true;
    session.keys[0].completedHolds = 0;
    session.keys[0].totalHoldMs = 0;
    session.keys[0].interruptedHolds = 1;
    const data = decode(session);
    assert.equal(data.quality.crashRecovered, true);
    assert.equal(data.interrupted, true);
    assert.equal(data.totalDowns, 2n);
  }
  const empty = example();
  empty.keys = [];
  empty.chords = [];
  empty.quality.focusUncertain = 0;
  empty.quality.status = 'complete';
  assert.equal(decode(empty).rateTenths, 0n);
  assert.equal(decode(empty).gapCount, 3);
  empty.activeMs = 0;
  empty.focusGaps = [{startOffsetMs: 0, endOffsetMs: 500, reason: 'paused'}];
  empty.quality.status = 'partial';
  empty.quality.failureCode = 'NO_CONFIRMED_INPUT';
  assert.equal(decode(empty).rateTenths, null);
});

test('T34: physical labels, left and right modifiers, and stable ranking', () => {
  const session = example();
  session.keys = ['key.E1.3B', 'key.E0.38', 'key.38', 'key.10'].map(id => key(id));
  session.keys.push(key('mouse.button1', 2));
  session.chords = [
    {physicalId: 'mouse.button1', modifiers: ['key.E0.38'], count: 1},
    {physicalId: 'mouse.button1', modifiers: ['key.38'], count: 1}
  ];
  const data = decode(session);
  assert.deepEqual(data.keys.map(row => row.label), ['ЛКМ', 'Q', 'Левый Alt', 'Правый Alt', 'key.E1.3B']);
  assert.deepEqual(data.chords.map(row => row.label), ['Левый Alt + ЛКМ', 'Правый Alt + ЛКМ']);
});

test('T34: totals and rate rounding use exact arithmetic', () => {
  const session = example();
  const count = Number.MAX_SAFE_INTEGER;
  session.keys = [key('key.10', count), key('key.38', count)];
  assert.equal(decode(session).totalDowns, 2n * BigInt(count));
  session.keys = [key('key.10'), key('key.38')];
  session.activeMs = session.elapsedMs = session.quality.lastCheckpointOffsetMs = 96000;
  session.focusGaps = [];
  assert.equal(decode(session).rateTenths, 13n);
});

test('T35: malformed JSON, UTF-8, unknown versions and size limit', () => {
  assert.throws(() => readSession(v2.subarray(0, -20)), /корректный объект JSON/);
  assert.throws(() => readSession(Buffer.from([0xc3, 0x28])), /UTF-8/);
  assert.throws(() => readSession(Buffer.alloc(maxBytes + 1)), /16 МиБ/);
  assert.throws(() => decode({...example(), schemaVersion: 4}), /поддерживаются JSON v1, v2 и v3/i);
  assert.throws(() => decode({...example(), schemaVersion: '2'}), /целая версия/);
  const full = Buffer.alloc(maxBytes, ' ');
  v2.copy(full);
  assert.equal(readSession(full).totalDowns, 2n);
});

test('T35: duplicate raw names, including escaped and nested names', () => {
  const text = v2.toString();
  for (const input of [
    text.replace('"activeMs": 440', '"activeMs": 440, "activeMs": 440'),
    text.replace('"activeMs": 440', '"activeMs": 440, "\\u0061ctiveMs": 440'),
    text.replace('"count": 1', '"count": 1, "count": 1'),
    text.replace('"schemaVersion": 2', '"schemaVersion": 1, "schemaVersion": 2')
  ]) {
    assert.throws(() => readSession(Buffer.from(input)), /повторяется имя поля/);
  }
});

test('T35: v1/v2 shape and lexical integers', () => {
  const legacy = JSON.parse(v1);
  delete legacy.keys[0].repeatMakes;
  assert.throws(() => decode(legacy), /поля keys/);
  const current = example();
  current.keys[0].repeatMakes = 0;
  assert.throws(() => decode(current), /поля keys/);
  assert.throws(() => decode({...example(), extra: true}), /поля сессии/);
  assert.throws(() => decode({...example(), keys: {}}), /типы полей/);
  assert.throws(() => decode({...example(), wheel: [0, 0, -1, 0]}), /типы полей/);
  const fractional = v2.toString().replace('"downs": 1', '"downs": 1.00000000000000001');
  assert.throws(() => readSession(Buffer.from(fractional)), /целыми числами/);
});

test('T35: UTC requires a real date and permits repository v2 timestamp precision', () => {
  for (const startedUtc of [
    '2026-02-29T12:00:00Z', '2026-04-31T12:00:00Z', '2026-12-09T24:00:00Z',
    '2026-12-09T12:00:00+00:00', '2026-12-09T12:00:00.00000000Z', '2026-12-09T12:00:00Z\n'
  ]) {
    assert.throws(() => decode({...example(), startedUtc}), /метаданные/);
  }
  assert.equal(decode({...example(), startedUtc: '2024-02-29T12:00:00.1234567Z'}).activeMs, 440);
});

test('T35: gap, holds, chord and quality inconsistencies are rejected', () => {
  const mutations = [
    [s => s.focusGaps[2].startOffsetMs--, /интервал/],
    [s => s.activeMs++, /расходится/],
    [s => s.keys[0].downs = Number.MAX_SAFE_INTEGER + 1, /агрегат/],
    [s => s.keys[0].completedHolds = 0, /агрегат/],
    [s => s.keys.push(s.keys[0]), /агрегат/],
    [s => s.chords[0].modifiers = ['key.38', 'key.38'], /сочетание/],
    [s => s.chords[0].modifiers = ['key.E0.38'], /сочетание/],
    [s => s.chords[0].physicalId = 'key.38', /сочетание/],
    [s => s.chords[0].count = 2, /сочетание/],
    [s => {
      s.keys.push(key('key.E0.38'));
      s.chords.push({physicalId: 'key.10', modifiers: ['key.E0.38'], count: 1});
    }, /сочетание/],
    [s => {
      s.keys[0].downs = s.keys[0].completedHolds = 2;
      s.chords.push(s.chords[0]);
    }, /Повторяется сочетание/],
    [s => s.quality.status = 'complete', /качества/],
    [s => s.quality.lastCheckpointOffsetMs--, /качества/],
    [s => s.quality.failureCode = 'BAD_CODE', /качества/],
    [s => s.quality.chatMayBeIncluded = false, /качества/],
    [s => s.quality.crashRecovered = true, /качества/]
  ];
  for (const [mutate, message] of mutations) {
    const session = example();
    mutate(session);
    assert.throws(() => decode(session), message);
  }
});

function measuredSession(file, activeMs, keys, chords = []) {
  const session = JSON.parse(file);
  session.activeMs = activeMs;
  session.elapsedMs = session.quality.lastCheckpointOffsetMs = activeMs;
  session.focusGaps = [];
  session.endedUtc = new Date(Date.parse(session.startedUtc) + activeMs).toISOString();
  session.keys = keys.map(row => session.schemaVersion === 1 ? {...row, repeatMakes: 50} : row);
  session.chords = chords;
  session.quality.failureCode = activeMs === 0 ? 'NO_CONFIRMED_INPUT' : null;
  return decode(session);
}

test('T45: v3 accepts only a declared, physically selectable Alt Modifier', () => {
  const data = JSON.parse(v3);
  assert.throws(() => decode({...example(), schemaVersion: 3}));
  assert.throws(() => decode({...example(), altModifierPhysicalId: null}));
  for (const id of [null, 'key.00', 'key.80', 'key.E0.FF', 'mouse.button6', 'Caps Lock', false, {}, 'key.39']) {
    assert.throws(() => decode({...data, altModifierPhysicalId: id}));
  }
  const noChords = {...data, chords: []};
  for (const id of ['key.00', 'key.E0.00', 'key.80', 'key.E1.FF', 'mouse.button0', 'key.3A\n', 1]) {
    assert.throws(() => decode({...noChords, altModifierPhysicalId: id}), /Alt Modifier/);
  }
  assert.equal(decode({...noChords, altModifierPhysicalId: null}).altModifierPhysicalId, null);
  assert.equal(decode({...noChords, altModifierPhysicalId: 'mouse.button5'}).altModifierPhysicalId, 'mouse.button5');
  assert.throws(() => decode({...example(), schemaVersion: 3, altModifierPhysicalId: 'key.10'}), /сочетание/);
});

test('T45: v3 keyboard and mouse modifiers preserve physical counts and hold statistics', () => {
  for (const id of ['key.3A', 'key.39', 'key.38', 'key.E0.38', 'mouse.button4', 'mouse.button5']) {
    const data = JSON.parse(v3);
    data.altModifierPhysicalId = data.keys[1].physicalId = data.chords[0].modifiers[0] = id;
    data.keys[0].downs = data.keys[0].completedHolds = data.chords[0].count = 5;
    data.keys.push(key('mouse.button1', 3));
    data.chords.push({physicalId: 'mouse.button1', modifiers: [id], count: 3});
    const session = decode(data);
    assert.equal(session.totalDowns, 9n);
    assert.equal(session.holds.get(id).totalHoldMs, 140);
    assert.equal(keyUsage(id, session).summary.left, 8n);
    assert.equal(keyUsage('key.10', session).summary.firstShare, 1000n);
    assert.equal(keyUsage('mouse.button1', session).summary.firstShare, 1000n);
  }
});

test('T45: legacy Caps Lock presses retain their role in either comparison order', () => {
  const configured = readSession(v3);
  const legacy = example();
  legacy.keys.push(key('key.3A', 2));
  const ordinary = decode(legacy);
  for (const [a,b] of [[configured,ordinary], [ordinary,configured]]) {
    const result = keyUsage('key.3A', a, b);
    assert.equal(result.mixed, true);
    assert.ok(result.rows.every(row => row.delta == null && (row.left === null || row.right === null)));
    assert.equal(keyUsage('key.10', a, b).rows.length, 3);
  }
  assert.equal(keyUsage('key.3A', ordinary).modifier, false);
  assert.equal(keyUsage('key.3A', configured, configured).rows[0].delta, 0n);
});

test('T43: both versions count Q once and assign the full share to left Alt + Q', () => {
  for (const file of [v1, v2]) {
    const data = readSession(file);
    const usage = keyUsage('key.10', data);
    assert.deepEqual(usage.rows.map(r => [r.label, r.left, r.firstShare]), [
      ['Без модификаторов', 0n, 0n], ['Левый Alt + Q', 1n, 1000n]
    ]);
    assert.equal(usage.summary.firstShare, 1000n);
    assert.equal(keyUsage('key.E0.38', data).rows.length, 0);
    assert.equal(data.totalDowns, 2n);
  }
});

test('T43: a multi-modifier chord consumes only one main press', () => {
  const data = measuredSession(v2, 60000, [key('key.10', 100), key('key.38'), key('key.1D')], [
    {physicalId: 'key.10', modifiers: ['key.38'], count: 20},
    {physicalId: 'key.10', modifiers: ['key.1D'], count: 7},
    {physicalId: 'key.10', modifiers: ['key.1D', 'key.38'], count: 3}
  ]);
  const {summary, rows} = keyUsage('key.10', data);
  assert.equal(summary.left, 30n);
  assert.deepEqual(rows.map(r => [r.left, r.firstShare]), [[70n, 700n], [20n, 200n], [7n, 70n], [3n, 30n]]);
  assert.equal(keyUsage('key.38', data).summary.left, 23n);
  assert.equal(keyUsage('key.1D', data).summary.left, 10n);
});

test('T43: modifier shares use participations across mouse and keyboard, preserving sides', () => {
  const data = measuredSession(v1, 60000, [key('mouse.button1', 4), key('key.10', 3), key('key.38'), key('key.E0.38')], [
    {physicalId: 'mouse.button1', modifiers: ['key.38'], count: 2},
    {physicalId: 'mouse.button1', modifiers: ['key.E0.38'], count: 1},
    {physicalId: 'key.10', modifiers: ['key.38'], count: 3}
  ]);
  const alt = keyUsage('key.38', data);
  assert.equal(data.keys.find(k => k.id === 'key.38').count, 1);
  assert.equal(alt.summary.left, 5n);
  assert.deepEqual(alt.rows.map(r => [r.label, r.firstShare]), [['Левый Alt + Q', 600n], ['Левый Alt + ЛКМ', 400n]]);
  assert.equal(keyUsage('key.E0.38', data).summary.left, 1n);
  assert.deepEqual(keyUsage('mouse.button1', data).rows.map(r => r.firstShare), [250n, 500n, 250n]);
});

test('T43: comparison handles missing chords, missing keys and unrounded percentages', () => {
  const sample = (file, n, count) => measuredSession(file, 60000, [key('key.10', n), key('key.38')],
    count ? [{physicalId: 'key.10', modifiers: ['key.38'], count}] : []);
  const a = sample(v1, 10, 2);
  const b = sample(v2, 20, 7);
  assert.deepEqual(keyUsage('key.10', a, b).rows.map(r => r.delta), [-150n, 150n]);
  assert.equal(keyUsage('key.10', b, a).summary.delta, -150n);
  assert.equal(keyUsage('key.10', sample(v1, 3, 1), sample(v2, 3, 2)).summary.delta, 333n);
  const plain = sample(v1, 10, 0);
  assert.equal(keyUsage('key.10', plain, b).rows[1].firstShare, 0n);
  assert.equal(keyUsage('key.38', plain, b).rows[0].firstShare, null);
  const empty = measuredSession(v2, 0, []);
  const missing = keyUsage('key.10', a, empty);
  assert.ok(missing.rows.every(r => r.secondShare === null && r.delta === null));
  assert.equal(keyUsage('key.10', empty).summary.firstShare, null);
});

test('T41: both example versions preserve completed keyboard holds', () => {
  for (const file of [v1, v2]) {
    const {holds} = readSession(file);
    assert.equal(meanTenths(holds.get('key.10')), 1200n);
    assert.equal(meanTenths(holds.get('key.38')), 1400n);
    assert.equal(meanTenths(holds.get('key.E0.38')), null);
  }
});

test('T41: mouse holds exclude interruptions and distinguish zero from missing data', () => {
  for (const file of [v1, v2]) {
    const {holds} = measuredSession(file, 1000, [
      {...key('mouse.button1', 3), completedHolds: 2, interruptedHolds: 1, totalHoldMs: 191},
      {...key('mouse.button2'), completedHolds: 0, interruptedHolds: 1},
      key('mouse.button3')
    ]);
    assert.equal(meanTenths(holds.get('mouse.button1')), 955n);
    assert.equal(meanTenths(holds.get('mouse.button2')), null);
    assert.equal(meanTenths(holds.get('mouse.button3')), 0n);
    assert.equal(meanDifference(holds.get('mouse.button2'), holds.get('mouse.button1')), null);
    assert.equal(meanDifference(holds.get('mouse.button1'), undefined), null);
  }
});

test('T41: signed mean difference uses unrounded ratios, including large counts', () => {
  const a = {totalHoldMs: 120, completedHolds: 1};
  const b = {totalHoldMs: 190, completedHolds: 2};
  assert.equal(meanDifference(a, b), -250n);
  assert.equal(meanDifference(b, a), 250n);
  assert.equal(meanDifference({totalHoldMs: 1, completedHolds: 3}, {totalHoldMs: 2, completedHolds: 3}), 3n);
  const huge = {totalHoldMs: Number.MAX_SAFE_INTEGER, completedHolds: 20};
  assert.equal(meanDifference(huge, {...huge, totalHoldMs: huge.totalHoldMs - 1}), -1n);
});

test('T41: sorting by session, mean or total retains missing entries last and leaves source intact', () => {
  const short = {totalHoldMs: 90, completedHolds: 1};
  const long = {totalHoldMs: 120, completedHolds: 2};
  const rows = [
    {id: 'c', first: {totalHoldMs: 0, completedHolds: 0}},
    {id: 'b', first: long, second: short},
    {id: 'a', first: short, second: long}
  ];
  const order = (...args) => sortedHolds(rows, ...args).map(row => row.id).join('');
  assert.equal(order('first', 'mean', false), 'abc');
  assert.equal(order('first', 'mean', true), 'bac');
  assert.equal(order('second', 'mean', false), 'bac');
  assert.equal(order('first', 'total', false), 'bac');
  assert.equal(order('first', 'total', true), 'cab');
  assert.equal(order('second', 'total', true), 'bac');
  assert.deepEqual(rows.map(row => row.id), ['c', 'b', 'a']);
});

test('T37: compare v1 and v2 rates by physical key and full combination', () => {
  const first = measuredSession(v1, 60000, [key('key.10', 12), key('key.38', 4)], [
    {physicalId: 'key.10', modifiers: ['key.38'], count: 4}
  ]);
  const second = measuredSession(v2, 120000, [key('key.10', 12), key('key.E0.38', 4)], [
    {physicalId: 'key.10', modifiers: ['key.E0.38'], count: 4}
  ]);
  const result = compareSessions(first, second);
  assert.deepEqual(result.keys, [
    {id: 'key.10', label: 'Q', firstCount: 12, secondCount: 12, firstRate: 120n, secondRate: 60n, delta: -60n},
    {id: 'key.38', label: 'Левый Alt', firstCount: 4, secondCount: 0, firstRate: 40n, secondRate: 0n, delta: -40n},
    {id: 'key.E0.38', label: 'Правый Alt', firstCount: 0, secondCount: 4, firstRate: 0n, secondRate: 20n, delta: 20n}
  ]);
  assert.deepEqual(result.chords.map(row => [row.label, row.delta]), [
    ['Левый Alt + Q', -40n], ['Правый Alt + Q', 20n]
  ]);
  assert.equal(first.totalDowns, 16n);
  assert.equal(second.totalDowns, 16n);
});

test('T37: one or two zero-duration sessions keep counts and withhold the applicable rates', () => {
  const zero = measuredSession(v2, 0, []);
  const recorded = measuredSession(v1, 60000, [key('key.10', 2)]);
  assert.deepEqual(compareSessions(zero, recorded).keys, [
    {id: 'key.10', label: 'Q', firstCount: 0, secondCount: 2, firstRate: null, secondRate: 20n, delta: null}
  ]);
  assert.deepEqual(compareSessions(recorded, zero).keys, [
    {id: 'key.10', label: 'Q', firstCount: 2, secondCount: 0, firstRate: 20n, secondRate: null, delta: null}
  ]);
  assert.deepEqual(compareSessions(zero, zero), {keys: [], chords: []});
});

test('T37: delta rounds only after subtraction and equal changes are ordered by code', () => {
  const first = measuredSession(v2, 63000, [key('key.11'), key('key.10')]);
  const second = measuredSession(v2, 65000, [key('key.10'), key('key.11')]);
  assert.deepEqual(compareSessions(first, second).keys.map(({id, firstRate, secondRate, delta}) =>
    [id, firstRate, secondRate, delta]), [['key.10', 10n, 9n, 0n], ['key.11', 10n, 9n, 0n]]);

  const half = measuredSession(v2, 1200000, [key('key.10')]);
  const empty = measuredSession(v2, 1200000, []);
  assert.equal(compareSessions(half, empty).keys[0].delta, -1n);
  assert.equal(compareSessions(empty, half).keys[0].delta, 1n);
});

test('T39: the map uses one count scale for physical keys and mouse buttons', () => {
  const session = measuredSession(v2, 60000, [
    key('key.10', 10), key('key.38', 4), key('key.E0.38', 2),
    key('mouse.button1', 6), key('key.E1.3B', 100)
  ]);
  const map = mapReadings(session.keys);
  assert.deepEqual(map.get('key.10'), {id: 'key.10', label: 'Q', count: 10, level: 5, direction: 'increase'});
  assert.equal(map.get('key.38').level, 2);
  assert.equal(map.get('key.E0.38').level, 1);
  assert.equal(map.get('mouse.button1').level, 3);
  assert.equal(map.get('mouse.button5').count, 0);
  assert.equal(map.get('key.11').level, 0);
  assert.equal(map.has('key.E1.3B'), false);
  assert.equal(session.keys.find(row => row.id === 'key.E1.3B').count, 100);
});

test('T39: comparison map uses the same signed rates and magnitude scale for both directions', () => {
  const first = measuredSession(v1, 60000, [key('key.10', 12)]);
  const second = measuredSession(v2, 120000, [key('key.10', 12), key('mouse.button2', 12)]);
  const map = mapReadings(compareSessions(first, second).keys, {first: true, second: true});
  assert.equal(map.get('key.10').direction, 'decrease');
  assert.equal(map.get('mouse.button2').direction, 'increase');
  assert.equal(map.get('key.10').delta, -60n);
  assert.equal(map.get('mouse.button2').delta, 60n);
  assert.equal(map.get('key.10').level, map.get('mouse.button2').level);
  assert.deepEqual(map.get('key.11'), {
    firstCount: 0, secondCount: 0, firstRate: 0n, secondRate: 0n, delta: 0n, level: 0, direction: 'neutral'
  });
});

test('T39: zero active time suppresses comparison heat without suppressing counts', () => {
  const first = measuredSession(v2, 0, []);
  const second = measuredSession(v2, 60000, [key('key.10', 12)]);
  const map = mapReadings(compareSessions(first, second).keys, {first: false, second: true});
  assert.equal(map.get('key.10').secondCount, 12);
  assert.equal(map.get('key.10').secondRate, 120n);
  assert.equal(map.get('key.10').firstRate, null);
  assert.equal(map.get('key.10').delta, null);
  assert.equal(map.get('key.11').firstRate, null);
  assert.ok([...map.values()].every(row => row.level === 0 && row.direction === 'neutral'));
});
