// Run with Node 24 and a Chromium executable passed as the first argument.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdtempDisposableSync, readFileSync, writeFileSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join, resolve} = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {pathToFileURL} = require('node:url');

async function until(get, description) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const result = await get();
    if (result) return result;
    await delay(50);
  }
  throw new Error(`Timed out: ${description}`);
}

async function connect(endpoint) {
  const socket = new WebSocket(endpoint);
  await Promise.race([
    once(socket, 'open'),
    once(socket, 'error').then(([error]) => { throw error; })
  ]);
  let nextId = 0;
  const pending = new Map();
  const events = [];
  socket.addEventListener('message', ({data}) => {
    const message = JSON.parse(data);
    if (!message.id) {
      events.push(message);
      return;
    }
    const {resolve, reject, timer} = pending.get(message.id);
    clearTimeout(timer);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => reject(new Error(`Timed out: ${method}`)), 6000);
    pending.set(id, {resolve, reject, timer});
    socket.send(JSON.stringify({id, method, params}));
  });
  return {send, events, close: () => socket.close()};
}

async function testPage(cdp, tmp) {
  const {send, events} = cdp;
  async function evaluate(expression) {
    const {result, exceptionDetails} = await send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true, userGesture: true
    });
    assert.equal(exceptionDetails, undefined, result.description);
    return result.value;
  }

  await send('Page.enable');
  await send('Network.enable');
  await send('Runtime.enable');
  const url = pathToFileURL(resolve(__dirname, '../analytics.html')).href;
  await send('Page.navigate', {url});
  await until(() => evaluate("location.href.endsWith('/analytics.html') && document.readyState === 'complete'"), 'page load');
  assert.equal(await evaluate("document.querySelector('#session').hidden"), true);
  assert.equal(await evaluate("document.querySelector('#open-comparison').hidden"), true);
  assert.equal(await evaluate("typeof RecorderAnalytics"), 'object');
  await send('Page.setInterceptFileChooserDialog', {enabled: true});
  events.length = 0;

  async function choose(files, button = 'open-file') {
    const previous = events.length;
    await evaluate(`document.getElementById(${JSON.stringify(button)}).click()`);
    const opened = await until(() => events.slice(previous).find(event =>
      event.method === 'Page.fileChooserOpened'), 'file chooser');
    await send('DOM.setFileInputFiles', {files, backendNodeId: opened.params.backendNodeId});
  }
  const cell = id => evaluate(`document.getElementById(${JSON.stringify(id)}).textContent`);
  const mapKey = id => JSON.stringify(`#activity-map [data-key="${id}"]`);
  async function selectMapKey(id) {
    await evaluate(`document.querySelector(${mapKey(id)}).focus()`);
    assert.equal(await evaluate(`document.activeElement === document.querySelector(${mapKey(id)})`), true);
    const space = {key: ' ', code: 'Space', windowsVirtualKeyCode: 32, nativeVirtualKeyCode: 32};
    await send('Input.dispatchKeyEvent', {type: 'keyDown', text: ' ', ...space});
    await send('Input.dispatchKeyEvent', {type: 'keyUp', ...space});
    assert.equal(await evaluate(`document.querySelector(${mapKey(id)}).getAttribute('aria-pressed')`), 'true');
  }
  const current = resolve(__dirname, 'fixtures/analytics/session-v2.json');
  const legacy = resolve(__dirname, 'fixtures/analytics/session-v1.json');
  const originals = [current, legacy].map(file => readFileSync(file));
  const usageRows = () => evaluate(`[...document.querySelectorAll('#usage-rows tr')].map(row =>
    [...row.cells].map(cell => [...cell.childNodes].map(node => node.textContent).join(' ')))`);
  const holdLabels = () => evaluate("[...document.querySelectorAll('#holds-rows th')].map(th => th.textContent)");
  async function sortHolds(id, value) {
    await evaluate(`(() => {
      const select = document.getElementById('${id}');
      select.value = '${value}';
      select.dispatchEvent(new Event('change', {bubbles: true}));
    })()`);
  }

  for (const [file, name] of [[current, 'session-v2.json'], [legacy, 'session-v1.json']]) {
    await choose([file]);
    await until(async () => await cell('session-name') === name, 'session loaded');
    assert.equal(await cell('active-time'), '0,440 с');
    assert.equal(await cell('total-downs'), '2');
    assert.equal(await cell('rate'), '272,7');
    assert.equal(await cell('gaps'), '3');
    assert.equal(await cell('gap-time'), '0,060 с суммарно');
    assert.match(await cell('quality'), /Запись неполная.*не подтверждена/);
    assert.equal(await cell('chords-rows'), 'Левый Alt + Q1');
    await selectMapKey('key.10');
    assert.match(await cell('map-holds'), /В среднем 120 мс · Суммарно 0,120 с · Завершено 1 · Прервано 0/);
    assert.deepEqual(await usageRows(), [['Без модификаторов', '0 0%'], ['Левый Alt + Q', '1 100%']]);
    assert.equal(await cell('usage-summary'), 'С модификаторами · 1 (100%)');
    await selectMapKey('key.38');
    assert.deepEqual(await usageRows(), [['Левый Alt + Q', '1 100%']]);
    assert.match(await cell('map-holds'), /В среднем 140 мс/);
    assert.deepEqual(await holdLabels(), ['Левый Alt', 'Q']);
  }
  assert.equal(await evaluate("document.getElementById('activity-map').dataset.mode"), 'single');
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.10')}).dataset.level`), '5');
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.11')}).dataset.level`), '0');
  assert.equal(await evaluate(`getComputedStyle(document.querySelector(${mapKey('key.10')})).backgroundColor !==
    getComputedStyle(document.querySelector(${mapKey('key.11')})).backgroundColor`), true);
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.0E')}).offsetWidth >
    document.querySelector(${mapKey('key.10')}).offsetWidth`), true);
  await selectMapKey('key.38');
  assert.equal(await cell('map-details'), 'Левый Alt · Нажатия — 1');
  await selectMapKey('key.E0.38');
  assert.equal(await cell('map-details'), 'Правый Alt · Нажатия — 0');
  assert.equal(await evaluate("document.getElementById('usage-table').hidden"), true);
  assert.deepEqual(await usageRows(), []);
  assert.match(await cell('map-holds'), /В среднем Нет данных/);

  await choose([]);
  assert.equal(await cell('session-name'), 'session-v1.json');
  const invalid = join(tmp, 'broken.json');
  writeFileSync(invalid, '{"schemaVersion":2,');
  await choose([invalid]);
  await until(() => cell('import-error'), 'invalid import error');
  assert.match(await cell('import-error'), /некорректный файл/);
  assert.equal(await cell('session-name'), 'session-v1.json');
  assert.equal(await cell('total-downs'), '2');

  const interrupted = join(tmp, 'interrupted.json');
  const cut = JSON.parse(originals[0]);
  Object.assign(cut.keys[0], {completedHolds: 0, interruptedHolds: 1, totalHoldMs: 0});
  writeFileSync(interrupted, JSON.stringify(cut));
  await choose([interrupted]);
  await until(async () => await cell('session-name') === 'interrupted.json', 'interrupted hold');
  await selectMapKey('key.10');
  assert.match(await cell('map-holds'), /Нет данных · Суммарно 0 с · Завершено 0 · Прервано 1/);
  assert.match(await cell('holds-rows'), /Нет данных/);
  const zero = join(tmp, 'zero.json');
  const session = JSON.parse(originals[0]);
  session.keys = [];
  session.chords = [];
  session.activeMs = 0;
  session.focusGaps = [{startOffsetMs: 0, endOffsetMs: 500, reason: 'paused'}];
  session.quality.failureCode = 'NO_CONFIRMED_INPUT';
  writeFileSync(zero, JSON.stringify(session));
  await choose([zero]);
  await until(async () => await cell('session-name') === 'zero.json', 'zero session loaded');
  assert.equal(await cell('active-time'), '0 с');
  assert.equal(await evaluate("document.getElementById('holds-table').hidden"), true);
  assert.deepEqual(await holdLabels(), []);
  assert.equal(await cell('rate'), 'Частота недоступна');
  assert.equal(await cell('import-error'), '');
  assert.equal(await evaluate("!document.querySelector('#keys-empty').hidden && !document.querySelector('#chords-empty').hidden"), true);

  const many = join(tmp, 'many.json');
  const large = JSON.parse(originals[0]);
  large.keys = Array.from({length: 101}, (_, index) => ({
    physicalId: 'key.E1.' + index.toString(16).toUpperCase().padStart(2, '0'),
    downs: 1, completedHolds: 1, interruptedHolds: 0, totalHoldMs: 0
  }));
  large.chords = [];
  writeFileSync(many, JSON.stringify(large));
  await choose([many]);
  await until(async () => await cell('session-name') === 'many.json', 'long ranking loaded');
  assert.equal(await evaluate("document.querySelector('#keys-rows').rows.length"), 100);
  assert.equal((await holdLabels()).length, 100);
  await evaluate("document.querySelector('#holds-more').click()");
  assert.equal((await holdLabels()).length, 101);
  await evaluate("document.querySelector('#keys-more').click()");
  assert.equal(await evaluate("document.querySelector('#keys-rows').rows.length"), 101);
  assert.equal(await evaluate("document.querySelector('#keys-more').hidden"), true);
  assert.equal(await evaluate("document.activeElement === document.querySelector('#keys-rows').lastElementChild"), true);

  await choose([current]);
  await until(async () => await cell('session-name') === 'session-v2.json', 'previous file can be selected again');
  await send('Emulation.setDeviceMetricsOverride', {width: 320, height: 800, deviceScaleFactor: 1, mobile: false});
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.rankings')).display"), 'grid');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.equal(await evaluate("document.querySelector('.map-scroll').scrollWidth > document.querySelector('.map-scroll').clientWidth"), true);

  // Hold a read while a later file finishes to exercise the asynchronous UI state.
  await evaluate(`(() => {
    const read = File.prototype.arrayBuffer;
    window.delayedReadName = 'broken.json';
    File.prototype.arrayBuffer = function () {
      if (this.name === window.delayedReadName) {
        return new Promise(resolve => {
          window.releaseOldRead = async () => resolve(await read.call(this));
        });
      }
      return read.call(this);
    };
  })()`);
  await choose([invalid]);
  await until(() => evaluate("typeof window.releaseOldRead === 'function'"), 'first read pending');
  await choose([zero]);
  await until(async () => await cell('session-name') === 'zero.json', 'newer session loaded');
  await evaluate('window.releaseOldRead()');
  assert.equal(await cell('import-error'), '');
  assert.equal(await cell('session-name'), 'zero.json');

  function writeMeasurement(name, sample, activeMs, status) {
    const data = JSON.parse(sample);
    data.keys[0].downs = data.keys[0].completedHolds = 12;
    data.keys[0].totalHoldMs = 12 * (data.schemaVersion === 1 ? 120 : 95);
    if (data.schemaVersion === 1) {
      data.keys.push({physicalId: 'mouse.button1', downs: 2, completedHolds: 2, interruptedHolds: 0, totalHoldMs: 300, repeatMakes: 0});
    } else {
      data.keys.push({physicalId: 'key.E1.3B', downs: 3, completedHolds: 3, interruptedHolds: 0, totalHoldMs: 0});
    }
    data.activeMs = activeMs;
    data.elapsedMs = data.quality.lastCheckpointOffsetMs = activeMs + 60;
    data.focusGaps = [{startOffsetMs: activeMs, endOffsetMs: activeMs + 60, reason: 'paused'}];
    data.endedUtc = new Date(Date.parse(data.startedUtc) + data.elapsedMs).toISOString();
    data.quality.status = status;
    data.quality.focusUncertain = status === 'partial' ? 1 : 0;
    const file = join(tmp, name);
    writeFileSync(file, JSON.stringify(data));
    return file;
  }

  const short = writeMeasurement('short-v1.json', originals[1], 60000, 'partial');
  const long = writeMeasurement('long-v2.json', originals[0], 120000, 'complete');
  const comparisonFiles = [short, long, zero];
  const savedComparisons = comparisonFiles.map(file => readFileSync(file));
  const comparisonNames = () => evaluate("[...document.querySelectorAll('#comparison-sessions .file-name')].map(node => node.textContent)");
  const comparisonRow = (kind, label) => evaluate(`(() => {
    const body = document.getElementById(${JSON.stringify('compare-' + kind + '-rows')});
    const row = [...body.rows].find(row => row.cells[0].textContent === ${JSON.stringify(label)});
    const [title, first, second, delta] = row.cells;
    return [title.textContent, first.firstChild.textContent, first.lastElementChild.textContent,
      second.firstChild.textContent, second.lastElementChild.textContent, delta.textContent];
  })()`);

  await evaluate("window.delayedReadName = ''");
  await choose([short]);
  await until(async () => await cell('session-name') === 'short-v1.json', 'first comparison file loaded');
  assert.deepEqual(await holdLabels(), ['ЛКМ', 'Левый Alt', 'Q']);
  await sortHolds('hold-metric', 'total');
  assert.deepEqual(await holdLabels(), ['Q', 'ЛКМ', 'Левый Alt']);
  await sortHolds('hold-order', 'asc');
  assert.deepEqual(await holdLabels(), ['Левый Alt', 'ЛКМ', 'Q']);
  await sortHolds('hold-order', 'desc');
  await sortHolds('hold-metric', 'mean');
  await choose([long], 'open-comparison');
  await until(async () => (await comparisonNames())[1] === 'long-v2.json', 'comparison loaded');
  assert.deepEqual(await comparisonNames(), ['short-v1.json', 'long-v2.json']);
  assert.equal(await evaluate("document.getElementById('session').hidden && !document.getElementById('comparison').hidden"), true);
  assert.deepEqual(await comparisonRow('keys', 'Q'), ['Q', '12', '12,0 / мин', '12', '6,0 / мин', '−6,0']);
  assert.deepEqual(await comparisonRow('chords', 'Левый Alt + Q'), ['Левый Alt + Q', '1', '1,0 / мин', '1', '0,5 / мин', '−0,5']);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.session-card .active')].map(node => node.textContent)"), ['1 мин', '2 мин']);
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.session-card .gap-summary')].map(node => node.textContent)"), ['1 · 0,060 с суммарно', '1 · 0,060 с суммарно']);
  assert.match(await evaluate("document.querySelector('.session-card .recording-quality').textContent"), /Запись неполная/);
  assert.equal(await evaluate("document.querySelector('.session-card:nth-child(2) .recording-quality').textContent"), 'Запись завершена');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.equal(await evaluate("document.getElementById('activity-map').parentElement.id"), 'compare-map');
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.10')}).dataset.direction`), 'decrease');
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.10')}).querySelector('.map-direction').textContent`), '−');
  assert.deepEqual(await comparisonRow('keys', 'key.E1.3B'), ['key.E1.3B', '0', '0,0 / мин', '3', '1,5 / мин', '+1,5']);
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.E1.3B')}) === null`), true);
  await selectMapKey('mouse.button1');
  assert.match(await cell('map-holds'), /150 мс.*Нет данных.*Разница средних — Нет данных/);
  await sortHolds('hold-side', 'second');
  assert.deepEqual(await holdLabels(), ['Левый Alt', 'Q', 'key.E1.3B', 'ЛКМ']);
  assert.equal(await evaluate("document.querySelector('#holds-rows').rows[1].lastElementChild.textContent"), '−25 мс');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  assert.match(await cell('map-details'), /^ЛКМ · Первая — 2 .*Разница — −2,0 \/ мин$/);
  await selectMapKey('key.10');
  assert.equal(await cell('map-details'), 'Q · Первая — 12 (12,0 / мин) · Вторая — 12 (6,0 / мин) · Разница — −6,0 / мин');
  assert.match(await cell('map-holds'), /120 мс.*95 мс.*Разница средних — −25 мс/);

  await choose([], 'open-comparison');
  await choose([invalid], 'open-comparison');
  await until(() => cell('comparison-error'), 'second file error');
  assert.deepEqual(await comparisonNames(), ['short-v1.json', 'long-v2.json']);
  await choose([invalid]);
  await until(() => cell('import-error'), 'first file error while comparing');
  assert.deepEqual(await comparisonNames(), ['short-v1.json', 'long-v2.json']);
  assert.deepEqual(await comparisonRow('keys', 'Q'), ['Q', '12', '12,0 / мин', '12', '6,0 / мин', '−6,0']);

  await choose([zero], 'open-comparison');
  await until(async () => (await comparisonNames())[1] === 'zero.json', 'zero-duration comparison');
  assert.equal(await cell('comparison-error'), '');
  assert.equal(await evaluate("document.getElementById('comparison-unavailable').hidden"), false);
  assert.deepEqual(await comparisonRow('keys', 'Q'), ['Q', '12', '12,0 / мин', '0', '—', '—']);
  assert.equal(await evaluate("document.getElementById('map-legend').hidden && !document.getElementById('map-unavailable').hidden"), true);
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.10')}).dataset.level`), '0');
  assert.match(await cell('map-details'), /Вторая — 0 \(частота недоступна\) · Разница недоступна$/);
  assert.match(await cell('map-holds'), /Разница средних — Нет данных$/);
  assert.deepEqual((await usageRows())[1], ['Левый Alt + Q', '1 8,3%', '0 —', '—']);

  // Reads in the two slots may finish in either order. Closing cancels a pending second read.
  await evaluate("window.delayedReadName = 'short-v1.json'; window.releaseOldRead = null");
  await choose([short], 'open-comparison');
  await until(() => evaluate("typeof window.releaseOldRead === 'function'"), 'second file read pending');
  await choose([long]);
  await until(async () => (await comparisonNames())[0] === 'long-v2.json', 'first slot replaced independently');
  await evaluate('window.releaseOldRead()');
  await until(async () => (await comparisonNames())[1] === 'short-v1.json', 'second slot finishes after first');
  assert.deepEqual(await comparisonRow('keys', 'Q'), ['Q', '12', '6,0 / мин', '12', '12,0 / мин', '+6,0']);
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.10')}).dataset.direction`), 'increase');
  assert.match(await cell('map-details'), /Разница — \+6,0 \/ мин$/);
  assert.match(await cell('map-holds'), /Разница средних — \+25 мс$/);
  assert.equal(await evaluate("document.querySelector('#holds-rows').rows[2].lastElementChild.textContent"), '+25 мс');

  await evaluate("window.delayedReadName = 'zero.json'; window.releaseOldRead = null");
  await choose([zero], 'open-comparison');
  await until(() => evaluate("typeof window.releaseOldRead === 'function'"), 'read pending before closing');
  await evaluate("document.getElementById('close-comparison').click()");
  await evaluate('window.releaseOldRead()');
  assert.equal(await evaluate("document.getElementById('comparison').hidden && !document.getElementById('session').hidden"), true);
  assert.equal(await cell('session-name'), 'long-v2.json');
  assert.equal(await cell('comparison-status'), '');
  assert.deepEqual(await comparisonNames(), []);
  assert.equal(await evaluate("document.getElementById('activity-map').parentElement.id"), 'single-map');
  assert.equal(await cell('map-details'), 'Q · Нажатия — 12');
  assert.match(await cell('map-holds'), /^Удержания · В среднем 95 мс/);
  assert.equal(await evaluate("document.getElementById('hold-side').hidden"), true);
  assert.deepEqual((await usageRows())[1], ['Левый Alt + Q', '1 8,3%']);
  for (const [index, file] of comparisonFiles.entries()) assert.deepEqual(readFileSync(file), savedComparisons[index]);

  // One Alt press accompanies four Q presses and a mouse click in v1.
  const usageFiles = [short, long].map((file, i) => {
    const data = JSON.parse(readFileSync(file));
    data.keys[0].downs = data.keys[0].completedHolds = 20;
    data.chords[0].count = i ? 7 : 4;
    if (!i) data.chords.push({physicalId: 'mouse.button1', modifiers: ['key.38'], count: 1});
    const path = join(tmp, 'usage-v' + data.schemaVersion + '.json');
    writeFileSync(path, JSON.stringify(data));
    return path;
  });
  const savedUsage = usageFiles.map(file => readFileSync(file));
  await choose([usageFiles[0]]);
  await until(async () => await cell('session-name') === 'usage-v1.json', 'usage v1');
  await selectMapKey('key.38');
  assert.equal(await cell('map-details'), 'Левый Alt · Нажатия — 1');
  assert.equal(await cell('usage-summary'), 'Участия в сочетаниях · 5');
  assert.deepEqual(await usageRows(), [['Левый Alt + Q', '4 80%'], ['Левый Alt + ЛКМ', '1 20%']]);
  await selectMapKey('mouse.button1');
  assert.deepEqual(await usageRows(), [['Без модификаторов', '1 50%'], ['Левый Alt + ЛКМ', '1 50%']]);
  await choose([usageFiles[1]], 'open-comparison');
  await until(async () => (await comparisonNames())[1] === 'usage-v2.json', 'usage v2');
  assert.deepEqual((await usageRows())[1], ['Левый Alt + ЛКМ', '1 50%', '0 —', '—']);
  await selectMapKey('key.38');
  assert.deepEqual((await usageRows())[1], ['Левый Alt + ЛКМ', '1 20%', '0 0%', '−20 п. п.']);
  await selectMapKey('key.10');
  assert.deepEqual(await usageRows(), [
    ['Без модификаторов', '16 80%', '13 65%', '−15 п. п.'],
    ['Левый Alt + Q', '4 20%', '7 35%', '+15 п. п.']
  ]);
  assert.match(await cell('usage-summary'), /4 \(20%\).*7 \(35%\).*\+15 п\. п\./);
  assert.equal(await evaluate(`(() => {
    const [title, a, b, delta] = [...document.querySelector('#usage-rows').rows[1].cells]
      .map(cell => cell.getBoundingClientRect());
    return title.bottom <= a.top && a.right <= b.left && b.right <= delta.left && delta.right <= innerWidth;
  })()`), true);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  for (const [index, file] of usageFiles.entries()) assert.deepEqual(readFileSync(file), savedUsage[index]);

  const configured = resolve(__dirname, '../recorder/example-session-v3.json');
  const capsBytes = readFileSync(configured);
  const mouse = JSON.parse(capsBytes);
  mouse.altModifierPhysicalId = mouse.keys[1].physicalId = mouse.chords[0].modifiers[0] = 'mouse.button4';
  mouse.keys.push({physicalId: 'key.3A', downs: 2, completedHolds: 2, interruptedHolds: 0, totalHoldMs: 200});
  const mouseFile = join(tmp, 'side-v3.json');
  writeFileSync(mouseFile, JSON.stringify(mouse));
  await evaluate("document.getElementById('close-comparison').click()");
  await choose([configured]);
  await until(async () => await cell('session-name') === 'example-session-v3.json', 'v3 import');
  assert.equal(await cell('session-alt'), 'Alt Modifier · Caps Lock');
  assert.equal(await evaluate(`document.querySelector(${mapKey('key.3A')}).hasAttribute('data-alt')`), true);
  await selectMapKey('key.3A');
  assert.equal(await cell('map-details'), 'Caps Lock · Нажатия — 1');
  assert.match(await cell('map-holds'), /140 мс/);
  assert.deepEqual(await usageRows(), [['Caps Lock + Q', '1 100%']]);
  for (const file of [legacy, current, mouseFile]) {
    await choose([file], 'open-comparison');
    await until(async () => (await comparisonNames())[1] === file.split(/[\\/]/).pop(), 'different modifier');
    assert.equal(await evaluate("document.getElementById('alt-warning').hidden"), false);
    assert.equal(await evaluate("document.getElementById('usage-delta').hidden"), true);
    assert.match(await cell('usage-title'), /Разные роли/);
  }
  assert.deepEqual(await usageRows(), [['Caps Lock + Q', '1 100%', '—'], ['Без модификаторов', '—', '2 100%']]);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
  await selectMapKey('mouse.button4');
  assert.match(await cell('map-alt'), /Caps Lock.*Кнопка мыши 4/);
  assert.deepEqual(await usageRows(), [['Кнопка мыши 4 + Q', '—', '1 100%']]);
  await choose([configured], 'open-comparison');
  await until(async () => (await comparisonNames())[1] === 'example-session-v3.json', 'same modifier');
  assert.equal(await evaluate("document.getElementById('alt-warning').hidden"), true);
  assert.equal(await evaluate(`document.querySelector(${mapKey('mouse.button4')}).hasAttribute('data-alt')`), false);
  await selectMapKey('key.3A');
  assert.deepEqual(await usageRows(), [['Caps Lock + Q', '1 100%', '1 100%', '0 п. п.']]);
  await evaluate("document.getElementById('close-comparison').click()");
  const pad = JSON.parse(capsBytes);
  pad.altModifierPhysicalId = pad.keys[1].physicalId = pad.chords[0].modifiers[0] = 'key.47';
  const padFile = join(tmp, 'pad-v3.json');
  writeFileSync(padFile, JSON.stringify(pad));
  await choose([padFile]);
  await until(async () => await cell('session-name') === 'pad-v3.json', 'keypad modifier');
  await selectMapKey('key.47');
  assert.deepEqual(await usageRows(), [['Num 7 + Q', '1 100%']]);
  await choose([legacy]);
  await until(async () => await cell('session-name') === 'session-v1.json', 'legacy after v3');
  assert.equal(await evaluate("document.getElementById('map-alt').hidden"), true);
  assert.equal(await evaluate("document.getElementById('map-extra').childElementCount"), 0);
  assert.deepEqual(readFileSync(configured), capsBytes);

  const storage = await evaluate(`(async () => ({
    local: localStorage.length, session: sessionStorage.length,
    indexed: (await indexedDB.databases()).length,
    caches: typeof caches === 'undefined' ? 0 : (await caches.keys()).length
  }))()`);
  assert.deepEqual(storage, {local: 0, session: 0, indexed: 0, caches: 0});
  assert.equal(events.filter(event => event.method === 'Network.requestWillBeSent').length, 0);
  assert.equal(events.filter(event => event.method === 'Runtime.exceptionThrown').length, 0);
  for (const [index, file] of [current, legacy].entries()) assert.deepEqual(readFileSync(file), originals[index]);
}

async function main() {
  const browser = process.argv[2];
  if (!browser) throw new Error('Pass the path to Chrome, Edge or Chromium.');
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'bindforge-analytics-'));
  const profile = join(tmp.path, 'profile');
  const child = spawn(browser, [
    '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'
  ], {stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true});
  const stopped = once(child, 'close');
  stopped.catch(() => {});
  let logs = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { logs = (logs + chunk).slice(-2000); });
  let cdp;
  try {
    const port = await until(() => {
      if (child.exitCode !== null) throw new Error(`Browser exited (${child.exitCode}). ${logs}`);
      try {
        return readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split(/\s/)[0];
      } catch (error) {
        if (!['ENOENT', 'EBUSY'].includes(error.code)) throw error;
      }
    }, 'Chromium debugging port');
    const endpoint = `http://127.0.0.1:${port}/json/list`;
    const targets = await (await fetch(endpoint, {signal: AbortSignal.timeout(6000)})).json();
    const page = targets.find(target => target.type === 'page');
    assert.ok(page, 'Chromium did not expose a page');
    cdp = await connect(page.webSocketDebuggerUrl);
    await testPage(cdp, tmp.path);
    console.log('T36, T38, T40, T42, T44 and T46: import, comparison, map, holds, chords, Alt Modifier, mobile width and local-only processing passed.');
  } finally {
    cdp?.close();
    child.kill();
    try {
      await stopped;
    } finally {
      tmp.remove();
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
