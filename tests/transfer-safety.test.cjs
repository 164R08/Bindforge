'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {runInNewContext} = require('node:vm');
const {readBindings, transferPlan, buildResult, verifyResult} = require('../transfer.js');

const fixture = readFileSync(require.resolve('./fixtures/transfer/synthetic-sprint11.lst'),'utf8');
const clearedCast = readFileSync(require.resolve('./fixtures/transfer/synthetic-cleared-cast.lst'),'utf8');
const catalog = runInNewContext(readFileSync(require.resolve('../heroes.js'),'utf8')+'\nroster');
const key = (entries,name) => entries.find(n=>n.name===name)?.children.find(n=>n.name==='Key')?.value;
const profile = (data,id) => {
  const block = data.profilesById.get(id);
  return data.source.slice(block.start,block.end);
};
const primary = 'AbilityPrimary1';
const second = 'AbilityPrimary2QuickCast';
const third = 'AbilityPrimary3';
const choose = (data,source,...ids) => ({source,targets:new Set(ids),entries:data.templates.get(source)});
const file = (keys,units) => '"KeyBindings" { "Keys" { '+keys+' } "Units" { '+units+' } }';

test('T56: a cleared personal Cast allows releasing W or keeping it without filling the slot',()=>{
  const data = readBindings(clearedCast);
  const cast = 'AbilityPrimary2';
  const ids = ['dragon_knight','axe'];
  for (const keep of [false,true]) {
    const plan = transferPlan(data,[],ids,new Set(keep?[cast]:[]));
    assert.equal(plan.released.has(cast),!keep);
    assert.deepEqual([...plan.cleared],[[cast,['dragon_knight']]]);
    assert.deepEqual(plan.retained.get(third),['dragon_knight']);
    const result = readBindings(buildResult(data,[],ids,plan));
    verifyResult(data,[],ids,result,plan);
    assert.equal(key(result.abilities,cast),keep?'W':undefined);
    assert.equal(key(result.abilities,cast+'AutoCast'),'w');
    assert.equal(key(result.templates.get('axe'),cast),'W');
    assert.equal(profile(result,'dragon_knight'),profile(data,'dragon_knight'));
  }
});

test('T56: missing, ambiguous or different records still protect the shared key',()=>{
  const cast = 'AbilityPrimary2';
  const cleared = '"AbilityPrimary2" { "Mode" "-1" }';
  for (const variant of ['',cleared+cleared,'{}','{ "Key" "" "Mode" "-1" }',
    '{ "Mode" "0" }','{ "Mode" "-1" "Modifier" "ALT" }']) {
    const record = variant.startsWith('{') ? '"AbilityPrimary2" '+variant : variant;
    const data = readBindings(clearedCast.replace(cleared,record));
    assert.deepEqual(transferPlan(data,[],catalog).retained.get(cast),['dragon_knight'],variant);
  }
  const mixed = readBindings(clearedCast.replace(
    '"npc_dota_hero_dragon_knight"', '"npc_dota_hero_axe" {} "npc_dota_hero_dragon_knight"'));
  assert.deepEqual(transferPlan(mixed,[],catalog).retained.get(cast),['axe']);
  const quick = readBindings(clearedCast.replace('"AbilityPrimary2" { "Key" "W" }','"AbilityPrimary2QuickCast" { "Key" "W" }'));
  assert.deepEqual(transferPlan(quick,[],catalog).retained.get(second),['dragon_knight']);
  const excluded = readBindings(clearedCast.replace('"AbilityPrimary1" { "Key" "Q" "Mode" "-1" }',
    '"AbilityPrimary1" {} "AbilityPrimary1" {}'));
  assert.deepEqual(transferPlan(excluded,[],catalog).retained.get(cast),['dragon_knight']);
});

test('T56: recognize the stored shape on another hero and slot, never infer it from an editor deletion',()=>{
  const data = readBindings(file('"AbilityPrimary1" { "Key" "P" "Mode" "-1" }',
    '"npc_dota_hero_axe" { "AbilityPrimary1" { "Mode" "-1" } }'));
  const ids = ['axe','chen'];
  assert.deepEqual(transferPlan(data,[],ids).cleared.get(primary),['axe']);
  const deletion = {name:primary,children:[{name:'Mode',value:'-1'}],cleared:true};
  const plan = transferPlan(data,[{targets:new Set(['chen']),entries:[deletion]}],ids);
  assert.deepEqual(plan.entries.get('chen')[0].children.map(n=>[n.name,n.value]),[['Mode','-1']]);
  assert.deepEqual(plan.retained.get(primary),['chen']);
});

test('T56: a cleared Cast in the source cannot erase another hero’s binding',()=>{
  const data = readBindings(clearedCast.replace('"npc_dota_hero_dragon_knight"',
    '"npc_dota_hero_axe" { "AbilityPrimary2" { "Key" "X" } } "npc_dota_hero_dragon_knight"'));
  const sets = [choose(data,'dragon_knight','axe','chen')];
  const ids = ['axe','chen','dragon_knight'];
  const result = readBindings(buildResult(data,sets,ids));
  verifyResult(data,sets,ids,result);
  assert.equal(key(result.templates.get('axe'),'AbilityPrimary2'),'X');
  assert.equal(key(result.templates.get('chen'),'AbilityPrimary2'),'W');
});

test('T52: duplicate isolated, whole profile retained, selection refused at either end',()=>{
  const data = readBindings(fixture);
  assert.deepEqual([...data.excluded.get('invoker')],[third]);
  assert.ok(data.heroes.has('invoker'));
  assert.ok(!data.templates.has('invoker'));
  const all = ['invoker','chen','axe'];
  assert.throws(()=>buildResult(data,[choose(data,'chen','invoker')],all),/invoker\/AbilityPrimary3/);
  assert.throws(()=>buildResult(data,[choose(data,'invoker','axe')],all),/invoker/);
  const plan = transferPlan(data,[],all);
  assert.deepEqual(plan.retained.get(third),['invoker','chen']);
  assert.deepEqual([...plan.released],[primary,second]);
  const out = buildResult(data,[],all,plan);
  const result = readBindings(out);
  verifyResult(data,[],all,result,plan);
  assert.equal(profile(result,'invoker'),profile(data,'invoker'));
  assert.equal(profile(result,'chen'),profile(data,'chen'));
  assert.equal(key(result.templates.get('axe'),primary),'Q');
  assert.equal(key(result.abilities,third),'E');
  assert.throws(()=>verifyResult(data,[],all,readBindings(out.replace('"B"','"P"'))),/invoker/);
});

test('T52: local duplicate never bypasses a structural error, even inside another copy',()=>{
  for (const invalid of [
    fixture.replace('"Key" "B"','"Key" "B" "Key" "F"'),
    fixture.replace('"Key" "B"','"Modifier" {}'),
    fixture.replace('"npc_dota_hero_invoker"','"npc_dota_hero_invoker" {} "npc_dota_hero_invoker"'),
    fixture.replace('"Keys"','"Keys" {} "Keys"'),
    fixture.slice(0,fixture.lastIndexOf('}')),
    fixture.replace('"AbilityPrimary1"','"AbilityPrimary1" {} "AbilityPrimary1"')
  ]) assert.throws(()=>readBindings(invalid));
  assert.throws(()=>buildResult(readBindings(file('','')),[],['axe']),/Нет назначенных/);
});

for (const missing of ['', '"AbilityPrimary1" { "Mode" "0" }', '"AbilityPrimary1" { "Key" "" }']) {
  test('T53: preserve bound and unbound variants, including shared fallback for '+(missing||'absent'),()=>{
    const data = readBindings(file('"AbilityPrimary1" { "Key" "Q" }',
      '"npc_dota_hero_axe" { '+missing+' "AbilityPrimary2QuickCast" { "Key" "Z" "Mode" "1" } } '+
      '"npc_dota_hero_chen" { "AbilityPrimary1" { "Key" "A" "Modifier" "ALT" } '+
      '"AbilityPrimary2QuickCast" { "Key" "W" // сохранить\n "Mode" "2" "ChannelCancel" "ALT" "X" { "x" "y" } } }'));
    const sets = [choose(data,'axe','chen','pugna')];
    const ids = ['chen','axe','pugna'];
    const plan = transferPlan(data,sets,ids);
    assert.deepEqual(plan.retained.get(primary),['axe']);
    const result = readBindings(buildResult(data,sets,ids));
    verifyResult(data,sets,ids,result);
    assert.equal(profile(result,'axe'),profile(data,'axe'));
    assert.equal(key(result.templates.get('chen'),primary),'A');
    assert.equal(key(result.templates.get('pugna'),primary),'Q');
    assert.equal(key(result.abilities,primary),'Q');
    assert.ok(profile(result,'chen').includes('"Key" "Z" // сохранить\n "Mode" "1" "ChannelCancel" "ALT" "X" { "x" "y" }'));
  });
}

test('T54: multiple sets, full catalog, extra ID, BOM, opaque data, tampering and determinism',()=>{
  const data = readBindings('\uFEFF'+fixture.replace(/\r?\n/g,'\r\n').replace('"Units"','"Other" { "opaque" "данные" } "Units"')
    .replace('"npc_dota_courier"','"npc_dota_hero_extra" { "Custom" "123" } "npc_dota_courier"'));
  const sets = [choose(data,'chen','axe','drow_ranger'),{targets:new Set(['lina']),entries:data.abilities}];
  const output = buildResult(data,sets,catalog);
  assert.equal(output,buildResult(data,sets,catalog));
  assert.equal(output.charCodeAt(0),0xfeff);
  assert.doesNotMatch(output,/(?<!\r)\n/);
  const result = readBindings(output);
  verifyResult(data,sets,catalog,result);
  assert.deepEqual(result.heroes,new Set([...catalog,'extra']));
  assert.equal(profile(result,'extra'),profile(data,'extra'));
  assert.match(profile(result,'axe'),/"Modifier" "ALT"/);
  assert.doesNotMatch(profile(result,'lina'),/"Modifier" "ALT"/);
  for (const token of ['"Z"','"ControlGroup6"','"MOUSE4"','"C"','"данные"','"пример"','"123"','Учебный']) {
    assert.ok(output.includes(token));
    assert.throws(()=>verifyResult(data,sets,catalog,readBindings(output.replace(token,'"tampered"'))),/отличается/);
  }
  assert.throws(()=>buildResult(data,[...sets,sets[0]],catalog),/Две раскладки/);
});
