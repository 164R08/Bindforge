'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {readBindings,transferPlan,unitOnlyPlan,buildResult,verifyResult}=require('../transfer.js');
const units=require('../unit-transfer.js');

const source=readFileSync(require.resolve('./fixtures/transfer/synthetic-sprint12.lst'),'utf8');
const roster=['chen','dragon_knight','axe'];
const courier='npc_dota_courier/AbilityPrimary1';
const neutral='npc_dota_neutral_default/AbilityPrimary1QuickCast';
const centaur='npc_dota_neutral_centaur_khan/AbilityPrimary1';
const wolf='npc_dota_lycan_wolf1/AbilityPrimary1';
const storm='npc_dota_brewmaster_storm/AbilityPrimary2';
function prepare(choices,keys='Q',text=source,only=true){
  const data=readBindings(text);
  const plan=only?unitOnlyPlan(data):transferPlan(data,[],roster);
  plan.unitPlan=units.plan(data,new Set(keys),new Map(choices),plan.released);
  const build=()=>buildResult(data,[],roster,plan);
  const check=out=>verifyResult(data,[],roster,readBindings(out),plan);
  return {data,plan,review:plan.unitPlan,build,check};
}
function combo(parsed,path){
  const [unit,ability]=path.split('/');
  return units.combination(parsed.units.children.find(n=>n.name===unit).children.find(n=>n.name===ability));
}

test('T67: occupied destinations describe the imported command and match export protection',()=>{
  const cases=[
    ['HeroStop','P','Остановка'],['HeroAttack','S','Атака'],['HeroHold','H','Удержание позиции'],
    ['HeroSelect','F1','Выбор героя'],['ControlGroupCycle','TAB','Следующий юнит'],
    ['ControlGroupCyclePrev','ALT+TAB','Предыдущий юнит'],['SelectAllOthers','F','Выбор всех остальных юнитов'],
    ['CameraSavedPosition3','D','Позиция камеры 3'],['ControlGroup5','R','Выбор группы 5'],
    ['Inventory3QuickCast','4','Предмет 3'],['ChatVoiceTeam','B','Голосовой чат команды']
  ];
  const records=cases.map(([name,key])=>'"'+name+'" { "Key" "'+key.replace('ALT+','')+'" '+(key.startsWith('ALT+')?'"Modifier" "alt"':'')+' }').join('\n');
  const text=source.replace('"Item1"',records+'\n"Item1"');
  const {review}=prepare([],'Q',text);
  const unit=review.units.find(u=>u.id==='courier');
  const row=unit.bindings.find(b=>b.path===courier);
  const labels=key=>review.conflicts(unit,row,key).map(match=>match.label);
  for(const [,key,title] of cases){
    assert.deepEqual(labels(key),[title]);
    const change=prepare([[wolf,key]],'Q',text);
    assert.equal(change.review.moves[0].occupied,title);
    assert.throws(change.build);
  }
  assert.deepEqual(labels('A'),[]);
  assert.deepEqual(labels('ALT+S'),[]);
  const moved=prepare([['npc_dota_courier/AbilityPrimary2QuickCast','Z']],'QW',text).review;
  const changed=moved.units.find(u=>u.id==='courier');
  assert.equal(moved.conflicts(changed,changed.bindings[0],'Z')[0].label,'Способность 2 · QuickCast');
  const released=units.plan(readBindings(text),new Set(['Q']),new Map(),new Set(['AbilityPrimary2QuickCast']));
  const creep=released.units.find(u=>u.id==='neutral_centaur_khan');
  assert.deepEqual(released.conflicts(creep,creep.bindings[0],'W'),[]);
});

test('T57: scope by intended bare keys, distinguish global commands, Alt and AutoCast',()=>{
  const {review,build}=prepare([], 'QW');
  assert.equal(review.commands.find(c=>c.name==='ControlGroup2').key,'ALT+PAGEUP');
  assert.ok(review.warnings.some(w=>w.includes('CTRL+W')&&w.includes('LearnAbilities')));
  const current=review.units.find(u=>u.id==='courier');
  assert.deepEqual(current.bindings.filter(r=>r.selected).map(r=>r.key),['Q','W']);
  assert.ok(!current.bindings.find(r=>r.type==='AutoCast').editable);
  assert.throws(build,/Выберите новое сочетание/);
  const standard=prepare([], 'QW',source,false);
  assert.equal(standard.build(),buildResult(standard.data,[],roster));
  assert.ok(standard.review.warnings.some(w=>w.includes('AbilityPrimary2QuickCast')));
  assert.ok(!standard.review.warnings.some(w=>w.includes('Keys/AbilityPrimary1')));
});

test('T58: units-only export changes only the requested tokens and round-trips exactly',()=>{
  const text='\uFEFF'+source.replace(/\r?\n/g,'\r\n');
  const choices=[[courier,'Z'],[neutral,'C'],[centaur,'MOUSE4'],[wolf,'ALT+Q'],[storm,'ALT+T']];
  const {review,build,check}=prepare(choices,'QW',text);
  assert.deepEqual(review.errors,[]);
  assert.equal(review.moves.length,5);
  const output=build();
  check(output);
  assert.equal(output,build());
  const parsed=readBindings(output);
  for(const [path,key] of choices)assert.equal(combo(parsed,path),key);
  assert.equal(output,text
    .replace('"Key" "q"','"Key" "Z"')
    .replace('"Key" "Q" //','"Key" "C" //')
    .replace('"Key" "Q" "Mode" "-1"','"Key" "MOUSE4" "Mode" "-1"')
    .replace('"Modifier" ""','"Modifier" "ALT"')
    .replace('"AbilityPrimary2" { "Key" "W" }','"AbilityPrimary2" { "Key" "T"  "Modifier" "ALT" }'));
  assert.ok(review.units.find(u=>u.id==='brewmaster_storm').hints.some(t=>t.includes('Primal Split Cancel')));
  assert.ok(review.units.find(u=>u.id==='lycan_wolf1').hints.some(t=>t.includes('слот 5')));
  assert.ok(prepare([[courier,'Z']], 'Q',source.replace('"PerUnitKeybinds" "1"','')).build().indexOf('PerUnitKeybinds')===-1);
  const sparse='"KeyBindings" { "PerUnitKeybinds" "0" "Keys" {} "Units" { "npc_dota_courier" { "AbilityPrimary1" { "Key" "Q" } } } }';
  const single=prepare([[courier,'Z']],'Q',sparse);
  assert.equal(single.build(),sparse.replace('"Q"','"Z"'));
  single.check(single.build());
});

test('T59: existing and planned groups, protected commands, same-profile collisions and unsafe input block export',()=>{
  for (const [to,pattern] of [
    ['ALT+PAGEUP',/группой/],['D',/группой/],['V',/AbilityPrimary3/],
    ['F2',/CourierSelect/],['F3',/CourierDeliver/],
    ['ALT+Q',/AutoCast/],['W',/AbilityPrimary2QuickCast/],['',/Недопустимая/],
    ['Z" "Key" "R',/Недопустимая/],['ALT+ALT+Q',/Недопустимая/]
  ]) assert.throws(prepare([[courier,to]],'QD').build,pattern);
  const two=prepare([[courier,'B'],['npc_dota_courier/AbilityPrimary2QuickCast','B']],'QW');
  assert.equal(two.review.errors.length,2);
  assert.throws(two.build,/уже назначено/);
  const shared=prepare([[wolf,'C'],[neutral,'C']]);
  assert.ok(shared.review.warnings.some(w=>w.includes('раскладок')));
  const alt=prepare([[courier,'ALT+V']]).review;
  assert.equal(alt.errors.length,0);
  assert.ok(alt.warnings.some(w=>w.includes('AutoCast')));
  const camera=source.replace('"Item1"','"CameraGrip"');
  assert.throws(prepare([[courier,'X']],'Q',camera).build,/CameraGrip/);
  const spectator=source.replace('"Item1"','"SpectatorCameraGrip"');
  assert.equal(prepare([[courier,'X']],'Q',spectator).review.errors.length,0);
  const unclear=source.replace('"Key" "Q" }','"Key" "Q" "Key" "Z" }');
  const protectedGroup=prepare([[courier,'Z']],'Q',unclear);
  assert.ok(protectedGroup.review.warnings.some(w=>w.includes('ControlGroup1')));
  assert.throws(protectedGroup.build,/Неоднозначное назначение Keys\/ControlGroup1/);
  const ctrl=source.replace('"Key" "V"','"Key" "Q" "Modifier" "CTRL"');
  assert.ok(prepare([], 'Q',ctrl).review.warnings.some(w=>w.includes('CTRL+Q')&&w.includes('Курьер')));
  assert.throws(prepare([[courier,'Z']],'W').build,/Недоступная запись/);
  assert.throws(prepare([['npc_dota_hero_dragon_knight/AbilityPrimary1','Z']]).build,/Недоступная запись/);
});

test('T68: contextual overlaps preserve both records, never bypass another protected assignment',()=>{
  const items=['Item1','Inventory1','Inventory2QuickCast','InventoryTP','InventoryTPQuickCast','InventoryNeutral'];
  const courierOnly=['HeroAttack','ControlGroupCycle'];
  const protectedNames=['HeroStop','ControlGroupCyclePrev','CameraGrip','SelectAll','SelectAllOthers','HeroSelect',
    'ChatVoiceTeam','ChatVoiceParty','ActivateGlyph','ActivateRadar','ShopToggle','FilterHero','FilterNonHero','FilterAlly','FilterEnemy'];
  for(const name of [...items,...courierOnly,...protectedNames]){
    const text=source.replace('"Item1"','"'+name+'"');
    for(const path of [courier,centaur,neutral,wolf]){
      const {build,check,review}=prepare([[path,'X']],'Q',text);
      const allowed=items.includes(name)&&[courier,centaur].includes(path)||courierOnly.includes(name)&&path===courier;
      if(!allowed){
        assert.throws(build,new RegExp(name));
        continue;
      }
      assert.ok(review.moves[0].shared);
      assert.ok(review.warnings.some(w=>w.includes('Обе записи')));
      const out=build();
      check(out);
      assert.ok(out.includes('"'+name+'" { "Key" "X" }'));
      assert.equal(combo(readBindings(out),path),'X');
    }
  }
  const overlap=source.replace('"Item1"','"HeroStop" { "Key" "X" } "Item1"');
  assert.throws(prepare([[courier,'X']],'Q',overlap).build,/HeroStop/);
  assert.throws(prepare([[courier,'X']],'Q',source.replace('"Key" "V"','"Key" "X"')).build,/AbilityPrimary3/);
});

test('T60: unknown, malformed, repeated and overlapping alias profiles stay read-only and do not break others',()=>{
  const wolfRecord='"npc_dota_lycan_wolf1"';
  for (const text of [
    source.replace(wolfRecord,wolfRecord+' {} '+wolfRecord),
    source.replace(wolfRecord,'"npc_dota_lycan_wolf3" {} '+wolfRecord),
    source.replace('"Modifier" ""','"Modifier" "" "Modifier" "ALT"'),
    source.replace('"Modifier" ""','"Key" "T"'),
    source.replace(wolfRecord+' {',wolfRecord+' { "AbilityPrimary1" {}'),
    source.replace('"Modifier" ""','"Mode" {}')
  ]){
    assert.throws(prepare([[wolf,'Z']],'Q',text).build,/Недоступная запись/);
    const good=prepare([[courier,'Z']],'Q',text);
    assert.equal(good.build(),text.replace('"Key" "q"','"Key" "Z"'));
    good.check(good.build());
  }
  for(const path of ['npc_dota_unknown_summon/AbilityPrimary1','npc_dota_courier/AbilityPrimary1AutoCast','npc_dota_courier/AbilityUltimate']){
    assert.throws(prepare([[path,'Z']]).build,/Недоступная запись/);
  }
  const alias=prepare([['npc_dota_lycan_wolf3/AbilityPrimary1','MOUSE4']],'Q',source.replace('lycan_wolf1','lycan_wolf3'));
  alias.check(alias.build());
  assert.ok(!alias.build().includes('lycan_wolf1'));
});

test('T61: combined plan retains hero rules and independently detects altered metadata and out-of-scope edits',()=>{
  const {build,check}=prepare([[neutral,'C'],[courier,'Z']],'Q',source,false);
  const out=build();
  check(out);
  const parsed=readBindings(out);
  assert.equal(combo(parsed,neutral),'C');
  assert.equal(combo(parsed,'npc_dota_hero_axe/AbilityPrimary1'),'Q');
  assert.equal(combo(parsed,'npc_dota_hero_chen/AbilityPrimary1'),'ALT+Q');
  assert.equal(units.combination(parsed.abilities[0]),undefined);
  assert.equal(units.combination(parsed.abilities[1]),'W');
  for(const token of ['"Z"','"C"','"ChannelCancel"','"Custom"','"тест"','"ControlGroup1"','"CourierSelect"','"npc_dota_unknown_summon"','"AbilityPrimary1AutoCast"']){
    assert.ok(out.includes(token));
    assert.throws(()=>check(out.replace(token,'"tampered"')),/отличается/);
  }
});
