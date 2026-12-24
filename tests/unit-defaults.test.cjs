'use strict';
// Sprint 14 describes what the editor can see, not Dota's runtime bindings.
const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {readBindings, transferPlan, unitOnlyPlan, buildResult, verifyResult} = require('../transfer.js');
const units = require('../unit-transfer.js');

const source = readFileSync(require.resolve('./fixtures/transfer/synthetic-sprint14.lst'), 'utf8');
const roster = ['axe', 'chen'];
const courier = 'npc_dota_courier';
const all = 'npc_dota_neutral_default';
const first = 'AbilityPrimary1';
const selected = new Set(['Q']);

test('T80: slot diagnostics preserve absent, unbound, empty and independent cast variants', () => {
  const text=readFileSync(require.resolve('./fixtures/transfer/synthetic-sprint15.lst'),'utf8');
  const data=readBindings(text);
  const [delivery,shared,centaur]=units.scan(data).units;
  assert.equal(units.slotState(delivery,'Primary1').row.key,'L');
  assert.equal(units.slotState(shared,'Primary1').row.key,'SEMICOLON');
  assert.equal(units.slotState(centaur,'Primary1').state,'unbound');
  assert.equal(units.slotState(centaur,'Primary1',true).state,'missing');
  assert.equal(units.slotState(centaur,'Primary3').state,'empty');
  const path=centaur.node.name+'/AbilityPrimary2QuickCast';
  const plan=unitOnlyPlan(data);
  plan.unitPlan=units.plan(data,selected,new Map([[path,'C']]));
  const target=plan.unitPlan.units[2];
  assert.equal(units.slotState(target,'Primary2').row.to,'B');
  assert.equal(units.slotState(target,'Primary2',true).row.to,'C');
  const result=buildResult(data,[],roster,plan);
  assert.equal(result,text.replace('"Q" "Mode"','"C" "Mode"'));
  verifyResult(data,[],roster,readBindings(result),plan);
});

test('T73: global courier commands do not imply a stored unit profile or a transferable Q', () => {
  const prefix = source.slice(0, source.indexOf('"Units"'));
  for (const text of [source, prefix+'}', prefix+'"Units" {} }']) {
    const data = readBindings(text);
    const review = units.plan(data, selected, new Map());
    assert.deepEqual(review.units, []);
    assert.deepEqual(review.commands.filter(c=>c.name.startsWith('Courier')).map(c=>c.key), ['F2','F3']);
    assert.equal(review.moves.length, 0);
    for (const profile of [courier, all]) {
      const plan = unitOnlyPlan(data);
      plan.unitPlan = units.plan(data, selected, new Map([[profile+'/'+first, 'L']]));
      assert.equal(plan.unitPlan.replacements.size, 0);
      assert.throws(()=>buildResult(data, [], roster, plan), /Недоступная запись/);
    }
  }
});

test('T74: hero transfer does not invent a courier or All Units profile', () => {
  const data = readBindings(source);
  const sets = [{entries:data.abilities, targets:new Set(['chen'])}];
  const plan = transferPlan(data, sets, roster);
  plan.unitPlan = units.plan(data, selected, new Map(), plan.released);
  const copy = readBindings(buildResult(data, sets, roster, plan));
  verifyResult(data, sets, roster, copy, plan);
  assert.deepEqual(units.scan(copy).units, []);
  assert.deepEqual(units.scan(copy).commands.filter(c=>c.group).map(c=>c.key), ['Q']);
  assert.equal(copy.templates.get('chen').some(n=>n.name===first), false);
  assert.equal(units.combination(copy.templates.get('axe')[0]), 'Q');
});

test('T75: distinguish omitted, empty, unbound, Cast and Quick Cast records without inferring defaults', () => {
  for (const profile of [courier, all]) {
    for (const [body, expected] of [
      ['', []],
      ['"AbilityPrimary1" {}', []],
      ['"AbilityPrimary1" { "Mode" "-1" }', []],
      ['"AbilityPrimary1" { "Key" "" }', []],
      ['"AbilityPrimary1" { "Key" "Q" }', ['Cast']],
      ['"AbilityPrimary1QuickCast" { "Key" "Q" "Mode" "2" }', ['QuickCast']]
    ]) {
      const block = '"'+profile+'" { '+body+' }';
      const data = readBindings(source.replace('"npc_dota_hero_axe"', block+' "npc_dota_hero_axe"'));
      const review = units.plan(data, selected, new Map());
      assert.equal(review.units.length, 1);
      const [unit] = review.units;
      assert.equal(unit.node.name, profile);
      assert.deepEqual(unit.bindings.filter(b=>b.selected && b.editable).map(b=>b.type), expected);
      assert.equal(review.replacements.size, 0);
    }
  }
});
