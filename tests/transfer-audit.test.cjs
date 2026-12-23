'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {inspect} = require('../research/transfer/audit.cjs');
const {readBindings, buildResult, verifyResult} = require('../transfer.js');

const config = (keys, units = '') =>
  '"KeyBindings" { "Keys" { ' + keys + ' } "Units" { ' + units + ' } }';
const first = '"AbilityPrimary1" { "Key" "Q" "Mode" "0" }';
const second = '"AbilityPrimary2QuickCast" { "Key" "W" "Mode" "2" "ChannelCancel" "ALT" }';
const courier = '"npc_dota_courier" { ' + second + ' }';
const group = '"ControlGroup1" { "Key" "Q" }';
const field = (record, name) => record.children.find(n => n.name === name)?.value;

test('T47: a repeated ability is inspectable, never silently chosen by strict import', () => {
  const source = config(group, '"npc_dota_hero_axe" { ' + first +
    ' "AbilityPrimary1" { "Key" "X" } } ' + courier);
  const report = inspect(source, 'w');
  assert.throws(() => readBindings(source), /Повторная запись/);
  assert.match(report.importError, /AbilityPrimary1/);
  assert.deepEqual(report.duplicates, ['Units/npc_dota_hero_axe/AbilityPrimary1']);
  assert.deepEqual(report.plannedMatches, ['Units/npc_dota_courier/AbilityPrimary2QuickCast']);
  assert.throws(() => inspect('"KeyBindings" { "Keys" {} "Keys" {} }'), /Повторная запись/);
});

test('T48: named summons, default units and general courier commands have distinct paths', () => {
  const source = config(group + ' "CourierSelect" { "Key" "q" } "ControlGroupCycle" { "Key" "W" }',
    courier + ' "npc_dota_neutral_default" { "AbilityPrimary1" { "Key" "Q" "Modifier" "ALT" } }' +
    ' "npc_dota_test_summon" { ' + first + ' "AbilityUltimate" { "Key" "PGUP" } }');
  const report = inspect(source, 'PAGEUP');
  assert.deepEqual(report.groupMatches, [
    {group:'Keys/ControlGroup1', path:'Keys/CourierSelect'},
    {group:'Keys/ControlGroup1', path:'Units/npc_dota_test_summon/AbilityPrimary1'}
  ]);
  assert.deepEqual(report.plannedMatches, ['Units/npc_dota_test_summon/AbilityUltimate']);
  assert.equal(report.units.length, 3);
});

test('T49: an absent variant differs from a record with no key or an empty key', () => {
  const report = inspect(config(group, `"npc_dota_hero_axe" {
    "AbilityPrimary1" { "Mode" "0" }
    "AbilityPrimary2" { "Key" "" }
    "AbilityPrimary3" { "Key" "Q" "Key" "X" }
  }`), 'Q');
  const [profile] = report.missingVariants;
  assert.ok(profile.absent.includes('AbilityPrimary1QuickCast'));
  assert.ok(!profile.absent.includes('AbilityPrimary1'));
  assert.ok(!profile.absent.includes('AbilityPrimary2'));
  assert.deepEqual(report.malformed, ['Units/npc_dota_hero_axe/AbilityPrimary3/Key']);
  assert.deepEqual(report.plannedMatches, []);
});

test('T50: full transfer and a hypothetical Q-only file have different shared bindings', () => {
  const auto = '"AbilityPrimary1AutoCastAlternate2" { "Key" "Q" "Modifier" "ALT" }';
  const chen = '"npc_dota_hero_chen" { "AbilityPrimary1" { "Key" "Q" "Modifier" "ALT" } }';
  const source = config(first + second + auto, chen + courier);
  const original = readBindings(source);
  const roster = ['chen', 'dragon_knight'];
  const output = buildResult(original, [], roster);
  const full = readBindings(output);
  verifyResult(original, [], roster, full);
  assert.equal(field(full.abilities[1], 'Key'), undefined);
  assert.equal(field(full.templates.get('dragon_knight')[0], 'Key'), 'Q');
  for (const block of [chen, courier, auto]) assert.ok(output.includes(block));

  // Counterfactual fixture only. Do not send this through the production download path.
  const sharedW = full.abilities[1];
  const sample = output.slice(0, sharedW.start) + second + output.slice(sharedW.end);
  const selective = readBindings(sample);
  assert.equal(field(selective.abilities[1], 'Key'), 'W');
  assert.equal(field(selective.abilities[0], 'Key'), undefined);
  assert.equal(field(selective.templates.get('dragon_knight')[1], 'Key'), 'W');
  for (const block of [chen, courier, auto]) assert.ok(sample.includes(block));
  assert.throws(() => verifyResult(original, [], roster, selective), /AbilityPrimary2QuickCast/);

  const moved = readBindings(config(group + '"AbilityPrimary1" { "Mode" "0" }' + second, chen));
  const later = readBindings(buildResult(moved, [], roster));
  assert.equal(field(later.templates.get('dragon_knight')[0], 'Key'), undefined);
});

test('T51: a sparse source can remove another slot when replacing an existing profile', () => {
  const nested = '"npc_dota_hero_axe" { ' + first + ' } "npc_dota_hero_chen" { ' + second + ' }';
  const original = readBindings(config(first + second, nested));
  const roster = ['axe', 'chen'];
  const untouched = readBindings(buildResult(original, [], roster));
  assert.equal(untouched.templates.get('axe').length, 1);
  assert.equal(field(untouched.abilities[1], 'Key'), undefined);
  const sets = [{targets:new Set(['chen']), entries:original.templates.get('axe')}];
  const replaced = readBindings(buildResult(original, sets, roster));
  verifyResult(original, sets, roster, replaced);
  assert.deepEqual(replaced.templates.get('chen').map(n => n.name), ['AbilityPrimary1']);
});
