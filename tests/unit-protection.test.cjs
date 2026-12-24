'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const engine=require('../transfer.js');
const units=require('../unit-transfer.js');

const source=fs.readFileSync(require.resolve('./fixtures/transfer/synthetic-sprint16.lst'),'utf8');
const roster=['chen','axe'];
const w='AbilityPrimary2', quick=w+'QuickCast';
const cast='"AbilityPrimary2" { "Key" "L" "Mode" "-1" }';
const both=cast+' "AbilityPrimary2QuickCast" { "Key" "K" "Mode" "1" }';
const courier=body=>'"npc_dota_courier" { '+body+' }';
const all=body=>'"npc_dota_neutral_default" { '+body+' }';
const personal='"npc_dota_neutral_centaur_khan" { "AbilityPrimary2" { "Mode" "-1" } "AbilityPrimary2AutoCastAlternate2" { "Key" "C" "Modifier" "ALT" } }';
const key=(entries,name)=>units.combination(entries.find(n=>n.name===name)||{});

function run(profiles='',keep=new Set(),choices=new Map()){
  const text=profiles?source.replace(/}\s*$/, '"Units" { '+profiles+' } }'):source;
  const data=engine.readBindings(text);
  const sets=[{entries:data.abilities.filter(engine.transferable),targets:new Set(roster)}];
  const plan=units.protectShared(data,engine.transferPlan(data,sets,roster,keep));
  plan.unitPlan=units.plan(data,new Set(['Q']),choices,plan.released);
  const result=engine.buildResult(data,sets,roster,plan);
  const copy=engine.readBindings(result);
  engine.verifyResult(data,sets,roster,copy,plan);
  assert.equal(key(copy.keys.children,'ControlGroup1'),'Q');
  assert.equal(key(copy.abilities,w+'AutoCast'),'ALT+W');
  for(const id of roster){
    assert.equal(key(copy.templates.get(id),w),'W');
    assert.equal(key(copy.templates.get(id),quick),'T');
  }
  assert.equal(units.scan(copy).units.length,units.scan(data).units.length);
  return {data,sets,plan,result,copy};
}

test('T83: missing, ambiguous or incomplete bases retain common casts without inventing profiles',()=>{
  for(const profiles of ['',courier(both),all(both),personal,courier(both)+all(''),
    courier(both)+all(both)+all(both),all(both)+courier(cast+cast),
    courier(both)+all('"AbilityPrimary2" { "Mode" "-1" }'),
    courier(both)+all('"AbilityPrimary2" { "Key" "" }'),
    all(both)+courier('"AbilityPrimary2" { "Key" "X" "Key" "Y" }')]){
    const {plan,copy,result}=run(profiles);
    assert.equal(plan.unitHolds.size,6);
    assert.equal(plan.released.size,0);
    assert.equal(key(copy.abilities,w),'W');
    assert.equal(key(copy.abilities,quick),'T');
    assert.ok(result.includes(profiles));
  }
});

test('T84: require the same slot and cast independently, respect manual retention and hero safeguards',()=>{
  const profiles=courier(both)+all(cast)+personal;
  const {plan,copy,result,data,sets}=run(profiles);
  assert.deepEqual([...plan.released],[w]);
  assert.equal(key(copy.abilities,w),undefined);
  assert.equal(key(copy.abilities,quick),'T');
  assert.ok(result.includes(personal));
  assert.ok(result.includes('"Key" "T" "Mode" "2" "ChannelCancel" "ALT"'));
  const damaged=engine.readBindings(result.replace('"Key" "T"',''));
  assert.throws(()=>engine.verifyResult(data,sets,roster,damaged,plan),/Primary2QuickCast/);
  assert.deepEqual([...run(courier(both)+all(both),new Set([w])).plan.released],[quick]);
  const incompleteHero='"npc_dota_hero_axe" { "AbilityPrimary1" { "Key" "B" } }';
  const input=engine.readBindings(source.replace(/}\s*$/, '"Units" { '+profiles+incompleteHero+' } }'));
  const guarded=units.protectShared(input,engine.transferPlan(input,[],roster));
  assert.deepEqual(guarded.retained.get(w),['axe']);
  assert.deepEqual(guarded.retained.get(quick),['axe']);
  assert.ok(guarded.unitHolds.has(quick));
});

test('T84: a protected common W remains occupied during a combined transfer',()=>{
  const profiles=courier('"AbilityPrimary1" { "Key" "Q" }')+personal;
  const path='npc_dota_courier/AbilityPrimary1';
  const {data,sets,plan}=run(profiles);
  plan.unitPlan=units.plan(data,new Set(['Q']),new Map([[path,'W']]),plan.released);
  assert.match(plan.unitPlan.errors.join(' '),/Keys\/AbilityPrimary2/);
  assert.throws(()=>engine.buildResult(data,sets,roster,plan),/AbilityPrimary2/);
  const {copy,result}=run(profiles,new Set(),new Map([[path,'Z']]));
  assert.equal(key(copy.abilities,w),'W');
  assert.equal(key(units.scan(copy).units[0].node.children,'AbilityPrimary1'),'Z');
  assert.ok(result.includes(personal));
});
