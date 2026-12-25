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
  const checkIcon = async selector=>{
    const url=await evaluate("getComputedStyle(document.querySelector("+JSON.stringify(selector)+"),'::after').backgroundImage");
    assert.match(url,/^url\("/);
    await evaluate("(()=>{const img=new Image();img.src="+JSON.stringify(url.slice(5,-2))+";return img.decode().then(()=>true)})()");
  };
  const click = selector => dom(selector,'click()');
  const setHeroKey=async(binding,code)=>{
    await click('#sets [data-binding='+binding+']');
    for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,code,key:code==='Delete'?'Delete':code.slice(3).toLowerCase()});
  };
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
  // Keep the positive selective-release scenarios on independently bound units.
  const withProfiles=(text,second)=>{
    const records='"AbilityPrimary1" { "Key" "C" } "AbilityPrimary2'+second+'" { "Key" "L" }';
    const pair='"npc_dota_courier" { '+records+' }\n"npc_dota_neutral_default" { '+records+' }';
    if(text.includes('"npc_dota_courier"'))return text.replace('"npc_dota_courier" { "AbilityPrimary1" { "Key" "C" } }',pair);
    return text.replace(/"Units"\s*\{/,match=>match+'\n'+pair);
  };
  const original='\uFEFF'+withProfiles(readFileSync(fixture,'utf8'),'QuickCast').replace(/\r?\n/g,'\r\n');
  const source=join(tmp,'synthetic.lst');
  writeFileSync(source,original);
  const resultName='dotakeys_personal.lst';
  await page('index.html');
  await checkIcon('#upload .actionCue');
  await choose(source);
  await wait('#modeChoice','offsetWidth');
  assert.equal(await evaluate("Array.from(document.querySelectorAll('.choiceGrid svg')).filter(svg=>svg.getBBox().width>100).length"),3);
  assert.match(await dom('#profileWarning','innerText'),/Invoker.*AbilityPrimary3/);
  await click('#chooseQuick');
  for(const width of [1366,320]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<500});
    assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"),'editor overflow');
    assert.ok(await evaluate(`[1,2].every(n=>{
      const buttons=Array.from(document.querySelectorAll('.slot .slotBinding:nth-child('+(n+1)+') button'));
      return buttons.length===6 && buttons.slice(0,${width===320?2:6}).every(b=>b.offsetTop===buttons[0].offsetTop);
    })`),'Cast rows misaligned');
  }
  await send('Emulation.clearDeviceMetricsOverride');
  assert.equal(await dom('#sets .emptyBinding','textContent'),'—');
  await checkIcon('#sets .emptyBinding');
  await click('#sets .emptyBinding');
  assert.equal(await dom('#sets .listening','textContent'),'Нажмите…');
  await send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
  assert.equal(await evaluate("document.querySelector('#sets .listening')"),null);
  assert.match(await dom('#sets .slotRisk','textContent'),/Выбор группы 6/);
  assert.match(await dom('#sets .commandList','textContent'),/Предмет 1/);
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
  assert.equal(await dom('#checkBackup',"classList.contains('actionCue')"),true);
  assert.equal(await dom('#backupStatus',"hasAttribute('data-error')"),false);
  assert.deepEqual(readFileSync(backup),Buffer.from(original));
  await choose(backup,'#checkBackup');
  await wait('#backupStatus',"innerText.includes('байт в байт')");
  assert.equal(await dom('#checkBackup',"classList.contains('actionCue')"),false);
  assert.equal(await dom('#backupStatus','dataset.error'),'false');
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
  assert.equal(await dom('#backupStatus','dataset.error'),'true');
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
  assert.equal(await dom('#backupStatus',"hasAttribute('data-error')"),false);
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
  if(await dom('#showKeys','offsetWidth'))await click('#showKeys');
  await setHeroKey('AbilityPrimary1','KeyW');
  assert.match(await dom('#sets .editNotice','textContent'),/W.*Слот 2.*Quick Cast.*→.*Слот 1/);
  assert.equal(await dom('#sets .updatedKey','textContent'),'W');
  assert.equal(await dom('#sets .vacatedKey','textContent'),'—');
  await click('#sets .undoEdit');
  assert.equal(await dom('#sets [data-binding=AbilityPrimary1]','textContent'),'Q');
  assert.equal(await dom('#sets [data-binding=AbilityPrimary2QuickCast]','textContent'),'W');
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
  const cleared=join(tmp,'with-cleared-cast.lst');
  writeFileSync(cleared,withProfiles(readFileSync(resolve(__dirname,'fixtures/transfer/synthetic-cleared-cast.lst'),'utf8'),''));
  await choose(cleared);
  await wait('#modeChoice','offsetWidth');
  await click('#chooseQuick');
  // T87: reproduce the empty first slot and occupied W from the player's example.
  await setHeroKey('AbilityPrimary1','Delete');
  await setHeroKey('AbilityPrimary1','KeyW');
  assert.match(await dom('#sets .editNotice','textContent'),/W.*Слот 2.*Обычный каст/);
  assert.equal(await dom('#sets .updatedKey','textContent'),'W');
  assert.equal(await dom('#sets .vacatedKey','textContent'),'—');
  await click('#sets .undoEdit');
  assert.equal(await dom('#sets [data-binding=AbilityPrimary1]','textContent'),'—');
  assert.equal(await dom('#sets [data-binding=AbilityPrimary2]','textContent'),'W');
  await setHeroKey('AbilityPrimary1','KeyQ');
  assert.equal(await evaluate("document.querySelector('#bindingConflict')"),null);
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

  // T81: incomplete coverage must remain visible even with zero explicit matches.
  for(const mode of ['Units','Quick']){
    await click('#steps button');
    await choose(resolve(__dirname,'fixtures/transfer/synthetic-sprint14.lst'));
    await wait('#modeChoice','offsetWidth');
    await click('#choose'+mode);
    if(mode==='Quick')await click('#next');
    assert.match(await dom('#unitReview [role=status]','innerText'),/неполная.*Совпадений в файле: 0/);
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.unitUnknown strong'),e=>e.innerText)"),['Курьер','All Units']);
    assert.equal(await evaluate("document.querySelectorAll('#unitReview select').length"),0);
    assert.equal(await dom('#download','disabled'),mode==='Units');
    assert.equal(await dom('#unit-group-Q',"getAttribute('aria-pressed')"),'true');
  }
  // T82: separate Cast and Quick Cast. Never fill a personal slot from All Units.
  await click('#steps button');
  await choose(resolve(__dirname,'fixtures/transfer/synthetic-sprint15.lst'));
  await wait('#modeChoice','offsetWidth');
  await click('#chooseUnits');
  const personal='[data-profile=neutral_centaur_khan]';
  assert.equal(await dom('.unitCard','dataset.profile'),'neutral_centaur_khan');
  assert.equal(await dom('[data-profile=courier] kbd','innerText'),'L');
  assert.equal(await dom('[data-profile=neutral_default] kbd','innerText'),';');
  assert.equal(await dom(personal+' td','dataset.state'),'unbound');
  assert.equal(await dom(personal+' tr:nth-child(2) td:nth-child(3)','innerText'),'B');
  assert.equal(await dom(personal+' tr:nth-child(3) .unitMatch','innerText'),'Q');
  assert.equal(await dom(personal+' select','disabled'),false);
  for(const width of [320,1366]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<500});
    assert.ok(await evaluate("Array.from(document.querySelectorAll('.unitSlots')).every(el=>el.offsetWidth && el.offsetWidth<=el.parentElement.clientWidth) && document.documentElement.scrollWidth<=innerWidth"),'unit overview overflow '+width);
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await click('#unit-group-Q');
  assert.match(await dom('#unitReview [role=status]','innerText'),/Выберите клавишу/);
  assert.equal(await dom(personal+' td','dataset.state'),'unbound');
  await click('#unit-group-Q');
  await evaluate(`(() => {
    const picker=document.querySelector('[data-profile=neutral_centaur_khan] select');
    picker.value='C';
    picker.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  assert.match(await dom('#unitReview [role=status]','innerText'),/останется совпадений: 0.*замен: 1/);
  assert.equal(await dom(personal+' .unitReplaced','innerText'),'Q');
  assert.equal(await dom(personal+' .moved kbd:last-child','innerText'),'C');
  assert.equal(await dom('#download','disabled'),false);

  const partialFile=join(tmp,'courier-only.lst');
  const source15=readFileSync(resolve(__dirname,'fixtures/transfer/synthetic-sprint15.lst'),'utf8');
  writeFileSync(partialFile,source15.slice(0,source15.indexOf('"npc_dota_neutral_default"'))+'}}');
  await click('#steps button');
  await choose(partialFile);
  await wait('#modeChoice','offsetWidth');
  await click('#chooseUnits');
  assert.equal(await dom('.unitUnknown strong','innerText'),'All Units');
  assert.equal(await dom('[data-profile=courier] kbd','innerText'),'L');
  assert.match(await dom('#outcome','innerText'),/нет доступных замен/);

  // T62: export just the selected unit bindings, then use the combined flow.
  const unitsFile=resolve(__dirname,'fixtures/transfer/synthetic-sprint12.lst');
  const unitBytes=readFileSync(unitsFile);
  const selectPath=path=>'#unitReview select[data-path="'+path+'"]';
  const move=async(path,key)=>{
    const selector=JSON.stringify(selectPath(path));
    await evaluate(`(() => {
      const el=document.querySelector(${selector});
      el.value=${JSON.stringify(key)};
      if (!el.value) throw Error('Missing option');
      el.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
  };
  const courier='npc_dota_courier/AbilityPrimary1';
  const neutral='npc_dota_neutral_default/AbilityPrimary1QuickCast';
  const wolf='npc_dota_lycan_wolf1/AbilityPrimary1';
  const storm='npc_dota_brewmaster_storm/AbilityPrimary2';
  const centaur='npc_dota_neutral_centaur_khan/AbilityPrimary1';
  await click('#steps button');
  await choose(unitsFile);
  await wait('#modeChoice','offsetWidth');
  await click('#chooseUnits');
  assert.equal(await dom('#download','disabled'),true);
  assert.equal(await dom('#sharedReview','hidden'),true);
  assert.equal(await dom('#unit-group-Q',"getAttribute('aria-pressed')"),'true');
  assert.match(await dom('#unit-group-Q','innerText'),/Группа 1/);
  assert.match(await dom('#unitReview','innerText'),/слот 1 в Summons и слот 5 в All Units/);
  assert.match(await dom('#unitReview','innerText'),/All Units, слот 5 после переноса — Cast · 4/);
  assert.match(await dom('#unitReview','innerText'),/Неизвестный профиль/);
  assert.equal(await evaluate("document.querySelectorAll('#unitReview select').length"),4);
  const option=key=>dom(selectPath(courier)+' option[value="'+key+'"]','textContent');
  assert.match(await option('X'),/проверить · Предмет 1/);
  assert.equal(await option('ALT+X'),'Alt+X');
  assert.match(await option('ALT+PAGEUP'),/Выбор группы 2/);
  assert.match(await option('V'),/Способность 3/);
  assert.match(await option('F2'),/Выбор курьера/);
  assert.equal(await option('Z'),'Z');
  await move(courier,'F2');
  assert.equal(await dom('#unitReview .conflict kbd:last-child','textContent'),'F2');
  assert.match(await dom('#unitReview .unitError','textContent'),/F2.*Выбор курьера/);
  assert.equal(await dom('#download','disabled'),true);
  await click('.unitCard button');
  await click('#unit-group-W');
  assert.match(await dom('#unitReview','innerText'),/Primal Split Cancel/);
  assert.match(await dom('#unitReview','innerText'),/CTRL\+W/);
  await move(storm,'B');
  await click('.unitCard button');
  assert.equal(await dom(selectPath(storm),'value'),'');
  await move(courier,'V');
  assert.match(await dom('#outcome','textContent'),/AbilityPrimary3/);
  assert.equal(await dom('#download','disabled'),true);
  await move(courier,'Z');
  assert.equal(await dom('#unitReview .moved kbd:last-child','textContent'),'Z');
  await move(neutral,'C');
  await move(wolf,'ALT+Q');
  await move(centaur,'MOUSE4');
  assert.equal(await dom('#download','disabled'),false);
  assert.match(await dom('#exportReview','textContent'),/npc_dota_lycan_wolf1.*Стало: Alt\+Q/);
  await move(courier,'X');
  assert.equal(await dom('#download','disabled'),false);
  assert.match(await dom('#unitReview','textContent'),/Предмет 1.*Обе записи сохранятся/);
  await move(neutral,'X');
  assert.equal(await dom('#download','disabled'),true);
  assert.match(await dom('#outcome','textContent'),/Item1/);
  await move(neutral,'C');
  await move(courier,'Z');
  await send('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true});
  assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true,'unit review overflow');
  await send('Emulation.clearDeviceMetricsOverride');
  renameSync(backup,join(tmp,'sprint11-backup.lst'));
  const unitBackup=await download('#backup','dotakeys_personal.backup.lst');
  assert.deepEqual(readFileSync(unitBackup),unitBytes);
  await choose(unitBackup,'#checkBackup');
  await wait('#backupStatus',"innerText.includes('байт в байт')");
  renameSync(join(tmp,resultName),join(tmp,'cleared.lst'));
  const saved=await download('#download',resultName);
  const expected=unitBytes.toString('utf8')
    .replace('"Key" "q"','"Key" "Z"')
    .replace('"Key" "Q" //','"Key" "C" //')
    .replace('"Key" "Q" "Mode" "-1"','"Key" "MOUSE4" "Mode" "-1"')
    .replace('"Modifier" ""','"Modifier" "ALT"');
  assert.deepEqual(readFileSync(saved),Buffer.from(expected));
  assert.deepEqual(readFileSync(unitsFile),unitBytes);
  await click('#steps button');
  await choose(saved);
  await wait('#modeChoice','offsetWidth');
  await click('#chooseUnits');
  assert.equal(await dom('#unit-group-W',"getAttribute('aria-pressed')"),'false');
  assert.equal(await evaluate("document.querySelectorAll('#unitReview select').length"),0);
  assert.equal(await dom('#download','disabled'),true);
  await click('#steps button');
  await choose(unitsFile);
  await wait('#modeChoice','offsetWidth');
  await click('#chooseQuick');
  await click('#next');
  await move(courier,'D');
  await click('#unit-group-D');
  assert.equal(await dom('#download','disabled'),true);
  await click('#unit-group-D');
  assert.equal(await dom('#download','disabled'),false);
  await click('#unit-group-Q');
  await click('#unit-group-Q');
  assert.equal(await dom(selectPath(courier),'value'),'');
  await move(courier,'Z');
  await click('#back');
  await click('#next');
  assert.equal(await dom(selectPath(courier),'value'),'Z');
  renameSync(saved,join(tmp,'units-only.lst'));
  const combined=readBindings(readFileSync(await download('#download',resultName),'utf8'));
  assert.equal(field(combined.templates.get('axe'),'AbilityPrimary1'),'Q');
  // All Units only has Quick Cast for this slot. Preserve the general Cast.
  assert.equal(field(combined.abilities,'AbilityPrimary1'),'Q');
  assert.equal(field(combined.units.children.find(u=>u.name==='npc_dota_courier').children,'AbilityPrimary1'),'Z');
  // The key for Stop is taken from the imported file, even when it is not S.
  const remapped=join(tmp,'synthetic-commands.lst');
  writeFileSync(remapped,unitBytes.toString('utf8').replace('"Item1"',
    '"HeroStop" { "Key" "P" } "HeroAttack" { "Key" "S" } "ControlGroupCycle" { "Key" "TAB" } "CameraSavedPosition1" { "Key" "D" } "Item1"'));
  await click('#steps button');
  await choose(remapped);
  await wait('#modeChoice','offsetWidth');
  await click('#chooseQuick');
  await click('#sets .commandList summary');
  await click('#sets [data-binding=AbilityPrimary1]');
  for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,code:'KeyP',key:'p'});
  assert.match(await dom('#sets .slotRisk','textContent'),/P · Остановка/);
  assert.equal(await dom('#sets .commandList','open'),true);
  await click('#next');
  assert.match(await option('D'),/Позиция камеры 1/);
  assert.match(await option('S'),/проверить · Атака/);
  assert.match(await option('TAB'),/проверить · Следующий юнит/);
  await move(courier,'TAB');
  assert.equal(await dom('#download','disabled'),false);
  await move(centaur,'TAB');
  assert.equal(await dom('#download','disabled'),true);
  await move(centaur,'C');
  assert.match(await option('P'),/Остановка/);
  assert.equal(await option('ALT+P'),'Alt+P');
  await move(courier,'P');
  assert.match(await dom('#unitReview .unitError','textContent'),/P · Остановка/);
  assert.equal(await dom('#download','disabled'),true);
  await move(courier,'Z');
  assert.equal(await dom('#download','disabled'),false);
  // T85: no base profiles, no release, including after navigation and reimport.
  renameSync(join(tmp,resultName),join(tmp,'combined.lst'));
  const protectedSource=resolve(__dirname,'fixtures/transfer/synthetic-sprint16.lst');
  for(const mode of ['Quick','Manual']){
    await click('#steps button');
    await choose(protectedSource);
    await wait('#modeChoice','offsetWidth');
    await click('#choose'+mode);
    if(mode==='Manual')await click('#picker [data-preview-hero=axe]');
    await click('#next');
    await wait('#sharedReview .unitProtection','offsetWidth');
    assert.match(await dom('#summary','innerText'),/будет снято: 0/);
    assert.match(await dom('#sharedReview','innerText'),/Курьер · нет профиля.*All Units · нет профиля/);
    assert.equal(await evaluate("document.querySelectorAll('#sharedReview input:disabled:not(:checked)').length"),6);
    await send('Emulation.setDeviceMetricsOverride',{width:320,height:820,deviceScaleFactor:1,mobile:true});
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'),'protected assignments overflow');
    await send('Emulation.clearDeviceMetricsOverride');
    await click('#back');
    await click('#next');
    assert.equal(await dom('#release-AbilityPrimary2','disabled'),true);
    assert.equal(await dom('#download','disabled'),false);
    const copy=await download('#download',resultName);
    const imported=readBindings(readFileSync(copy,'utf8'));
    assert.equal(field(imported.abilities,'AbilityPrimary2'),'W');
    assert.equal(field(imported.abilities,'AbilityPrimary2QuickCast'),'T');
    assert.equal(field(imported.templates.get('axe'),'AbilityPrimary2'),'W');
    assert.ok(imported.units.children.every(n=>n.name.startsWith('npc_dota_hero_')));
    await click('#steps button');
    await choose(copy);
    await wait('#modeChoice','offsetWidth');
    await click('#chooseQuick');
    await click('#next');
    assert.equal(await dom('#release-AbilityPrimary2','disabled'),true);
    assert.equal(await dom('#release-AbilityPrimary2QuickCast','checked'),false);
    renameSync(copy,join(tmp,mode+'-protected.lst'));
  }
  // T90: actual capture, target-aware review and the verified download.
  await click('#steps button');
  const source18=resolve(__dirname,'fixtures/transfer/synthetic-sprint18.lst');
  await choose(source18);
  await wait('#modeChoice','offsetWidth');
  await click('#chooseManual');
  for(const id of ['chen','dragon_knight','axe'])await click('#picker [data-preview-hero='+id+']');
  if(await dom('#showKeys','offsetWidth'))await click('#showKeys');
  assert.match(await dom('#sets .groupInfo','textContent'),/Выбор группы 1.*Ctrl/);
  await setHeroKey('AbilityPrimary1','KeyS');
  assert.match(await dom('#sets .commandRisk','textContent'),/Остановка/);
  assert.doesNotMatch(await dom('#sets','textContent'),/ShopTabConsumables/);
  await click('#next');
  assert.match(await dom('#exportReview .commandRisk','textContent'),/Остановка.*Героев: 3/);
  assert.deepEqual((await dom('#exportReview .commandRisk p','textContent')).split(', ').sort(),['Axe','Chen','Dragon Knight']);
  await click('#back');
  if(await dom('#showKeys','offsetWidth'))await click('#showKeys');
  await click('#sets .undoEdit');
  await setHeroKey('AbilityPrimary1','KeyW');
  assert.equal(await dom('#sets [data-binding=AbilityPrimary2]','textContent'),'—');
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:820,deviceScaleFactor:1,mobile:true});
  assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth && document.querySelector('.undoEdit').offsetWidth>0"),'mobile undo');
  await click('#next');
  assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'),'personal review overflow');
  assert.equal(await dom('#download','disabled'),true);
  assert.equal(await evaluate("document.querySelector('#exportReview .commandRisk')"),null);
  assert.match(await dom('#personalReview','textContent'),/Chen.*Alt\+Q.*Стало: W/);
  assert.match(await dom('#personalReview','textContent'),/Chen.*Сохранено личное назначение · Слот 2 · Обычный каст · L/);
  assert.match(await dom('#personalReview','textContent'),/Dragon Knight.*Было: W.*Стало: Без клавиши/);
  await click('#acceptPersonalChanges');
  assert.equal(await dom('#download','disabled'),false);
  await click('#back');
  await click('#next');
  assert.equal(await dom('#download','disabled'),true);
  await click('#acceptPersonalChanges');
  await send('Emulation.clearDeviceMetricsOverride');
  const verified=readBindings(readFileSync(await download('#download',resultName),'utf8'));
  for(const id of ['chen','dragon_knight','axe']){
    assert.equal(field(verified.templates.get(id),'AbilityPrimary1'),'W');
    assert.equal(field(verified.templates.get(id),'AbilityPrimary2'),id==='chen'?'L':undefined);
  }
  assert.equal(field(verified.keys.children,'ControlGroup1'),'Q');
  assert.equal(field(verified.abilities,'AbilityPrimary2AutoCast'),'w');
  renameSync(join(tmp,resultName),join(tmp,'sprint18-result.lst'));
  await testTemplates({send,evaluate,dom,click,wait,choose,download,source18,tmp,resultName,readBindings});
  await testGuide({send,evaluate,dom,click,wait,page});
  assert.deepEqual(events.filter(e=>e.method==='Runtime.exceptionThrown').map(e=>e.params.exceptionDetails.text),[]);
}

// T27/T95: use only the public controls, including two independent file pickers.
async function testTemplates({send,evaluate,dom,click,wait,choose,download,source18,tmp,resultName,readBindings}){
  async function manual(){
    await click('#steps button');
    await choose(source18);
    await wait('#modeChoice','offsetWidth');
    await click('#chooseManual');
  }
  const tile=id=>'#picker [data-preview-hero='+id+']';
  const key=name=>dom('#sets [data-binding=Ability'+name+']','textContent');
  const setName=async name=>{
    await evaluate("document.querySelector('#templateName').value="+JSON.stringify(name));
    await click('#templateApply');
  };
  await manual();
  await click('#renameTemplate');
  await setName('Обычные герои');
  await click(tile('dragon_knight'));
  await click(tile('chen'));
  await click('#copyTemplate');
  await setName(' обычные герои ');
  assert.match(await dom('#templateError','textContent'),/уже есть/);
  await setName('Микроконтроль');
  assert.match(await dom('#setTabs','textContent'),/Обычные герои \(2\).*Микроконтроль \(0\)/);
  await click('[data-bulk=alt]');
  assert.equal(await key('Primary1'),'ALT+Q');
  await click('[data-bulk=plain]');
  assert.equal(await key('Primary1'),'Q');
  await click('.undoEdit');
  assert.equal(await key('Primary1'),'ALT+Q');
  await click('[data-bulk=press]');
  assert.equal(await key('Primary1QuickCast'),'ALT+Q');
  await click('[data-bulk=cast]');
  assert.equal(await key('Primary3'),'ALT+E');
  await click('[data-bulk=release]');
  assert.equal(await key('Primary1'),'—');
  assert.equal(await key('Primary3QuickCast'),'ALT+E');
  await click(tile('chen'));
  assert.equal(await dom(tile('chen')+' .ownerBadge','textContent'),'2');
  assert.equal(await dom(tile('dragon_knight')+' .ownerBadge','textContent'),'1');
  await click('#add');
  await evaluate("document.querySelector('#templateSource').value='chen'");
  await setName('Личный');
  assert.equal(await key('Primary2'),'L');
  await click('#deleteTemplate');
  await click('#templateCancel');
  assert.equal(await key('Primary2'),'L');
  await click('#deleteTemplate');
  await click('#templateApply');
  assert.equal(await evaluate("document.querySelectorAll('#setTabs button').length"),2);
  await evaluate("(()=>{const s=document.querySelector('#picker input');s.value='spirit';s.dispatchEvent(new Event('input'))})()");
  await click('#addFound');
  assert.ok(await evaluate("document.querySelectorAll('#templateDetails p').length>=3"));
  await click('#templateApply');
  const saved=await download('#saveTemplates','bindforge-layouts.json');
  const content=readFileSync(saved,'utf8'), layouts=JSON.parse(content).layouts;
  assert.doesNotMatch(content,/AutoCast|ChannelCancel|ControlGroup|KeyBindings|\.lst|Extra/);
  assert.deepEqual(layouts[0].heroes,['dragon_knight']);
  assert.ok(layouts[1].heroes.includes('chen')&&layouts[1].heroes.includes('storm_spirit'));
  const bad=join(tmp,'repeated-hero.json');
  layouts[0].heroes.push('chen');
  writeFileSync(bad,JSON.stringify({format:'bindforge-layouts',version:1,layouts}));
  await manual();
  await choose(bad,'#templateFile');
  await wait('#templateStatus','textContent.length');
  assert.match(await dom('#templateStatus','textContent'),/Повторное назначение/);
  assert.equal(await key('Primary1'),'Q');
  await choose(saved,'#templateFile');
  await wait('#templateDialog','open');
  await click('#templateCancel');
  assert.match(await dom('#setTabs','textContent'),/Основной/);
  await send('Emulation.setDeviceMetricsOverride',{width:320,height:820,deviceScaleFactor:1,mobile:true});
  await choose(saved,'#templateFile');
  await wait('#templateDialog','open');
  assert.ok(await evaluate("document.querySelector('#templateDialog').scrollWidth<=document.querySelector('#templateDialog').clientWidth"));
  await click('#templateApply');
  assert.equal(await key('Primary1'),'Q');
  await click('#setTabs button:last-child');
  assert.equal(await key('Primary1QuickCast'),'ALT+Q');
  assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"),'template toolbar overflow');
  await click('#showHeroes');
  assert.equal(await dom(tile('chen')+' .ownerBadge','textContent'),'2');
  assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"),'hero grid overflow');
  await send('Emulation.clearDeviceMetricsOverride');
  await click('#next');
  assert.match(await dom('#exportReview','textContent'),/Обычные герои.*Dragon Knight.*Микроконтроль.*Chen/);
  assert.equal(await dom('#download','disabled'),true);
  assert.match(await dom('#personalReview','textContent'),/Chen/);
  await click('#acceptPersonalChanges');
  const parsed=readBindings(readFileSync(await download('#download',resultName),'utf8'));
  const get=(id,name,attr='Key')=>parsed.templates.get(id).find(n=>n.name==='Ability'+name)?.children.find(n=>n.name===attr)?.value;
  assert.equal(get('dragon_knight','Primary1'),'Q');
  assert.equal(get('dragon_knight','Primary1','Modifier'),undefined);
  assert.equal(get('chen','Primary1'),undefined);
  assert.equal(get('chen','Primary2'),'L');
  assert.equal(get('chen','Primary2AutoCast'),'L');
  assert.equal(get('chen','Primary2','ChannelCancel'),'ALT');
  for(const id of ['chen','storm_spirit']){
    assert.equal(get(id,'Primary1QuickCast'),'Q');
    assert.equal(get(id,'Primary1QuickCast','Modifier'),'ALT');
    assert.equal(get(id,'Primary1QuickCast','Mode'),'2');
  }
}

// T65: use the same local links, controls and preview available to a player.
async function testGuide({send,evaluate,dom,click,wait,page}){
  const keyQ=async()=>{
    for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,code:'KeyQ',key:'q'});
  };
  const check=async(step,inline=false)=>{
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('main section:not([hidden])'),el=>el.id)"),inline?['step2','step3']:['step'+step]);
    const offset=step>3&&!await dom('#separate','checked')?1:0;
    assert.equal(await dom('#chapters [aria-current] span','textContent'),'0'+(step-offset));
    assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'),'overflow at step '+step);
    assert.ok(await evaluate("document.querySelector('footer').getBoundingClientRect().bottom<=innerHeight+1"),'navigation below viewport at '+step);
  };
  const centaur='#units article:first-child',courier='#units article:last-child';
  const chooseKey=async(unit,key)=>{
    const selector=unit+' input';
    const point=await evaluate(`(()=>{
      const input=document.querySelector(${JSON.stringify(selector)});
      input.scrollIntoView({block:'center'});
      const {x,y,width,height}=input.getBoundingClientRect();
      return {x:x+width/2,y:y+height/2};
    })()`);
    for(const type of ['mousePressed','mouseReleased']){
      await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
    }
    assert.equal(await dom(unit+' kbd','textContent'),'…');
    if(key==='mobile'){
      await send('Input.insertText',{text:'z'});
    }else{
      const code=key==='Escape'||key==='F1'?key:'Key'+key;
      for(const type of ['keyDown','keyUp'])await send('Input.dispatchKeyEvent',{type,code,key:key==='Escape'?key:key.toLowerCase()});
    }
  };
  const recipients=require('node:vm').runInNewContext(readFileSync(resolve(__dirname,'../heroes.js'),'utf8')+';roster.length-2');
  const hit=selector=>evaluate("document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect().top<document.querySelector('footer').getBoundingClientRect().top");
  await page('index.html');
  await click('.guideLink');
  await until(()=>evaluate("location.pathname.endsWith('/guide.html') && document.readyState==='complete'"),'open guide');
  await wait('#capture','readyState>=2');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#play')).animationName"),'pressKey');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#play svg')).animationName"),'pressArrow');
  assert.equal(await dom('#capture','paused'),true);
  await keyQ();
  assert.equal(await dom('#play svg','getBoundingClientRect().width'),0);
  assert.equal(await dom('#play','getAnimations({subtree:true}).length'),0);
  await wait('#capture','ended');
  assert.match(await dom('#playStatus','innerText'),/Chen.*Dragon Knight/);
  assert.equal(await evaluate("document.querySelectorAll('canvas.ready').length"),2);
  for(const separate of [false,true])for(const width of [1366,1024,768,360,320]){
    await send('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<500});
    await click('#reset');
    if(await dom('#separate','checked')!==separate)await click('#separate');
    await check(1);
    assert.ok(await evaluate(`(()=>{
      const arrow=document.querySelector('#play svg').getBoundingClientRect();
      const key=document.querySelector('#play').getBoundingClientRect();
      return arrow.width>0&&arrow.top>=0&&arrow.bottom<=key.top&&arrow.left>=key.left&&arrow.right<=key.right;
    })()`),'arrow should point to Q after reset');
    assert.equal(await dom('#result','textContent'),'');
    assert.equal(await dom('#chapters button:last-child','disabled'),true);
    await click('#next');
    await check(2);
    assert.equal(await evaluate("document.querySelectorAll('#chapters button:not([hidden])').length"),separate?6:5);
    assert.equal(await dom('#defaultKeys .strip','textContent'),'QWEDFR');
    assert.equal(await dom('#defaultKeys kbd','className'),'');
    assert.equal(await dom('#affected .personal','textContent'),'Alt+Q');
    const hero=id=>'#affected [data-hero='+id+'] ';
    const dk=hero('dragon_knight'), lina=hero('lina'), chen=hero('chen');
    assert.equal(await dom(chen+'p','textContent'),'Q не используется');
    for(const row of [dk,lina]){
      assert.equal(await dom(row+'small','textContent'),'Общие настройки');
      assert.equal(await dom(row+'.strip','textContent'),'QWEDFR');
      assert.equal(await dom(row+'kbd','className'),'');
    }
    assert.equal(await dom('#next','disabled'),true);
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#defaultKeys kbd')).backgroundColor!==getComputedStyle(document.querySelector('#affected .personal')).backgroundColor"),true);
    await click('#assign');
    assert.ok(await hit('#affected .duel'));
    assert.equal(await dom('#groupKey','innerText'),'Q');
    assert.equal(await dom('#defaultKeys .strip','textContent'),'—WEDFR');
    assert.equal(await dom('#next','disabled'),true);
    assert.ok(await hit('#personalQ'));
    for(const row of [chen,dk,lina])assert.equal(await dom(row+'p','textContent'),'Q → Выбор группы 1');
    assert.equal(await dom(dk+'.strip','textContent'),'—WEDFR');
    assert.equal(await dom(lina+'.strip','textContent'),'—WEDFR');
    assert.equal(await dom('#personalQ kbd','textContent'),'Q');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.slotTarget'),'::after').animationName"),'hintQ');
    if(!separate&&width===1366)await evaluate("Promise.all(document.querySelector('.teachQ').getAnimations({subtree:true}).map(a=>a.finished)).then(()=>true)");
    assert.equal(await dom('#next','disabled'),true);
    assert.equal(await dom(dk+'small','textContent'),'Общие настройки');
    const point=await evaluate(`(()=>{
      const {x,y,width,height}=document.querySelector('${separate?'.slotTarget':'#personalQ'}').getBoundingClientRect();
      return {x:x+width/2,y:y+height/2};
    })()`);
    assert.ok(point.y>0&&point.y<await dom('footer','getBoundingClientRect().top'));
    for(const type of ['mousePressed','mouseReleased']){
      await send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
    }
    assert.equal(await dom(dk+'small','textContent'),'Личный профиль');
    assert.equal(await dom(dk+'.strip','textContent'),'QWEDFR');
    assert.equal(await dom(dk+'.personal','textContent'),'Q');
    assert.equal(await dom(dk+'p','textContent'),'Q → Breathe Fire');
    assert.equal(await evaluate("Array.from(document.querySelectorAll('#affected [data-hero=dragon_knight] .copied'),k=>k.textContent).join('')"),'WEDFR');
    assert.match(await dom('#priorityLead','textContent'),/скопировала остальные пять/);
    assert.equal(await dom('#next','disabled'),!separate);
    assert.equal(await dom(dk+'.blocked span','textContent'),'→ Выбор группы 1');
    assert.equal(await dom(dk+'.blocked small','textContent'),'не сработает');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#affected .blocked span')).textDecorationLine"),'none');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#affected .winner')).animationName"),'takePriority');
    await check(2,!separate);
    await click('#assign');
    assert.equal(await dom('#groupKey','innerText'),'—');
    assert.equal(await dom(dk+'small','textContent'),'Общие настройки');
    await click('#assign');
    await keyQ();
    assert.equal(await dom(dk+'p','textContent'),'Q → Breathe Fire');
    assert.equal(await dom(lina+'.strip','textContent'),'—WEDFR');
    assert.equal(await dom('#defaultKeys .strip','textContent'),'—WEDFR');
    assert.equal(await dom('#groupKey','innerText'),'Q');
    for(const row of [chen,lina])assert.equal(await dom(row+'p','textContent'),'Q → Выбор группы 1');
    const transferTab='#chapters button:nth-child(4)';
    assert.equal(await dom(transferTab,'disabled'),true);
    await click(separate?'#next':'#toManual');
    await check(separate?3:2,!separate);
    assert.equal(await dom('#next','disabled'),true);
    await click('#next');
    await click(transferTab);
    await check(separate?3:2,!separate);
    const count=selector=>evaluate('document.querySelectorAll('+JSON.stringify(selector)+').length');
    assert.equal(await count('#manual button'),recipients+2);
    assert.equal(await count('#manual [data-state=missing]'),recipients);
    assert.equal(await dom('#manualCount','innerText'),'Без профиля · '+recipients);
    assert.equal(await dom('#queueFaces img','dataset.hero'),'lina');
    const border=selector=>evaluate('getComputedStyle(document.querySelector('+JSON.stringify(selector)+')).borderTopColor');
    assert.equal(await border('#manual [data-hero=axe]'),'rgb(202, 116, 103)');
    await click('#manual [data-hero=dragon_knight]');
    assert.equal(await dom('#configure','disabled'),true);
    await click('#manual [data-hero=axe]');
    assert.equal(await dom('#queueFaces img','dataset.hero'),'axe');
    assert.equal(await dom('#manualPreview .strip','textContent'),'—WEDFR');
    await click('#configure');
    assert.equal(await dom('#manualPreview .strip','textContent'),'QWEDFR');
    assert.equal(await dom('#manual [data-hero=axe] span','innerText'),'Q');
    assert.equal(await border('#manual [data-hero=axe]'),'rgb(145, 202, 159)');
    assert.equal(await dom('#manual [data-hero=lina] span','innerText'),'—');
    assert.equal(await dom('#manualCount','innerText'),'Без профиля · '+(recipients-1));
    assert.equal(await count('#queueFaces [data-hero=axe]'),0);
    assert.equal(await dom('#queueCount','textContent'),String(recipients-1));
    await click('#undoManual');
    assert.equal(await dom('#queueCount','textContent'),String(recipients));
    assert.equal(await count('#manual [data-state=missing]'),recipients);
    assert.equal(await dom(transferTab,'disabled'),true);
    assert.equal(await dom('#next','disabled'),true);
    await evaluate("document.querySelector('#configure').scrollIntoView({block:'center'})");
    await keyQ();
    assert.equal(await dom('#manual [data-hero=lina] span','textContent'),'Q');
    assert.equal(await dom(lina+'.winner','textContent'),'Q → Первая способность');
    assert.equal(await count(lina+'.crowd img'),7);
    assert.equal(await dom(lina+'.blocked small','textContent'),'не сработает');
    assert.equal(await dom(transferTab,'disabled'),false);
    await click('#configure');
    assert.equal(await dom(transferTab,'disabled'),true);
    assert.equal(await dom(lina+'p','textContent'),'Q → Выбор группы 1');
    assert.equal(await dom('#queueFaces img','dataset.hero'),'lina');
    await click('#configure');
    assert.equal(await dom('#next','disabled'),false);
    await click(transferTab);
    await check(4);
    await click('#back');
    await check(separate?3:2,!separate);
    await click('#next');
    await check(4);
    await click('#setup summary');
    assert.match(await dom('#setup','innerText'),/Распределить героев вручную.*Alt\+Q/);
    await check(4);
    await click('#setup summary');
    assert.equal(await dom('#next','disabled'),true);
    assert.equal(await dom('#sharedKeys','textContent'),'—WEDFR');
    assert.equal(await dom('#transferPreview .strip','textContent'),'—WEDFR');
    assert.equal(await count('#profiles [data-state=missing]'),recipients);
    assert.match(await dom('#step4 .authorKeys','textContent'),/Q W E R Группы\s*D Позиция камеры\s*F Все остальные юниты/);
    assert.equal(await count('#step4 input[type=checkbox]'),0);
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#castPreset option'),o=>o.value)"),['press','release','cast','custom']);
    assert.equal(await dom('#customCast','hidden'),true);
    assert.match(await dom('#transferLead','innerText'),/шаблон для героев без личного профиля/);
    await click('#transfer');
    assert.ok(await hit('#profiles [data-hero=abaddon]'));
    // T71: the original assignments survive until the last new profile is filled.
    assert.equal(await dom('#step4','dataset.phase'),'copy');
    assert.equal(await dom('#sharedKeys','textContent'),'—WEDFR');
    assert.equal(await count('#profiles [data-state=missing]'),recipients);
    if(!separate&&(width===1366||width===360)){
      assert.equal(await dom('#transferPreview','getAnimations({subtree:true}).length'),6);
      await wait('#step4',"dataset.phase==='profiles'");
      const pending=await count('#profiles [data-state=missing]');
      assert.ok(pending>0&&pending<recipients);
      assert.equal(await dom('#sharedKeys','textContent'),'—WEDFR');
      for(const id of ['chen','dragon_knight']){
        assert.equal(await dom('#profiles [data-hero='+id+']','getAnimations().length'),0);
      }
      await wait('#step4',"dataset.phase==='clear'");
      assert.equal(await count('#profiles [data-state=missing]'),0);
      await wait('#step4',"dataset.phase===undefined");
    }else{
      await click('#transfer');
      assert.equal(await count('#step4[data-phase]'),0);
      assert.equal(await count('#profiles [data-state=missing]'),recipients);
      assert.equal(await dom('#sharedKeys','textContent'),'—WEDFR');
      await click('#transfer');
      await click('#profiles [data-hero=lina]');
    }
    assert.equal(await count('#profiles[aria-busy]'),0);
    assert.match(await dom('#transferLead','innerText'),/способности остались на своих клавишах/);
    assert.equal(await dom('#transferPreview .strip','textContent'),'QWEDFR');
    assert.equal(await dom('#sharedKeys','textContent'),'——————');
    if(width===1366){
      await click('#transfer');
      await click('#profiles [data-hero=chen]');
      await click('#transfer');
      assert.equal(await dom('#transferPreview','getAnimations({subtree:true}).length'),0);
      assert.equal(await dom('#transferPreview .strip','textContent'),'Alt+QWEDFR');
      await click('#back');
      await click(transferTab);
      assert.equal(await count('#step4[data-phase]'),0);
      assert.equal(await dom('#sharedKeys','textContent'),'——————');
      await click('#transfer');
      await click('#profiles [data-hero=lina]');
      await click('#transfer');
    }
    for(const [value,mark] of [['release','↑'],['cast','К']]){
      await evaluate(`(()=>{const preset=document.getElementById('castPreset');preset.value='${value}';preset.dispatchEvent(new Event('change'))})()`);
      assert.equal(await dom('#next','disabled'),true);
      assert.equal(await count('#step4[data-phase]'),0);
      assert.equal(await count('#profiles [data-state=missing]'),recipients);
      assert.equal(await dom('#sharedKeys','textContent'),'—WEDFR');
      await click('#transfer');
      await click('#profiles [data-hero=lina]');
      assert.equal(await dom('#sharedKeys','textContent'),'——————');
      assert.equal(await evaluate("Array.from(document.querySelectorAll('#transferPreview kbd'),k=>k.dataset.mode).join('')"),mark.repeat(6));
    }
    await evaluate("(()=>{const s=document.getElementById('castPreset');s.value='custom';s.dispatchEvent(new Event('change'))})()");
    await check(4);
    assert.equal(await dom('#customCast','hidden'),false);
    assert.equal(await count('#castGrid input:checked'),6);
    await click('#castGrid input[name=slot0][value=release]');
    await click('#castGrid input[name=slot1][value=cast]');
    await click('#castGrid input[name=slot5][value=cast]');
    await click('#transfer');
    await click('#profiles [data-hero=lina]');
    assert.equal(await evaluate("Array.from(document.querySelectorAll('#transferPreview kbd'),k=>k.dataset.mode).join('')"),'↑К↓↓↓К');
    assert.equal(await dom('#sharedKeys','textContent'),'——————');
    await check(4);
    assert.equal(await count('#profiles [data-state=bound]'),recipients+1);
    assert.equal(await dom('#profiles [data-hero=chen] span','textContent'),'Alt+Q');
    assert.ok((await dom('#transferStatus','innerText')).includes(String(recipients)));
    assert.match(await dom('#next','innerText'),/Существа/);
    await click('#next');
    await check(5);
    assert.equal(await count('#units .unitHead svg use'),2);
    assert.equal(await count('#units .abilityBar > *'),12);
    assert.equal(await count('#units .activeSlot.actionCue'),2);
    assert.equal(await dom(centaur+' .unitMessage kbd:last-child','textContent'),'C');
    assert.equal(await dom(courier+' .unitMessage kbd:last-child','textContent'),'Z');
    assert.equal(await count('#step5 .authorKeys, #usedKeys'),0);
    for(const [key,name] of [['S','Остановка'],['F1','Выбор героя']]){
      await chooseKey(courier,key);
      assert.ok((await dom(courier+' .unitMessage','textContent')).includes(name));
      assert.equal(await dom('#next','disabled'),true);
      assert.equal(await dom('#result','textContent'),'');
    }
    await chooseKey(courier,'A');
    assert.match(await dom(courier+' .unitMessage','textContent'),/Атака.*Обе записи/);
    await click(courier+' .resetSlot');
    assert.match(await dom(centaur+' .route','innerText'),/Способность/);
    await chooseKey(centaur,'Escape');
    assert.equal(await dom(centaur+' kbd','innerText'),'Q');
    await chooseKey(centaur,'C');
    assert.equal(await count('#units .activeSlot.actionCue'),1);
    assert.equal(await dom(centaur+' kbd','innerText'),'C');
    assert.match(await dom(centaur+' .route','innerText'),/Выбор группы 1/);
    assert.match(await dom(courier+' .route','innerText'),/Способность/);
    assert.equal(await dom('#next','disabled'),true);
    await chooseKey(courier,width<500?'mobile':'Z');
    assert.equal(await dom('#next','disabled'),false);
    await chooseKey(centaur,'X');
    assert.match(await dom(centaur+' .unitMessage','innerText'),/Предмет 1.*Обе записи/);
    assert.equal(await dom('#next','disabled'),false);
    await chooseKey(centaur,'A');
    assert.match(await dom(centaur+' .unitMessage','innerText'),/Атака/);
    assert.equal(await dom('#next','disabled'),true);
    assert.equal(await dom('#result','textContent'),'');
    await chooseKey(centaur,'C');
    await click('#next');
    await check(6);
    assert.match(await dom('#result','textContent'),/При отпускании · Обычный каст · При нажатии · При нажатии · При нажатии · Обычный каст/);
    assert.match(await dom('#result','textContent'),/Группа 1QQ.*Chen.*Alt\+Q.*Dragon KnightQQ.*КентаврQC.*КурьерQZ/);
    if(width===320){
      await click('#open');
      await until(()=>evaluate("location.pathname.endsWith('/index.html') && document.readyState==='complete'"),'finish in editor');
      assert.equal(await dom('#file','value'),'');
      await page('guide.html');
      break;
    }
    await click('#back');
    assert.equal(await dom(courier+' kbd','textContent'),'Z');
    await click(centaur+' .resetSlot');
    assert.equal(await dom('#chapters button:last-child','disabled'),true);
    await chooseKey(centaur,'C');
    await click('#back');
    await click('#transfer');
    await click('#transfer');
    await click('#next');
    assert.equal(await dom(courier+' kbd','textContent'),'Q');
    await check(5);
  }
  await send('Emulation.clearDeviceMetricsOverride');
  await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await click('#reset');
  assert.ok(await dom('#play svg','getBoundingClientRect().width'));
  assert.equal(await dom('#play','getAnimations({subtree:true}).length'),0);
  await click('#play');
  assert.equal(await dom('#play svg','getBoundingClientRect().width'),0);
  assert.equal(await dom('#capture','paused'),true);
  assert.match(await dom('#playStatus','innerText'),/Breathe Fire/);
  await click('#next');
  await click('#assign');
  assert.equal(await dom('#step2','getAnimations({subtree:true}).length'),0);
  await keyQ();
  assert.equal(await evaluate("getComputedStyle(document.querySelector('#affected .winner')).animationName"),'none');
  await click(await dom('#separate','checked')?'#next':'#toManual');
  await click('#configure');
  await click('#next');
  await click('#transfer');
  await check(4);
  assert.equal(await dom('#step4','getAnimations({subtree:true}).length'),0);
  assert.equal(await dom('#sharedKeys','textContent'),'——————');
  assert.equal(await dom('#transferPreview .strip','textContent'),'QWEDFR');
  assert.equal(await dom('#transferCount','textContent'),'Новых профилей · '+recipients);
  assert.equal(await dom('#open',"getAttribute('href')"),'index.html');
  await click('.editor');
  await until(()=>evaluate("location.pathname.endsWith('/index.html') && document.readyState==='complete'"),'return to editor');
  assert.equal(await dom('#file','value'),'');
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
    console.log('T27, T55–T56, T62, T65, T81–T82, T85, T87–T90, T95: templates, JSON, mass changes, transfer, undo, personal changes, backup, reimport, unit diagnostics, protection, guide and narrow layout passed.');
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
