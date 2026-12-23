'use strict';

// Inspect the stored records, even when strict import rejects a hero profile.
// The report is deliberately not a source for buildResult.
const {readFileSync} = require('node:fs');
const {readBindingSections, readBindings, abilityName} = require('../../transfer.js');
const {normalizeKeyCode} = require('../../keyboard.js');

const slots = ['Primary1', 'Primary2', 'Primary3', 'Secondary1', 'Secondary2', 'Ultimate'];
const variants = slots.flatMap(slot => ['Ability' + slot, 'Ability' + slot + 'QuickCast']);

function inspect(source, plannedKey) {
  const {keys, units} = readBindingSections(source);
  const planned = normalizeKeyCode(plannedKey);
  const report = {
    importError: null, duplicates: [], missingVariants: [], units: [],
    groups: [], plannedMatches: [], groupMatches: [], malformed: []
  };
  try {
    readBindings(source, {strict:true});
  } catch (error) {
    report.importError = error.message;
  }

  function records(nodes, prefix, accepts) {
    const seen = new Set();
    const result = [];
    for (const node of nodes) {
      if (!accepts(node.name)) continue;
      const path = prefix + '/' + node.name;
      if (seen.has(node.name)) report.duplicates.push(path);
      seen.add(node.name);
      if (!node.children) {
        report.malformed.push(path);
        continue;
      }
      result.push({node, path});
    }
    return result;
  }

  function combination({node, path}) {
    const fields = new Map();
    for (const field of node.children) {
      if (!['Key', 'Modifier', 'Mode'].includes(field.name)) continue;
      if (fields.has(field.name) || field.children) {
        report.malformed.push(path + '/' + field.name);
        return;
      }
      fields.set(field.name, field.value);
    }
    const key = normalizeKeyCode(fields.get('Key'));
    if (!key) return;
    return {key, modifier: (fields.get('Modifier') || '').toUpperCase()};
  }

  const groups = new Map();
  for (const record of records(keys.children, 'Keys', name => /^ControlGroup\d+$/.test(name))) {
    const binding = combination(record);
    if (!binding) continue;
    const id = JSON.stringify(binding);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(record.path);
    report.groups.push(record.path);
  }

  function compare(record) {
    const binding = combination(record);
    if (!binding) return;
    if (planned && binding.key === planned && !binding.modifier) report.plannedMatches.push(record.path);
    for (const group of groups.get(JSON.stringify(binding)) ?? []) {
      report.groupMatches.push({group, path: record.path});
    }
  }

  for (const record of records(keys.children, 'Keys', name =>
    abilityName.test(name) || /^Courier(Select|Deliver|Burst|Shield)$/.test(name))) compare(record);

  for (const {node, path} of records(units?.children ?? [], 'Units', name => name.startsWith('npc_dota_'))) {
    const entries = records(node.children, path, name => abilityName.test(name));
    if (node.name.startsWith('npc_dota_hero_')) {
      const present = new Set(entries.map(e => e.node.name));
      const absent = variants.filter(name => !present.has(name));
      if (absent.length) report.missingVariants.push({path, absent});
    } else {
      report.units.push(node.name);
    }
    for (const entry of entries) compare(entry);
  }
  return report;
}

if (require.main === module) {
  try {
    const [, , file, key] = process.argv;
    if (!file) throw Error('node research/transfer/audit.cjs <файл.lst> [клавиша без модификатора]');
    const source = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(readFileSync(file));
    const report = inspect(source, key);
    console.log(report.importError || 'Структура принята редактором.');
    console.log('Повторы', report.duplicates);
    console.log('Некорректные поля', report.malformed);
    console.log('Профили с отсутствующими вариантами Cast или Quick Cast', report.missingVariants.length);
    for (const {path, absent} of report.missingVariants) console.log(path, absent.join(', '));
    console.log('Другие профили', report.units);
    console.log('Группы с клавишей', report.groups.length);
    console.log('Совпадения в файле требуют проверки в игре. Дубли показаны без выбора приоритета.');
    const other = path => !path.startsWith('Units/npc_dota_hero_');
    console.log('Совпадения с группами в записях героев', report.groupMatches.filter(m => !other(m.path)).length);
    for (const {group, path} of report.groupMatches) if (other(path)) console.log(group, path);
    if (key) {
      console.log('Выбранная клавиша без модификатора', normalizeKeyCode(key));
      console.log('Совпадения в записях героев', report.plannedMatches.filter(path => !other(path)).length);
      for (const path of report.plannedMatches) if (other(path)) console.log(path);
    }
  } catch (error) {
    console.error(error.code || error.message);
    process.exitCode = 1;
  }
}

module.exports = {inspect};
