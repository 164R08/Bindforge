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

function abilityRecords(nodes, path) {
  const records = checkedNodes(nodes, path, name => abilityName.test(name), true);
  for (const record of records.values()) {
    checkedNodes(record.children, [...path, record.name], name => ['Key','Modifier','Mode'].includes(name), false);
  }
  return [...records.values()];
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

function readBindings(source) {
  const {keys, units, root, flag} = readBindingSections(source);
  const path = ['KeyBindings'];
  const abilities = abilityRecords(keys.children, [...path, 'Keys']);
  const profiles = checkedNodes(units?.children ?? [], [...path, 'Units'], name => name.startsWith('npc_dota_hero_'), true);
  const templates = new Map();
  for (const profile of profiles.values()) {
    templates.set(profile.name.slice(14), abilityRecords(profile.children, [...path, 'Units', profile.name]));
  }
  return {templates,keys,source,root,units,abilities,heroes:new Set(templates.keys()),flag};
}
function transferable(n){return !n.name.includes("AutoCast")}
function resultEntries(data,sets,hero){
 const chosen=sets.find(s=>s.targets.has(hero));
 const existing=data.templates.get(hero);
 if(!chosen&&existing)return existing;
 return [...(chosen?.entries??data.abilities).filter(transferable),...(existing??[]).filter(n=>!transferable(n))];
}
function verifyResult(data, sets, catalog, parsed) {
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
  if (parsed.flag?.value !== '1') mismatch('KeyBindings/PerUnitKeybinds');
  const globals = data.abilities.map(entry => transferable(entry)
    ? {...entry, children:entry.children.filter(n => n.name !== 'Key' && n.name !== 'Modifier')}
    : entry);
  compare(globals, parsed.abilities, 'KeyBindings/Keys');
  const heroes = new Set([...catalog, ...data.heroes]);
  for (const id of heroes) {
    compare(resultEntries(data, sets, id), parsed.templates.get(id), 'KeyBindings/Units/npc_dota_hero_' + id);
  }
  for (const id of parsed.heroes) {
    if (!heroes.has(id)) mismatch('KeyBindings/Units/npc_dota_hero_' + id);
  }
}
function buildResult(data,sets,catalog){
 const nl=data.source.includes('\r\n')?'\r\n':'\n', edits=[],blocks=[];
 const raw=n=>n.raw??data.source.slice(n.start,n.end);
 for(const hero of new Set([...catalog,...data.heroes])){
  const existing=data.templates.get(hero);
  if(existing&&!sets.some(s=>s.targets.has(hero)))continue;
  const lines=resultEntries(data,sets,hero).filter(transferable).map(raw).join(nl);
  if(existing){
   const unit=data.units.children.find(n=>n.name==='npc_dota_hero_'+hero);
   for(const n of existing.filter(transferable))edits.push([n.start,n.end,'']);
   edits.push([unit.close,unit.close,nl+lines+nl]);
  }else blocks.push('"npc_dota_hero_'+hero+'"'+nl+'{'+nl+lines+nl+'}');
 }
 if(blocks.length){const at=data.units?.close??data.root.close;const group=blocks.join(nl);edits.push([at,at,data.units?nl+group+nl:nl+'"Units"'+nl+'{'+nl+group+nl+'}'+nl])}
 for(const n of data.abilities.filter(transferable))for(const child of n.children)if(['Key','Modifier'].includes(child.name))edits.push([child.start,child.end,'']);
 if(data.flag?.value!=='1')edits.push([data.flag?.start??data.root.close,data.flag?.end??data.root.close,'"PerUnitKeybinds" "1"'+nl]);
 let out=data.source;
 for(const [a,b,v] of edits.sort((x,y)=>y[0]-x[0]))out=out.slice(0,a)+v+out.slice(b);
 return out;
}

if (typeof module !== 'undefined') {
  module.exports = {readBindingSections, readBindings, abilityName, transferable, buildResult, verifyResult};
}
