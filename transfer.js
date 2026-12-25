'use strict';
const abilityName = /^Ability(Primary[123]|Secondary[12]|Ultimate)(QuickCast|AutoCast(?:Alternate2?)?)?$/;

// Only names interpreted by Bindforge need a unique meaning. Other entries stay opaque.
function checkedNodes(nodes, path, accepts, block) {
  const found = new Map();
  for (const node of nodes) {
    if (!accepts(node.name)) continue;
    const location = [...path, node.name].join('/');
    if (found.has(node.name)) throw Error('Повторная запись: ' + location);
    if (Boolean(node.children) !== block) {
      throw Error((block ? 'Ожидается раздел: ' : 'Ожидается значение: ') + location);
    }
    found.set(node.name, node);
  }
  return found;
}

function abilityRecords(nodes, path, duplicates) {
  const records = nodes.filter(node => abilityName.test(node.name));
  const seen = new Set();
  for (const record of records) {
    const location = [...path, record.name].join('/');
    if (!record.children) throw Error('Ожидается раздел: ' + location);
    checkedNodes(record.children, [...path, record.name], name => ['Key','Modifier','Mode'].includes(name), false);
    if (seen.has(record.name)) {
      if (!duplicates) throw Error('Повторная запись: ' + location);
      duplicates.add(record.name);
    }
    seen.add(record.name);
  }
  return records;
}
// Keep source offsets so unrelated KeyValues entries survive byte-for-byte.
function readBindingSections(source) {
  const pattern = /\s+|\/\/[^\r\n]*|"[^"\r\n]*"|[{}]/gy;
  const tokens = [];
  let pos = 0;
  while (pos < source.length) {
    pattern.lastIndex = pos;
    const match = pattern.exec(source);
    if (!match) throw Error('Не удалось прочитать формат .lst.');
    pos = pattern.lastIndex;
    if (!/^\s|^\/\//.test(match[0])) tokens.push({value:match[0],start:match.index,end:pos});
  }
  let cursor = 0;
  function entries(depth) {
    if (depth > 32) throw Error('Слишком много вложенных разделов.');
    const result = [];
    while (cursor < tokens.length && tokens[cursor].value !== '}') {
      const key = tokens[cursor++], value = tokens[cursor++];
      if (!key.value.startsWith('"') || !value) throw Error('Повреждённая запись в файле.');
      const node = {name:key.value.slice(1,-1),start:key.start,end:value.end};
      if (value.value === '{') {
        node.children = entries(depth+1);
        const close = tokens[cursor++];
        if (close?.value !== '}') throw Error('Раздел файла не завершён.');
        node.close = close.start;
        node.end = close.end;
      } else if (value.value.startsWith('"')) node.value = value.value.slice(1,-1);
      else throw Error('Некорректное значение в файле.');
      result.push(node);
    }
    return result;
  }
  const roots = entries(0);
  const root = checkedNodes(roots, [], name => name === 'KeyBindings', true).get('KeyBindings');
  const path = ['KeyBindings'];
  const sections = checkedNodes(root?.children ?? [], path, name => name === 'Keys' || name === 'Units', true);
  const keys = sections.get('Keys'), units = sections.get('Units');
  if (cursor !== tokens.length || !keys) throw Error('Ожидается файл dotakeys_personal.lst с разделом KeyBindings/Keys.');
  const flag = checkedNodes(root.children, path, name => name === 'PerUnitKeybinds', false).get('PerUnitKeybinds');
  return {keys, units, root, flag};
}

function readBindings(source, {strict = false} = {}) {
  const {keys, units, root, flag} = readBindingSections(source);
  const path = ['KeyBindings'];
  const abilities = abilityRecords(keys.children, [...path, 'Keys']);
  const profiles = checkedNodes(units?.children ?? [], [...path, 'Units'], name => name.startsWith('npc_dota_hero_'), true);
  const templates = new Map(), excluded = new Map(), profilesById = new Map();
  for (const profile of profiles.values()) {
    const id = profile.name.slice(14);
    if (!id) throw Error('Не указан ID героя в KeyBindings/Units.');
    const duplicates = new Set();
    const entries = abilityRecords(profile.children, [...path, 'Units', profile.name], strict ? undefined : duplicates);
    profilesById.set(id, profile);
    if (duplicates.size) excluded.set(id, duplicates);
    else templates.set(id, entries);
  }
  return {templates,excluded,profilesById,keys,source,root,units,abilities,heroes:new Set(profilesById.keys()),flag};
}
function transferable(n){return !n.name.includes("AutoCast")}
const bindingValue = (entry, name) => entry?.children.find(n => n.name === name)?.value;
const hasKey = entry => Boolean(bindingValue(entry, 'Key')?.trim());
const bindingFields = ['Key', 'Modifier', 'Mode'];

function applyEdits(source, edits) {
  const parts = [];
  let end = source.length;
  for (const [a,b,v] of edits.sort((x,y) => y[0]-x[0])) {
    if (b > end || a > b || a < 0) throw Error('Несовместимые изменения файла.');
    parts.push(source.slice(b,end),v);
    end = a;
  }
  parts.push(source.slice(0,end));
  return parts.reverse().join('');
}

// Only patch binding fields. The recipient owns its comments, ChannelCancel and unknown fields.
function mergeBinding(data, prior, incoming) {
  if (!prior || prior === incoming) return incoming;
  if (!hasKey(incoming) && !incoming.cleared) return prior;
  const fields = hasKey(incoming) && bindingValue(incoming,'Mode') !== undefined
    ? bindingFields : ['Key','Modifier'];
  const children = [...prior.children], edits = [], additions = [];
  for (const name of fields) {
    const index = children.findIndex(node => node.name === name);
    const old = children[index];
    const value = bindingValue(incoming,name);
    if (value === old?.value) continue;
    const replacement = value === undefined ? '' : '"'+name+'" "'+value+'"';
    if (old) {
      edits.push([old.start-prior.start,old.end-prior.start,replacement]);
      if (value === undefined) children.splice(index,1);
      else children[index] = {name,value};
    } else {
      children.push({name,value});
      additions.push(replacement);
    }
  }
  // Insert new fields together so the written order matches the verified plan.
  if (additions.length) edits.push([prior.close-prior.start,prior.close-prior.start,' '+additions.join(' ')+' ']);
  if (!edits.length) return prior;
  return {name:prior.name, children, raw:applyEdits(data.source.slice(prior.start,prior.end),edits)};
}

function resultEntries(data, sets, hero) {
  const chosen = sets.find(s => s.targets.has(hero));
  if (data.excluded.has(hero)) {
    if (chosen) throw Error('Повторная запись: Units/npc_dota_hero_'+hero+'/'+[...data.excluded.get(hero)][0]);
    return [];
  }
  const existing = data.templates.get(hero);
  if (!chosen && existing) return existing;
  const base = existing ?? data.abilities.filter(transferable);
  const merged = new Map();
  for (const entry of chosen?.entries ?? base) {
    if (!transferable(entry)) continue;
    // The standalone guide also passes complete records as raw strings.
    let incoming = entry;
    if (!entry.children) {
      const [parsed] = readBindings('"KeyBindings" { "Keys" { '+entry.raw+' } }').abilities;
      if (parsed?.name !== entry.name) throw Error('Неверная запись: '+entry.name);
      incoming = {...entry, children:parsed.children};
    }
    const prior = base.find(n => n.name === incoming.name);
    // Moving W out of this slot is not a request to delete a recipient's L.
    // Explicit Delete has no displacement guard and is reviewed before download.
    if(existing && incoming.displaced){
      const normalize = typeof module==='undefined' ? normalizeKeyCode : require('./keyboard.js').normalizeKeyCode;
      const key = prior && normalize(bindingValue(prior,'Key'));
      const modifier = prior && bindingValue(prior,'Modifier')?.toUpperCase();
      if(!key || [modifier,key].filter(Boolean).join('+')!==incoming.displaced) continue;
    }
    merged.set(incoming.name, mergeBinding(data, prior, incoming));
  }
  for (const entry of base) if (!merged.has(entry.name)) merged.set(entry.name,entry);
  return [...merged.values()];
}

// DR-10: the cleared Cast saved by Dota contained only Mode=-1. Mode alone
// is also common on bound slots. Do not infer this state from a missing block,
// an empty Key, Quick Cast, or a record just created by the editor.
function isClearedPersonalCast(data, id, record) {
  return record && !record.name.endsWith('QuickCast') &&
    record.children.length === 1 && bindingValue(record,'Mode') === '-1' &&
    data.templates.get(id)?.includes(record);
}

function transferPlan(data, sets, catalog, keep = new Set()) {
  const heroes = new Set([...catalog,...data.heroes]);
  const entries = new Map(), retained = new Map(), released = new Set(), cleared = new Map();
  const assigned = new Set();
  for (const set of sets) {
    if (data.excluded.has(set.source)) throw Error('Нельзя копировать профиль с повтором: '+set.source);
    for (const id of set.targets) {
      if (!heroes.has(id)) throw Error('Неизвестный получатель: '+id);
      if (assigned.has(id)) throw Error('Две раскладки для героя: '+id);
      assigned.add(id);
    }
  }
  for (const id of heroes) entries.set(id,resultEntries(data,sets,id));
  for (const entry of data.abilities.filter(transferable).filter(hasKey)) {
    const blockedBy = [], unbound = [];
    for (const [id,records] of entries) {
      const duplicates = data.excluded.get(id);
      const profile = duplicates ? data.profilesById.get(id).children : records;
      const personal = profile.find(n => n.name === entry.name);
      if (duplicates?.has(entry.name)) blockedBy.push(id);
      else if (isClearedPersonalCast(data,id,personal)) unbound.push(id);
      else if (!hasKey(personal)) blockedBy.push(id);
    }
    if (unbound.length) cleared.set(entry.name,unbound);
    if (blockedBy.length || keep.has(entry.name)) retained.set(entry.name,blockedBy);
    else released.add(entry.name);
  }
  return {entries, retained, released, cleared};
}
function unitOnlyPlan(data) {
  const entries = new Map([...data.heroes].map(id=>[id,data.templates.get(id) ?? []]));
  return {unitsOnly:true,entries,released:new Set()};
}
function verifyResult(data, sets, catalog, parsed, plan = transferPlan(data,sets,catalog)) {
  function mismatch(path) {
    throw Error('Результат отличается от плана: ' + path);
  }
  function fields(nodes) {
    return nodes.map(n => [n.name, n.children ? fields(n.children) : n.value]);
  }
  function compare(expected, actual, path) {
    if (!actual) mismatch(path);
    const remaining = new Map(actual.map(entry => [entry.name, entry]));
    for (const entry of expected) {
      const saved = remaining.get(entry.name);
      if (!saved) mismatch(path + '/' + entry.name);
      const matches = entry.children
        ? JSON.stringify(fields(entry.children)) === JSON.stringify(fields(saved.children))
        : entry.raw === parsed.source.slice(saved.start, saved.end);
      if (!matches) mismatch(path + '/' + entry.name);
      remaining.delete(entry.name);
    }
    if (remaining.size) mismatch(path + '/' + remaining.keys().next().value);
  }
  if (parsed.flag?.value !== (plan.unitsOnly ? data.flag?.value : '1')) mismatch('KeyBindings/PerUnitKeybinds');
  const globals = data.abilities.map(entry => plan.released.has(entry.name)
    ? {...entry, children:entry.children.filter(n => n.name !== 'Key' && n.name !== 'Modifier')}
    : entry);
  compare(globals, parsed.abilities, 'KeyBindings/Keys');
  const raw = (file,node) => node && file.source.slice(node.start,node.end);
  for (const [id,entries] of plan.entries) {
    const path = 'KeyBindings/Units/npc_dota_hero_' + id;
    if (data.excluded.has(id)) {
      if (raw(data,data.profilesById.get(id)) !== raw(parsed,parsed.profilesById.get(id))) mismatch(path);
    } else compare(entries, parsed.templates.get(id), path);
  }
  for (const id of parsed.heroes) {
    if (!plan.entries.has(id)) mismatch('KeyBindings/Units/npc_dota_hero_' + id);
  }
  // Compare opaque records independently, including repeated unknown names and their order.
  function untouched(before, after, accepts, path) {
    const collect = (file,nodes) => (nodes ?? []).filter(accepts).map(n => raw(file,n));
    if (JSON.stringify(collect(data,before)) !== JSON.stringify(collect(parsed,after))) mismatch(path);
  }
  untouched(data.keys.children,parsed.keys.children,n => !abilityName.test(n.name),'Keys');
  const nonHeroes = file => (file.units?.children ?? []).filter(n=>!n.name.startsWith('npc_dota_hero_'));
  const beforeUnits = nonHeroes(data), afterUnits = nonHeroes(parsed);
  if (beforeUnits.length !== afterUnits.length) mismatch('Units');
  beforeUnits.forEach((unit,i)=>{
    const expected = plan.unitPlan?.replacements.get(unit) ?? raw(data,unit);
    if (expected !== raw(parsed,afterUnits[i])) mismatch('Units/'+unit.name);
  });
  for (const move of plan.unitPlan?.moves ?? []) {
    const [unitName,recordName] = move.path.split('/');
    const unit = afterUnits.find(n=>n.name===unitName);
    const saved = unit?.children?.find(n=>n.name===recordName);
    const alt = move.to.startsWith('ALT+');
    if (bindingValue(saved,'Key') !== (alt ? move.to.slice(4) : move.to) ||
        (bindingValue(saved,'Modifier') || '') !== (alt ? 'ALT' : '')) mismatch('Units/'+move.path);
    const other = n=>!['Key','Modifier'].includes(n.name);
    untouched(move.entry.children,saved.children,other,'Units/'+move.path);
  }
  untouched(data.root.children,parsed.root.children,n => !['Keys','Units','PerUnitKeybinds'].includes(n.name),'KeyBindings');
  if (buildResult(data,sets,catalog,plan) !== parsed.source) mismatch('текст файла вне плана');
}
function buildResult(data,sets,catalog,plan = transferPlan(data,sets,catalog)) {
  const nl = data.source.includes('\r\n') ? '\r\n' : '\n', edits = [], blocks = [];
  const raw = n => n.raw ?? data.source.slice(n.start,n.end);
  if (plan.unitPlan?.errors.length) throw Error(plan.unitPlan.errors.join(' '));
  for (const [unit,text] of plan.unitPlan?.replacements ?? []) {
    if (!data.units?.children.includes(unit) || unit.name.startsWith('npc_dota_hero_')) throw Error('Профиль не из текущего файла.');
    edits.push([unit.start,unit.end,text]);
  }
  if (plan.unitsOnly) {
    if (!edits.length) throw Error('Выберите новое сочетание хотя бы для одной способности юнита.');
    return applyEdits(data.source,edits);
  }
  if (![...plan.entries.values()].some(records => records.some(n => transferable(n) && hasKey(n)))) {
    throw Error('Нет назначенных клавиш Cast или Quick Cast для переноса. Проверьте источник и получателей.');
  }
  for (const [hero,records] of plan.entries) {
    if (data.excluded.has(hero)) continue;
    const existing = data.templates.get(hero);
    if (existing === records) continue;
    const extra = [];
    for (const entry of records.filter(transferable)) {
      const prior = existing?.find(n => n.name === entry.name);
      if (!prior) extra.push(raw(entry));
      else if (prior !== entry) edits.push([prior.start,prior.end,raw(entry)]);
    }
    const lines = extra.join(nl);
    if (!existing) {
      if (!records.some(hasKey)) throw Error('Получился пустой профиль: '+hero+'. Задайте клавиши или измените получателей.');
      blocks.push('"npc_dota_hero_'+hero+'"'+nl+'{'+nl+lines+nl+'}');
    } else if (extra.length) {
      const at = data.profilesById.get(hero).close;
      edits.push([at,at,nl+lines+nl]);
    }
  }
  if (blocks.length) {
    const at = data.units?.close ?? data.root.close;
    const group = blocks.join(nl);
    edits.push([at,at,data.units ? nl+group+nl : nl+'"Units"'+nl+'{'+nl+group+nl+'}'+nl]);
  }
  for (const entry of data.abilities) {
    if (!plan.released.has(entry.name)) continue;
    for (const node of entry.children) {
      if (['Key','Modifier'].includes(node.name)) edits.push([node.start,node.end,'']);
    }
  }
  if (data.flag?.value !== '1') edits.push([data.flag?.start ?? data.root.close,data.flag?.end ?? data.root.close,'"PerUnitKeybinds" "1"'+nl]);
  return applyEdits(data.source,edits);
}

if (typeof module !== 'undefined') {
  module.exports = {readBindingSections, readBindings, abilityName, transferable, transferPlan, unitOnlyPlan, buildResult, verifyResult};
}
