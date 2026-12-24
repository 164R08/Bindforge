'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../transfer.js');
const units=require('../unit-transfer.js');
const example=require('../guide.js');
const source=require('node:fs').readFileSync(require.resolve('../heroes.js'),'utf8');
const catalog=Array.from(require('node:vm').runInNewContext(source+';roster'));
const make=()=>example(engine,units,catalog);
const originalKeys=['Q','W','E','D','F','R'];
const afterGroup=['—',...originalKeys.slice(1)];

test('T63: shared Q moves to the group, then Dragon Knight gets personal Q before bulk transfer',()=>{
  const {before,grouped,original,recipients,prepare,keys,groupKey}=make();
  const source=original.source;
  assert.equal(recipients.length,catalog.length-2);
  assert.deepEqual(recipients,catalog.filter(id=>!['chen','dragon_knight'].includes(id)));
  assert.equal(groupKey(before),'—');
  assert.equal(groupKey(grouped),'Q');
  assert.equal(groupKey(original),'Q');
  assert.deepEqual([...before.heroes.keys()],['chen']);
  assert.deepEqual([...grouped.heroes.keys()],['chen']);
  assert.deepEqual(keys(before),originalKeys);
  assert.deepEqual(keys(grouped),afterGroup);
  assert.deepEqual(keys(original),afterGroup);
  assert.deepEqual(keys(before,'dragon_knight'),originalKeys);
  assert.deepEqual(keys(grouped,'dragon_knight'),afterGroup);
  assert.deepEqual(keys(original,'dragon_knight'),originalKeys);
  const profile=(file,id)=>{
    const node=file.profilesById.get(id);
    return file.source.slice(node.start,node.end);
  };
  const {plan,parsed}=prepare();
  assert.deepEqual(keys(parsed),Array(6).fill('—'));
  assert.equal(groupKey(parsed),'Q');
  assert.equal(plan.released.size,5);
  assert.equal(parsed.heroes.size,catalog.length);
  for(const id of recipients){
    assert.deepEqual(keys(before,id),originalKeys);
    assert.deepEqual(keys(grouped,id),afterGroup);
    assert.deepEqual(keys(original,id),afterGroup);
    assert.deepEqual(keys(parsed,id),originalKeys);
  }
  for(const id of ['chen','dragon_knight']){
    assert.equal(profile(parsed,id),profile(original,id));
  }
  assert.equal(profile(before,'chen'),profile(original,'chen'));
  assert.equal(profile(grouped,'chen'),profile(original,'chen'));
  assert.equal(keys(parsed,'chen')[0],'ALT+Q');
  assert.equal(original.source,source);
  assert.equal(original.heroes.size,2);
  assert.equal(prepare().parsed.source,parsed.source);
});

test('T64: collisions block export, unit choices preserve the existing group and commands',()=>{
  const {unitRows:[centaur,courier],original,unitKey,prepare,groupKey}=make();
  const choices=new Map([[centaur.path,'S']]);
  const blocked=prepare(choices);
  assert.match(blocked.errors[0],/HeroStop/);
  assert.equal(blocked.parsed,undefined);
  choices.set(centaur.path,'X');
  const shared=prepare(choices);
  assert.equal(unitKey(shared.parsed,centaur.path),'X');
  assert.match(shared.parsed.source,/"Item1" \{ "Key" "X" \}/);
  assert.equal(shared.plan.unitPlan.moves[0].shared,'Предмет 1');
  choices.set(centaur.path,'C');
  assert.equal(unitKey(prepare(choices).parsed,courier.path),'Q');
  choices.set(courier.path,'Z');
  const {parsed}=prepare(choices);
  assert.equal(unitKey(parsed,courier.path),'Z');
  assert.equal(unitKey(parsed,centaur.path),'C');
  assert.equal(unitKey(original,centaur.path),'Q');
  assert.match(parsed.source,/"C" "Mode" "2" "ChannelCancel" "ALT"/);
  assert.equal(groupKey(parsed),'Q');
  assert.equal(parsed.source,prepare().parsed.source
    .replace('"Q" "Mode" "0"','"Z" "Mode" "0"')
    .replace('"Q" "Mode" "2"','"C" "Mode" "2"'));
  choices.set(centaur.path,'MOUSE4');
  assert.equal(unitKey(prepare(choices).parsed,centaur.path),'MOUSE4');
});

test('T69: full layout removes only the five remaining shared bindings and carries cast modes across all six slots',()=>{
  const labels=['Обычный каст','При нажатии','При отпускании'];
  for(const [mode,preset] of ['cast','press','release'].entries()){
    const {original,recipients,prepare,keys,casts,groupKey}=example(engine,units,catalog,preset);
    const {plan,parsed}=prepare();
    assert.equal(plan.released.size,5);
    assert.deepEqual(keys(parsed),Array(6).fill('—'));
    assert.deepEqual(keys(original),afterGroup);
    assert.equal(groupKey(parsed),'Q');
    for(const id of recipients){
      assert.deepEqual(keys(parsed,id),originalKeys);
      assert.deepEqual(casts(parsed,id),Array(6).fill(labels[mode]));
    }
    for(const id of ['chen','dragon_knight']){
      assert.deepEqual(keys(parsed,id),keys(original,id));
      assert.deepEqual(casts(parsed,id),casts(original,id));
    }
  }
});

test('T70: custom activation is chosen per slot and preserved in every new profile',()=>{
  const choices=['release','cast','press','release','press','cast'];
  const {prepare,casts,keys,original,recipients}=example(engine,units,catalog,choices);
  const {parsed}=prepare();
  const expected=['При отпускании','Обычный каст','При нажатии','При отпускании','При нажатии','Обычный каст'];
  assert.deepEqual(casts(original),['—',...expected.slice(1)]);
  assert.deepEqual(keys(parsed),Array(6).fill('—'));
  for(const id of recipients){
    assert.deepEqual(casts(parsed,id),expected);
    assert.deepEqual(keys(parsed,id),originalKeys);
  }
  for(const id of ['chen','dragon_knight'])assert.deepEqual(casts(parsed,id),casts(original,id));
  assert.throws(()=>example(engine,units,catalog,choices.slice(1)),/каждого слота/);
});
