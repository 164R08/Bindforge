const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const engine = vm.createContext({});
vm.runInContext(fs.readFileSync(require.resolve('../transfer.js'), 'utf8'), engine);

const chen = 'npc_dota_hero_chen';
const cast = key => '"AbilityPrimary1" { "Key" "' + key + '" }';
const profile = key => '"' + chen + '" { ' + cast(key) + ' }';
const configuration = body => '"KeyBindings" { "Keys" { ' + cast('Q') + ' } ' + body + ' }';
const chosen = [{targets: new Set(['chen']), entries: [{name:'AbilityPrimary1', raw:cast('W')}]}];

for (const [label, source, path] of [
  ['two Chen profiles', configuration('"Units" { '+profile('E')+' '+profile('R')+' }'), 'Units/'+chen],
  ['two roots', configuration('')+configuration(''), 'KeyBindings'],
  ['two Keys', configuration('"Keys" {}'), 'KeyBindings/Keys'],
  ['two Units', configuration('"Units" {} "Units" {}'), 'KeyBindings/Units'],
  ['scalar hero', configuration('"Units" { "'+chen+'" "E" }'), 'Units/'+chen],
  ['two flags', configuration('"PerUnitKeybinds" "0" "PerUnitKeybinds" "1"'), 'KeyBindings/PerUnitKeybinds'],
  ['block flag', configuration('"PerUnitKeybinds" {}'), 'KeyBindings/PerUnitKeybinds'],
  ['duplicate slot', configuration('"Units" { "'+chen+'" { '+cast('E')+cast('R')+' } }'), chen+'/AbilityPrimary1'],
  ['scalar slot', configuration('"Units" { "'+chen+'" { "AbilityPrimary1" "E" } }'), chen+'/AbilityPrimary1'],
  ['duplicate Key', configuration('"Units" { "'+chen+'" { "AbilityPrimary1" { "Key" "R" "Key" "E" } } }'), 'AbilityPrimary1/Key']
]) {
  test('T26: '+label, () => {
    assert.throws(() => engine.buildResult(engine.readBindings(source), chosen, ['chen']), new RegExp(path));
  });
}

test('T29: compare all planned heroes, including unknown IDs and untouched AutoCast', () => {
  const extra = '"npc_dota_hero_extra" { "AbilityPrimary2AutoCast" { "Key" "R" } }';
  const unknown = '"Custom" { "x" "1" "x" "2" }';
  const data = engine.readBindings(configuration('"Units" { '+extra+' } '+unknown));
  const catalog = ['chen','axe'];
  const output = engine.buildResult(data, chosen, catalog);
  assert.ok(output.includes(unknown));
  const check = text => engine.verifyResult(data, chosen, catalog, engine.readBindings(text));
  check(output);
  assert.throws(() => check(output.replace(cast('W'),cast('E'))), /chen\/AbilityPrimary1/);
  const axe = engine.readBindings(output).templates.get('axe')[0];
  assert.throws(() => check(output.slice(0,axe.start)+output.slice(axe.end)), /axe\/AbilityPrimary1/);
  assert.throws(() => check(output.replace(extra,extra.replace('"R"','"F"'))), /extra\/AbilityPrimary2AutoCast/);
});

test('T29: verify modifiers, trigger mode, empty values, extra records and global clearing', () => {
  const binding = '"AbilityPrimary1QuickCast" { "Key" "Q" "Modifier" "ALT" "Mode" "2" "Custom" "" }';
  const data = engine.readBindings('"KeyBindings" { "Keys" { '+binding+' } }');
  const result = engine.buildResult(data, [], ['axe']);
  const check = text => engine.verifyResult(data, [], ['axe'], engine.readBindings(text));
  check(result);
  for (const change of [
    binding.replace('"ALT"', '"alt"'), binding.replace('"2"', '"1"'),
    binding.replace('"Custom" ""',''), binding + cast('E')
  ]) {
    assert.throws(() => check(result.replace(binding,change)), /npc_dota_hero_axe\/AbilityPrimary1/);
  }
  assert.throws(() => check(result.replace('"Keys" {','"Keys" { '+cast('E'))), /KeyBindings\/Keys\/AbilityPrimary1/);
  assert.throws(() => check(result.replace('"PerUnitKeybinds" "1"', '"PerUnitKeybinds" "0"')), /PerUnitKeybinds/);
});

test('T20: changing Quick Cast preserves global and personal AutoCast blocks', () => {
  const globalAuto = [
    '"AbilityPrimary1AutoCast" { "Key" "J" }',
    '"AbilityPrimary1AutoCastAlternate" { "Key" "K" }',
    '"AbilityPrimary1AutoCastAlternate2" { "Modifier" "ALT" "Key" "q" }'
  ];
  const personalAuto = [
    '"AbilityPrimary1AutoCastAlternate" { "Key" "R" "Mode" "-1" }',
    '"AbilityPrimary1AutoCastAlternate2" { "Key" "q" "Modifier" "ALT" "ChannelCancel" "ALT" }'
  ];
  const source = `"KeyBindings" {
    "Keys" {
      "AbilityPrimary1" { "Key" "A" "Modifier" "ALT" }
      "AbilityPrimary1QuickCast" { "Key" "Q" "Mode" "1" }
      ${globalAuto.join('\n')}
    }
    "Units" { "npc_dota_hero_drow_ranger" {
      "AbilityPrimary1QuickCast" { "Key" "Q" }
      ${personalAuto.join('\n')}
    } }
  }`;
  const input = engine.readBindings(source);
  const binding = '"AbilityPrimary1QuickCast" { "Key" "W" "Mode" "1" }';
  const set = { targets: new Set(['drow_ranger']), entries: [
    { name: 'AbilityPrimary1QuickCast', raw: binding }
  ] };
  const output = engine.buildResult(input, [set], ['drow_ranger', 'axe']);
  const parsed = engine.readBindings(output);
  const blocks = nodes => Array.from(nodes, n => output.slice(n.start, n.end));

  assert.deepEqual(blocks(parsed.abilities.filter(n => n.name.includes('AutoCast'))), globalAuto);
  // The missing personal Cast may depend on the shared Alt+A. Quick Cast is explicit.
  assert.equal(blocks(parsed.abilities)[0], '"AbilityPrimary1" { "Key" "A" "Modifier" "ALT" }');
  assert.ok(parsed.abilities[1].children.every(c => !['Key','Modifier'].includes(c.name)));
  const personal = parsed.templates.get('drow_ranger');
  assert.deepEqual(blocks(personal.filter(n => n.name.includes('AutoCast'))), personalAuto);
  assert.deepEqual(Array.from(personal[0].children,n=>[n.name,n.value]), [['Key','W'],['Mode','1']]);
  engine.verifyResult(input,[set],['drow_ranger','axe'],parsed);
  assert.deepEqual(blocks(parsed.templates.get('axe')), [
    '"AbilityPrimary1" { "Key" "A" "Modifier" "ALT" }',
    '"AbilityPrimary1QuickCast" { "Key" "Q" "Mode" "1" }'
  ]);
});
