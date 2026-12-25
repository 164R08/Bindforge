const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function createEditor() {
  const element = tagName => ({
    tagName,
    children: [],
    dataset: {},
    classList: { add() {}, toggle() {} },
    style: {},
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; },
    querySelector() { return null; },
    setAttribute() {},
    scrollIntoView() {},
    showModal() { this.open = true; },
    close() { this.open = false; }
  });
  const elements = new Map();
  const getElementById = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const editor = vm.createContext({
    TextDecoder,Blob,
    roster: ['axe', 'chen'],
    abilitiesByHero: {},
    document: { getElementById, createElement: element, querySelectorAll: () => [] }
  });
  const run = script => vm.runInContext(script, editor);
  for (const file of ['keyboard.js', 'transfer.js', 'unit-transfer.js', 'templates.js', 'app.js']) {
    run(fs.readFileSync(require.resolve('../' + file), 'utf8'));
  }
  const load = (name, read) => getElementById('file').onchange({
    target: { files: [{ name, arrayBuffer: read }] }
  });
  return { run, load, element: getElementById };
}

function configuration(key) {
  return new TextEncoder().encode(
    '"KeyBindings" { "Keys" { "AbilityPrimary1" { "Key" "' + key + '" } } }'
  );
}

test('T32: export review distinguishes stored unit and group assignments by full combination', async () => {
  const { run, load, element } = createEditor();
  const source = `"KeyBindings" {
    "Keys" {
      "AbilityPrimary1" { "Key" "Q" }
      "ControlGroup1" { "Key" "q" }
      "ControlGroup2" { "Key" "PGUP" "Modifier" "alt" }
      "ShopTabConsumables" { "Key" "W" }
    }
    "Units" {
      "npc_dota_courier" {
        "AbilityPrimary1QuickCast" { "Key" "Q" "Mode" "-1" }
        "AbilityPrimary1AutoCastAlternate2" { "Key" "q" "Modifier" "ALT" }
        "AbilityPrimary2" { "Key" "W" }
        "AbilityUltimate" { "Mode" "0" }
      }
      "npc_dota_neutral_default" {
        "AbilityPrimary1QuickCast" { "Key" "PAGEUP" "Modifier" "ALT" "Mode" "2" }
      }
      "npc_dota_hero_axe" { "AbilityPrimary1" { "Key" "Q" } }
    }
  }`;
  await load('units.lst', async () => new TextEncoder().encode(source));
  element('chooseQuick').onclick();
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled, false);

  const section = element('exportReview').children.find(child =>
    child.children[0]?.textContent?.startsWith('Назначения курьера'));
  assert.match(section.children[0].textContent, /Совпадений с группами: 2/);
  const unitRows = section.children.filter(child => child.tagName === 'ul')
    .flatMap(list => list.children);
  assert.equal(unitRows.length, 4);
  assert.match(unitRows[0].textContent, /Q · Quick Cast · режим из файла · Mode=-1/);
  assert.match(unitRows[0].children[0].textContent, /Keys\/ControlGroup1/);
  assert.match(unitRows[1].textContent, /Alt\+Q · AutoCastAlternate2/);
  assert.match(unitRows[1].children[0].textContent, /не указана/);
  assert.match(unitRows[2].children[0].textContent, /не указана/);
  assert.match(unitRows[3].textContent, /Alt\+PAGEUP · Quick Cast · при отпускании/);
  assert.match(unitRows[3].children[0].textContent, /Keys\/ControlGroup2/);
  assert.match(unitRows[3].children[1].textContent, /Units\/npc_dota_neutral_default\/AbilityPrimary1QuickCast/);

  const result = run('exportText');
  for (const id of ['npc_dota_courier', 'npc_dota_neutral_default']) {
    const raw = text => run(`readBindings(${JSON.stringify(text)}).units.children.find(node=>node.name===${JSON.stringify(id)})`);
    const before = raw(source), after = raw(result);
    assert.equal(result.slice(after.start, after.end), source.slice(before.start, before.end));
  }
});

for (const outcome of ['success', 'failure']) {
  test('T06: stale read ' + outcome + ' keeps the newer editor and export intact', async () => {
    const { run, load, element } = createEditor();
    const previous = Promise.withResolvers();
    const pending = load('previous.lst', () => previous.promise);
    await load('current.lst', async () => configuration('W'));

    element('chooseQuick').onclick();
    run("assignKey(quickSet, 'Primary1', '', 'E', '')");
    element('steps').children[2].onclick();
    const exportBefore = run('exportText');
    assert.equal(element('download').disabled, false);
    assert.equal(run("field(readBindings(exportText).templates.get('axe')[0], 'Key')"), 'E');

    if (outcome === 'success') previous.resolve(configuration('Q'));
    else previous.reject(new Error('Late read failure'));
    await pending;

    assert.equal(element('status').textContent, 'current.lst');
    assert.equal(element('finish').hidden, false);
    assert.equal(element('download').disabled, false);
    assert.equal(run("field(data.abilities[0], 'Key')"), 'W');
    assert.equal(run("field(quickSet.entries[0], 'Key')"), 'E');
    assert.equal(run('exportText'), exportBefore);
  });
}

test('T06: a current read failure invalidates the previous export', async () => {
  const { run, load, element } = createEditor();
  await load('current.lst', async () => configuration('W'));
  element('chooseQuick').onclick();
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled, false);

  const failed = Promise.withResolvers();
  const pending = load('unreadable.lst', () => failed.promise);
  assert.equal(element('download').disabled, true);
  assert.equal(run('exportText'), undefined);
  failed.reject(new Error('Current read failure'));
  await pending;

  assert.equal(element('status').textContent, 'Current read failure');
  assert.equal(element('steps').children[2].disabled, true);
});

test('T10: changing sources protects manual edits and keeps recipients and preview', async () => {
  const { run, load, element } = createEditor();
  const source = '"KeyBindings" { "Keys" { "AbilityPrimary1" { "Key" "Q" } } '
    + '"Units" { "npc_dota_hero_axe" { "AbilityPrimary1" { "Key" "A" } } } }';
  await load('sources.lst', async () => new TextEncoder().encode(source));
  const key = () => run("field(quickSet.entries[0], 'Key')");
  const dialog = element('sourceDialog');

  run("applySource(quickSet, 'axe')");
  assert.equal(key(), 'A');
  assert.ok(!dialog.open);
  run("updateEntry(quickSet, 'AbilityPrimary1', {Key:'W'})");
  run("applySource(quickSet, 'axe')");
  assert.equal(key(), 'W');
  assert.ok(!dialog.open);

  run("applySource(quickSet, '')");
  assert.equal(dialog.open, true);
  dialog.close();
  assert.equal(key(), 'W');
  assert.equal(run('quickSet.source'), 'axe');

  run("applySource(quickSet, '')");
  element('sourceReplace').onclick();
  assert.equal(key(), 'Q');
  assert.equal(run('quickSet.source'), '');
  assert.equal(run("hero === 'axe' && quickSet.targets.size === 1 && quickSet.targets.has('chen')"), true);

  run("updateEntry(quickSet, 'AbilityPrimary1', {Key:'W'}); updateEntry(quickSet, 'AbilityPrimary1', {Key:'Q'})");
  run("applySource(quickSet, 'axe')");
  assert.equal(key(), 'A');
  assert.equal(dialog.open, false);
});

test('T53/T87: moving a key to Quick Cast clears Cast even in quick mode', async () => {
  const {run,load,element} = createEditor();
  const source = '"KeyBindings" { "Keys" { "AbilityPrimary1" { "Key" "Q" } "AbilityPrimary2" { "Key" "W" } } }';
  await load('input.lst',async()=>new TextEncoder().encode(source));
  element('chooseQuick').onclick();
  run("assignKey(quickSet,'Primary1','QuickCast','Q','')");
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,false);
  const entries = run("readBindings(exportText).templates.get('axe')");
  assert.equal(entries.find(n=>n.name==='AbilityPrimary1').children.length,0);
  assert.equal(entries.find(n=>n.name==='AbilityPrimary1QuickCast').children[0].value,'Q');
});

test('T87: move across slots and cast types, normalize aliases, undo atomically, distinguish Alt',async()=>{
  const {run,load,element}=createEditor();
  const source='"KeyBindings" { "Keys" { "AbilityPrimary1" {} "AbilityPrimary2" { "Key" "w" } "AbilityUltimateQuickCast" { "Key" "PGUP" } } }';
  await load('keys.lst',async()=>new TextEncoder().encode(source));
  element('chooseQuick').onclick();
  const original=run('JSON.stringify(quickSet.entries)');
  for(const key of ['W','PAGEUP'])for(const variant of ['','QuickCast']){
    run(`assignKey(quickSet,'Primary1','${variant}','${key}','')`);
    assert.equal(run(`quickSet.entries.find(n=>n.name==='AbilityPrimary1${variant}').children.find(n=>n.name==='Key').value`),key);
    assert.equal(run('quickSet.entries.filter(n=>n.cleared).length'),1);
    assert.equal(run('quickSet.entries.find(n=>n.cleared).name'),key==='W'?'AbilityPrimary2':'AbilityUltimateQuickCast');
    run('undoEdit(quickSet)');
    assert.equal(run('JSON.stringify(quickSet.entries)'),original);
  }
  run("assignKey(quickSet,'Primary1','','W','ALT')");
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,false,element('outcome').textContent);
  assert.equal(run("readBindings(exportText).templates.get('axe').map(combo).join(',')"),'ALT+W,W,PAGEUP');
});

test('T72: a retained recipient key blocks a new overlap after a sparse transfer',async()=>{
  const {run,load,element}=createEditor();
  const source='"KeyBindings" { "Keys" { "AbilityPrimary1" { "Key" "Q" } "AbilityPrimary2QuickCast" { "Key" "W" } } '
    + '"Units" { "npc_dota_hero_chen" { "AbilityPrimary1" { "Key" "w" } } } }';
  await load('sparse.lst',async()=>new TextEncoder().encode(source));
  element('chooseQuick').onclick();
  run("applySource(quickSet,'chen')");
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,true);
  assert.equal(run('exportText'),undefined);
  assert.match(element('outcome').textContent,/Axe.*W.*Слот 1.*Слот 2.*Quick Cast/);
  element('back').onclick();
  run("assignKey(quickSet,'Primary1','','E','')");
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,false);
  assert.equal(run("readBindings(exportText).templates.get('axe').map(combo).join(',')"),'E,W');
});

test('T72: pre-existing overlaps are preserved, adding a third binding is blocked',async()=>{
  const {run,load,element}=createEditor();
  const source='"KeyBindings" { "Keys" { "AbilityPrimary1" { "Key" "W" } "AbilityPrimary2" { "Key" "W" } } }';
  await load('existing.lst',async()=>new TextEncoder().encode(source));
  element('chooseQuick').onclick();
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,false);
  assert.equal(run("readBindings(exportText).templates.get('axe').map(combo).join(',')"),'W,W');
  element('back').onclick();
  run("assignKey(quickSet,'Ultimate','','W','')");
  assert.equal(run('quickSet.entries.length'),2);
  assert.equal(run('quickSet.lastEdit'),undefined);
  run("updateEntry(quickSet,'AbilityUltimate',{Key:'W'})");
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,true);
  assert.match(element('outcome').textContent,/Слот 6/);
});

async function sprint18(){
  const editor=createEditor();
  await editor.load('sprint18.lst',async()=>fs.readFileSync(require.resolve('./fixtures/transfer/synthetic-sprint18.lst')));
  editor.element('chooseQuick').onclick();
  return editor;
}

test('T88: preserve a different recipient key, guard personal replacements and explicit deletion',async()=>{
  const {run,element}=await sprint18();
  run("quickSet.targets=new Set(['chen','dragon_knight']);assignKey(quickSet,'Primary1','','W','')");
  const result=id=>run(`resultEntries(data,activeSets(),'${id}').filter(n=>n.name==='AbilityPrimary2').map(combo).join('')`);
  assert.equal(result('chen'),'L');
  assert.equal(result('dragon_knight'),'');
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,true);
  assert.equal(run('exportText'),undefined);
  const box=element('personalReview');
  const approve=box.children.at(-1).children[0];
  approve.checked=true;
  approve.onchange();
  assert.equal(element('download').disabled,false,element('outcome').textContent);
  const saved=run('exportText');
  assert.ok(saved.includes('"Key" "L" "Mode" "-1" "ChannelCancel" "ALT"'));
  assert.ok(saved.includes('"AbilityPrimary2AutoCast" { "Key" "L" "Modifier" "ALT" }'));
  assert.ok(saved.includes('"Extra" "keep"'));
  approve.checked=false;
  approve.onchange();
  assert.equal(run('exportText'),undefined);
  element('back').onclick();
  run("assignKey(quickSet,'Primary2','','','')");
  assert.equal(result('chen'),'');
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,true);
  assert.equal(run('exportText'),undefined);
});

test('T87: move across Quick Cast rows without changing either Mode, undo and reset source',async()=>{
  const {run,element}=await sprint18();
  run("assignKey(quickSet,'Ultimate','QuickCast','E','')");
  assert.equal(run("quickSet.entries.filter(n=>n.name.endsWith('QuickCast')).map(n=>field(n,'Mode')).join()"),'2,1');
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,false,element('outcome').textContent);
  const saved=run("readBindings(exportText).templates.get('axe')");
  const value=(name,attr)=>saved.find(n=>n.name===name).children.find(n=>n.name===attr)?.value;
  assert.equal(value('AbilityPrimary3QuickCast','Key'),undefined);
  assert.equal(value('AbilityPrimary3QuickCast','Mode'),'2');
  assert.equal(value('AbilityUltimateQuickCast','Key'),'E');
  assert.equal(value('AbilityUltimateQuickCast','Mode'),'1');
  element('back').onclick();
  run("applySource(quickSet,'chen')");
  element('sourceReplace').onclick();
  assert.equal(run('quickSet.lastEdit'),undefined);
});

test('T89: group selection, stop, attack, hero selection, cycling and camera warn in context',async()=>{
  const {run}=await sprint18();
  for(const [key,label] of [['Q','Выбор группы 1'],['S','Остановка'],['A','Атака'],['F1','Выбор героя'],['TAB','Следующий юнит'],['MOUSE3','Захват камеры']]){
    const risks=run(`bindingRisks({children:[{name:'Key',value:'${key}'}]},UnitTransfer.scan(data).commands.filter(c=>UnitTransfer.gameplay(c.name)&&!abilityName.test(c.name)))`);
    assert.equal(risks.length,1);
    assert.ok(risks[0].text.includes(label));
    assert.equal(risks[0].level,key==='Q'?'groupInfo':'commandRisk');
  }
});

test('T91: adding Alt and changing cast keep the original and the other template intact',async()=>{
  const {run}=await sprint18();
  const start=run('JSON.stringify(quickSet.entries)');
  run("const group=make(quickSet.entries);const bulk=action=>LayoutTemplates.bulk(group.entries,action).entries");
  run("group.entries=bulk('alt')");
  const bindings=()=>run('group.entries.filter(n=>transferable(n)&&hasKey(n)).map(combo).sort().join()');
  assert.equal(bindings(),'ALT+E,ALT+Q,ALT+R,ALT+W');
  run("group.entries=bulk('press')");
  for(const [action,mode] of [['press','1'],['release','2']]){
    if(action==='release')run("group.entries=bulk('release')");
    assert.equal(run("group.entries.filter(n=>n.name.endsWith('QuickCast')).map(n=>field(n,'Mode')).join()"),Array(4).fill(mode).join());
    assert.equal(bindings(),'ALT+E,ALT+Q,ALT+R,ALT+W');
  }
  run("group.entries=bulk('cast');group.entries=bulk('plain')");
  assert.equal(bindings(),'E,Q,R,W');
  assert.equal(run("group.entries.some(n=>n.name.endsWith('QuickCast')&&hasKey(n))"),false);
  assert.equal(run("group.entries.find(n=>n.name.includes('AutoCast'))===quickSet.entries.find(n=>n.name.includes('AutoCast'))"),true);
  assert.equal(run("group.entries.some(n=>n.name.includes('Secondary'))"),false);
  assert.equal(run('JSON.stringify(quickSet.entries)'),start);
});

test('T91: all six slots retain keys through JSON and a new input file keeps its own opaque records',async()=>{
  const {run,element,load}=createEditor();
  const keys=['Q','W','E','D','F','R'];
  const records=['Primary1','Primary2','Primary3','Secondary1','Secondary2','Ultimate']
    .map((slot,i)=>'"Ability'+slot+'" { "Key" "'+keys[i]+'" "Mode" "-1" }').join(' ');
  const file=tag=>new TextEncoder().encode('"KeyBindings" { "Keys" { '+records+' "ControlGroup1" { "Key" "Q" } } "Units" { "npc_dota_hero_chen" { "AbilityPrimary1QuickCast" { "Key" "B" "Extra" "'+tag+'" } } } }');
  await load('A.lst',async()=>file('old'));
  element('chooseQuick').onclick();
  const json=run(`
    const alt=make(LayoutTemplates.bulk(quickSet.entries,'alt').entries);
    alt.name='Микроконтроль';alt.targets.add('chen');
    alt.entries=LayoutTemplates.bulk(alt.entries,'release').entries;
    LayoutTemplates.stringify([alt],availableHeroes())
  `);
  assert.doesNotMatch(json,/old|Extra/);
  await load('B.lst',async()=>file('new'));
  element('chooseQuick').onclick();
  run('quickSet=LayoutTemplates.parse('+JSON.stringify(json)+',availableHeroes())[0]');
  element('steps').children[2].onclick();
  assert.equal(element('download').disabled,true);
  const approve=element('personalReview').children.at(-1).children[0];
  approve.checked=true;
  approve.onchange();
  assert.equal(element('download').disabled,false,element('outcome').textContent);
  assert.match(run('exportText'),/"Extra" "new"/);
  const after=run("readBindings(exportText).templates.get('chen').filter(n=>hasKey(n)).map(n=>[n.name,combo(n),field(n,'Mode')])");
  assert.equal(after.length,6);
  for(const [i,row] of after.entries()){
    assert.match(row[0],/QuickCast$/);
    assert.equal(row[1],'ALT+'+keys[i]);
    assert.equal(row[2],'2');
  }
});

test('T92: a bulk operation refuses ambiguous rows and new collisions atomically',async()=>{
  const {run}=await sprint18();
  run("updateEntry(quickSet,'AbilityPrimary2QuickCast',{Key:'X',Mode:'2'})");
  const dual=run('JSON.stringify(quickSet.entries)');
  for(const op of ['press','release','cast']){
    assert.throws(()=>run("LayoutTemplates.bulk(quickSet.entries,'"+op+"')"),/Слот 2/);
    assert.equal(run('JSON.stringify(quickSet.entries)'),dual);
  }
  run("updateEntry(quickSet,'AbilityPrimary2QuickCast',{Key:'q',Modifier:'alt'})");
  const before=run('JSON.stringify(quickSet.entries)');
  for(const op of ['alt','plain']){
    assert.throws(()=>run("LayoutTemplates.bulk(quickSet.entries,'"+op+"')"),/повторяется/);
    assert.equal(run('JSON.stringify(quickSet.entries)'),before);
  }
  run("updateEntry(quickSet,'AbilityPrimary2',{Key:'T',Modifier:'CTRL'})");
  assert.throws(()=>run("LayoutTemplates.bulk(quickSet.entries,'alt')"),/CTRL/);
});

test('T93: a portable JSON snapshot round-trips moves, manual deletion and different personal overrides',async()=>{
  const {run}=await sprint18();
  run("quickSet.targets=new Set(['chen','dragon_knight']);assignKey(quickSet,'Primary1','','W','');assignKey(quickSet,'Ultimate','QuickCast','','')");
  const saved=run('LayoutTemplates.stringify([quickSet],availableHeroes())');
  assert.doesNotMatch(saved,/AutoCast|ChannelCancel|ControlGroup|start|source|raw|Extra/);
  const json=JSON.parse(saved);
  assert.equal(json.layouts[0].bindings.find(b=>b.binding==='AbilityPrimary2').displaced,'W');
  assert.equal(json.layouts[0].bindings.find(b=>b.binding==='AbilityUltimateQuickCast').clear,true);
  run('const restored=LayoutTemplates.parse('+JSON.stringify(saved)+',availableHeroes())');
  assert.equal(run('LayoutTemplates.stringify(restored,availableHeroes())'),saved);
  const check=sets=>run(`JSON.stringify([...transferPlan(data,${sets},roster).entries].map(([id,rows])=>[id,rows.map(r=>[r.name,combo(r),field(r,'Mode')])]))`);
  assert.equal(check('restored'),check('[quickSet]'));
  assert.equal(run("resultEntries(data,restored,'chen').find(n=>n.name==='AbilityPrimary2').children.find(n=>n.name==='Key').value"),'L');
});

test('T94: invalid JSON, unavailable recipients and unsafe bindings cannot replace templates',async()=>{
  const {run}=await sprint18();
  const saved=run('LayoutTemplates.stringify([quickSet],availableHeroes())');
  const parse=text=>run('LayoutTemplates.parse('+JSON.stringify(text)+',availableHeroes())');
  assert.throws(()=>parse('{'),/JSON/);
  for(const change of [
    d=>d.version=9,d=>d.format='other',d=>d.layouts=[],d=>d.layouts[0].name=' ',
    d=>d.layouts.push({...d.layouts[0],name:' основной ',heroes:[]}),
    d=>d.layouts[0].heroes=['missing'],d=>d.layouts[0].heroes=['chen','chen'],
    d=>d.layouts[0].bindings.push(d.layouts[0].bindings[0]),
    d=>d.layouts[0].bindings[0].binding='AbilityPrimary2AutoCast',
    d=>d.layouts[0].bindings[0].binding='ControlGroup1',
    d=>d.layouts[0].bindings[0].raw='comment',
    d=>d.layouts[0].bindings[0].key='Q"\n"Other',
    d=>d.layouts[0].bindings[0].key='UNKNOWN_KEY',
    d=>d.layouts[0].bindings[0].mode='919',
    d=>d.layouts[0].bindings[0].modifier='CTRL',
    d=>d.layouts[0].bindings[0].mode={},
    d=>d.layouts[0].bindings[0].clear=true,
    d=>d.layouts[0].bindings[0].key='w'
  ]){
    const doc=JSON.parse(saved);
    change(doc);
    assert.throws(()=>parse(JSON.stringify(doc)));
  }
  run("data.excluded.set('chen',new Set(['AbilityPrimary1']))");
  const doc=JSON.parse(saved);
  doc.layouts[0].heroes=['chen'];
  assert.throws(()=>parse(JSON.stringify(doc)),/недоступен/);
  assert.equal(run('LayoutTemplates.stringify([quickSet],availableHeroes())'),saved);
});

test('T94: an older template read cannot replace a newer .lst import',async()=>{
  const {run,element,load}=await sprint18();
  const previous=Promise.withResolvers();
  const pending=element('templateFile').onchange({target:{files:[{arrayBuffer:()=>previous.promise}]}});
  await load('next.lst',async()=>configuration('B'));
  previous.resolve(configuration('Q'));
  await pending;
  assert.equal(element('templateStatus').textContent,'');
  assert.ok(!element('templateDialog').open);
  assert.equal(run('combo(quickSet.entries[0])'),'B');
});

test('T55: a late backup check cannot confirm a different import, invalid UTF-8 invalidates both copies',async()=>{
  const {run,load,element} = createEditor();
  await load('a.lst',async()=>configuration('Q'));
  const pending = Promise.withResolvers();
  const read = element('backupFile').onchange({target:{files:[{name:'a.lst',arrayBuffer:()=>pending.promise}]}});
  await load('b.lst',async()=>configuration('W'));
  pending.resolve(configuration('Q'));
  await read;
  assert.equal(element('backupStatus').textContent,'');
  await load('broken.lst',async()=>new Uint8Array([0xff,0xff]));
  assert.equal(run('originalBytes'),undefined);
  assert.equal(run('exportText'),undefined);
  assert.equal(element('download').disabled,true);
});
