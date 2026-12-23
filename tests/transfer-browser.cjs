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
  await send('Network.setBlockedURLs',{urls:['https://*','http://*']});
  await send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:tmp});
  await send('Page.setInterceptFileChooserDialog',{enabled:true});
  const {existsSync,renameSync,copyFileSync,mkdirSync} = require('node:fs');
  const {readBindings} = require('../transfer.js');
  const page = async name => {
    const url = pathToFileURL(resolve(__dirname,'..',name)).href;
    await send('Page.navigate',{url});
    await until(()=>evaluate("location.href==="+JSON.stringify(url)+" && document.readyState==='complete'"), name);
  };
  const dom = (selector, property) => evaluate('document.querySelector('+JSON.stringify(selector)+').'+property);
  const click = selector => dom(selector,'click()');
  const wait = (selector,property) => until(()=>dom(selector,property),selector+' '+property);
  async function choose(path, selector='#file') {
    const start=events.length;
    await click(selector);
    const opened=await until(()=>events.slice(start).find(e=>e.method==='Page.fileChooserOpened'),'file chooser');
    await send('DOM.setFileInputFiles',{files:[path],backendNodeId:opened.params.backendNodeId});
  }
  async function download(selector, name) {
    const file=join(tmp,name);
    assert.ok(!existsSync(file));
    await click(selector);
    await until(()=>existsSync(file)&&readFileSync(file).length>0,'download '+name);
    return file;
  }
  const fixture=resolve(__dirname,'fixtures/transfer/synthetic-sprint11.lst');
  const original='\uFEFF'+readFileSync(fixture,'utf8').replace(/\r?\n/g,'\r\n');
  const source=join(tmp,'synthetic.lst');
  writeFileSync(source,original);
  const resultName='dotakeys_personal.lst';
  await page('index.html');
  await choose(source);
  await wait('#modeChoice','offsetWidth');
  assert.match(await dom('#profileWarning','innerText'),/Invoker.*AbilityPrimary3/);
  await click('#chooseQuick');
  await click('#next');
  assert.equal(await dom('#download','disabled'),false);
  assert.equal(await dom('#release-AbilityPrimary3','disabled'),true);
  assert.equal(await dom('#release-AbilityPrimary3','checked'),false);
  assert.equal(await dom('#release-AbilityPrimary2QuickCast','checked'),true);
  await click('#release-AbilityPrimary2QuickCast');
  assert.match(await dom('#summary','innerText'),/будет снято: 1/);
  assert.match(await dom('#exportReview','textContent'),/Снятые общие назначения: 1.*Было: Q/);
  await click('#back');
  await click('#next');
  assert.equal(await dom('#release-AbilityPrimary2QuickCast','checked'),false);
  await click('.restoreHelp summary');
  assert.match(await dom('.restoreHelp','innerText'),/Steam Cloud/);
  await send('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true});
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,'review overflow');
  await send('Emulation.clearDeviceMetricsOverride');
  const backup=await download('#backup','dotakeys_personal.backup.lst');
  assert.deepEqual(readFileSync(backup),Buffer.from(original));
  await choose(backup,'#checkBackup');
  await wait('#backupStatus',"innerText.includes('байт в байт')");
  const output=await download('#download',resultName);
  const exported=readFileSync(output,'utf8');
  const parsed=readBindings(exported);
  assert.equal(exported.charCodeAt(0),0xfeff);
  assert.equal(parsed.flag.value,'1');
  assert.equal(parsed.abilities[0].children.length,0);
  assert.equal(parsed.abilities[1].children[0].value,'W');
  assert.equal(parsed.abilities[2].children[0].value,'E');
  assert.equal(parsed.templates.get('dragon_knight')[0].children[0].value,'Q');
  assert.ok(exported.includes(original.slice(original.indexOf('"npc_dota_hero_invoker"'),original.indexOf('"npc_dota_courier"'))));
  assert.deepEqual(readFileSync(source),Buffer.from(original));
  await choose(output,'#checkBackup');
  await wait('#backupStatus',"innerText.includes('отличаются')");
  // Only a disposable directory is used for installation and recovery.
  const testDir=join(tmp,'test-settings');
  mkdirSync(testDir);
  const installed=join(testDir,resultName);
  copyFileSync(source,installed);
  copyFileSync(output,installed);
  await click('#steps button');
  await choose(installed);
  await wait('#modeChoice','offsetWidth');
  assert.equal(await dom('#backupStatus','textContent'),'');
  assert.match(await dom('#quickCount','innerText'),/Получателей: 0/);
  renameSync(output,join(tmp,'quick.lst'));

  copyFileSync(backup,installed);
  assert.deepEqual(readFileSync(installed),readFileSync(source));
  await click('#steps button');
  await choose(installed);
  await wait('#modeChoice','offsetWidth');
  assert.doesNotMatch(await dom('#quickCount','innerText'),/Получателей: 0/);
  await click('#chooseManual');
  assert.equal(await evaluate("document.querySelectorAll('#picker [data-preview-hero=invoker]').length"),0);
  await click('#picker [data-preview-hero=axe]');
  await click('#sets .routeTabs button');
  assert.equal(await evaluate("document.querySelectorAll('#sets [title^=Invoker]').length"),0);
  await click('#sets [title^=Chen]');
  await click('#next');
  assert.match(await dom('#exportReview','textContent'),/Axe.*Было: Q.*Стало: Alt\+Q/);
  const manual=readBindings(readFileSync(await download('#download',resultName),'utf8'));
  const axe=manual.templates.get('axe');
  assert.equal(axe[0].children.find(n=>n.name==='Modifier').value,'ALT');
  assert.equal(axe.find(n=>n.name==='AbilityPrimary3').children[0].value,'E');
  await click('#steps button');
  const broken=join(tmp,'bad.lst');
  writeFileSync(broken,original.replace('"Units"','"Units" {} "Units"'));
  await choose(broken);
  await wait('#status',"textContent.includes('KeyBindings/Units')");
  assert.equal(await dom('#download','disabled'),true);
  assert.equal(await dom('#steps button:last-child','disabled'),true);

  // T56: saved clear vs empty Key, choice to retain W, and the downloaded result.
  const cleared=resolve(__dirname,'fixtures/transfer/synthetic-cleared-cast.lst');
  await choose(cleared);
  await wait('#modeChoice','offsetWidth');
  await click('#chooseQuick');
  await click('#next');
  const w='#release-AbilityPrimary2';
  assert.equal(await dom(w,'disabled'),false);
  assert.equal(await dom(w,'checked'),true);
  assert.equal(await dom('#release-AbilityPrimary3','disabled'),true);
  assert.match(await dom('#sharedReview','innerText'),/Dragon Knight.*останется без клавиши/);
  await click('#release-AbilityPrimary1');
  await click(w);
  assert.match(await dom('#summary','innerText'),/будет снято: 0/);
  assert.doesNotMatch(await dom('#exportReview','textContent'),/Снятые общие назначения/);
  await click(w);
  assert.match(await dom('#exportReview','textContent'),/Снятые общие назначения: 1.*Было: W/);
  renameSync(join(tmp,resultName),join(tmp,'manual.lst'));
  const checked=readBindings(readFileSync(await download('#download',resultName),'utf8'));
  const field=(records,name)=>records.find(n=>n.name===name).children.find(n=>n.name==='Key')?.value;
  assert.equal(field(checked.abilities,'AbilityPrimary2'),undefined);
  assert.equal(field(checked.abilities,'AbilityPrimary2AutoCast'),'w');
  assert.equal(field(checked.abilities,'AbilityPrimary3'),'E');
  assert.equal(field(checked.templates.get('axe'),'AbilityPrimary2'),'W');
  const block=checked.profilesById.get('dragon_knight');
  assert.ok(readFileSync(cleared,'utf8').includes(checked.source.slice(block.start,block.end)));
  await page('guide.html');
  assert.match(await dom('#result','textContent'),/Chen.*Alt\+Q.*Dragon Knight.*Q/);
  assert.deepEqual(events.filter(e=>e.method==='Runtime.exceptionThrown').map(e=>e.params.exceptionDetails.text),[]);
}

async function main() {
  const browser = process.argv[2];
  if (!browser) throw new Error('Pass the path to Chrome, Edge or Chromium.');
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'bindforge-transfer-'));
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
    console.log('T55–T56: backup, verification, selective export, cleared Cast, reimport, manual transfer, blocking, guide and narrow layout passed.');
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
