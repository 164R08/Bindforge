'use strict';

// Only edit explicit assignments. ClientVersion 7049: dotakeys.lst (including
// UnitAliases) and npc_units.txt identify contexts, not inheritance or priority.
const UnitTransfer = ((ability, normalize) => {
  const groupKeys = [...'QWERDF'];
  const destinations = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    'MOUSE1','MOUSE2','MOUSE3','MOUSE4','MOUSE5','MWHEELUP','MWHEELDOWN',
    ...Array.from({length:12},(_,i)=>'F'+(i+1)),
    'SPACE','TAB','CAPSLOCK','PAGEUP','PAGEDOWN','HOME','END','INSERT',
    'UPARROW','LEFTARROW','DOWNARROW','RIGHTARROW','-','=','[',']',';',"'",
    ',', '.', '/', '\\', '`'];
  const neutralNames = new Set(('kobold kobold_tunneler kobold_taskmaster centaur_outrunner centaur_khan '+
    'fel_beast polar_furbolg_champion polar_furbolg_ursa_warrior warpine_raider mud_golem radigull '+
    'ogre_mauler ogre_magi giant_wolf alpha_wolf wildkin enraged_wildkin satyr_soulstealer satyr_hellcaller '+
    'jungle_stalker elder_jungle_stalker prowler_acolyte prowler_shaman eimermole eimermole_foreman '+
    'odobenus_footman odobenus_frostmage rock_golem granite_golem ice_shaman frostbitten_golem big_thunder_lizard '+
    'ogre_seal ogre_seal_pup small_thunder_lizard gnoll_assassin ghost dark_troll dark_troll_warlord satyr_trickster '+
    'forest_troll_berserker forest_troll_high_priest harpy_scout harpy_storm black_drake black_dragon '+
    'tadpole froglet grown_frog ancient_frog froglet_mage grown_frog_mage ancient_frog_mage').split(' '));
  const names = new Map([
    ['courier','Курьер'], ['neutral_default','Общие настройки юнитов · All Units'],
    ['lycan_wolf1','Волки Lycan'], ['lone_druid_bear','Медведь Lone Druid'],
    ['visage_familiar','Фамильяры Visage'], ['beastmaster_hawk','Ястреб Beastmaster'],
    ['brewmaster_earth','Brewling · Earth'], ['brewmaster_fire','Brewling · Fire'],
    ['brewmaster_storm','Brewling · Storm'], ['brewmaster_void','Brewling · Void'],
    ['elder_titan_ancestral_spirit','Дух Elder Titan'], ['templar_assassin_psionic_trap','Ловушка Templar Assassin'],
    ['necronomicon_archer','Лучник Necronomicon'], ['broodmother_web','Паутина Broodmother'],
    ['techies_remote_mine','Мина Techies']
  ]);
  const aliases = [
    [/^lycan_wolf[2-6]$/, 'lycan_wolf1'], [/^lone_druid_bear[1-4]$/, 'lone_druid_bear'],
    [/^visage_familiar[1-3]$/, 'visage_familiar'], [/^beastmaster_hawk_[1-4]$/, 'beastmaster_hawk'],
    [/^necronomicon_archer_[1-3]$/, 'necronomicon_archer'],
    [/^(brewmaster_(?:earth|storm|fire|void))_[1-6]$/, '$1'],
    [/^neutral_mud_golem_split(?:_doom)?$/, 'neutral_mud_golem']
  ];
  function context(node) {
    const short = node.name.slice('npc_dota_'.length);
    const alias = aliases.find(([pattern])=>pattern.test(short));
    const id = alias ? short.replace(...alias) : short;
    const neutral = id.startsWith('neutral_') && neutralNames.has(id.slice(8));
    const title = names.get(id) || (neutral ? 'Нейтрал · '+id.slice(8).replaceAll('_',' ') : node.name);
    const hints = [];
    if (id==='neutral_default') hints.push('Наследование All Units не подтверждено. Проверьте индивидуальные профили и переключение в игре.');
    if (aliases.some(([pattern,target])=>target===id) || id.startsWith('brewmaster_')) {
      hints.push('У нескольких вариантов существа может быть один профиль. Изменение затронет весь этот профиль.');
    }
    if (id==='lycan_wolf1') hints.push('У волков проверьте слот 1 в Summons и слот 5 в All Units. Номера относятся к разным раскладкам.');
    if (id.startsWith('brewmaster_')) hints.push('С Aghanim’s Scepter может пропасть возврат в героя (Primal Split Cancel). Можно пропустить профиль. Проверьте возврат в тренировке.');
    return {node,id,title,hints,known:names.has(id)||neutral};
  }

  function combination(entry) {
    if (!entry.children) return;
    const key = entry.children.filter(n=>n.name==='Key');
    const mod = entry.children.filter(n=>n.name==='Modifier');
    if (key.length!==1 || !key[0].value?.trim() || mod.length>1 || mod[0]?.children) return;
    const modifier = (mod[0]?.value || '').toUpperCase();
    const code = normalize(key[0].value);
    return modifier ? modifier+'+'+code : code;
  }

  function scan(data) {
    const commands = [], ambiguous = [];
    for (const entry of data.keys.children) {
      const key = combination(entry);
      if (key) commands.push({name:entry.name,key,group:/^ControlGroup\d+$/.test(entry.name)});
      else for (const field of entry.children || []) {
        if (field.name==='Key' && field.value?.trim()) ambiguous.push({name:entry.name,key:normalize(field.value)});
      }
    }
    const units = (data.units?.children || []).filter(n=>n.name.startsWith('npc_dota_') &&
      !n.name.startsWith('npc_dota_hero_')).map(context);
    for (const unit of units) {
      const records = unit.node.children || [];
      const seen = new Set();
      unit.bindings = [];
      if (!unit.known) unit.reason='Неизвестный профиль. Доступен только просмотр.';
      else if (!unit.node.children || units.some(u=>u!==unit && u.id===unit.id)) {
        unit.reason='Неоднозначный профиль или несколько вариантов одного профиля. Изменения отключены.';
      }
      for (const entry of records) {
        const match = ability.exec(entry.name);
        if (match) {
          const fields = (entry.children || []).filter(n=>['Key','Mode','Modifier'].includes(n.name));
          if (!entry.children || seen.has(entry.name) || fields.some(n=>n.children) ||
              new Set(fields.map(n=>n.name)).size!==fields.length) {
            unit.reason='Повтор или повреждение записи '+entry.name+'. Профиль сохранится без изменений.';
          }
          seen.add(entry.name);
        }
        const key = combination(entry);
        if (!key) continue;
        const path = unit.node.name+'/'+entry.name;
        const editable = Boolean(match && (!match[2] || match[2]==='QuickCast'));
        unit.bindings.push({entry,path,key,editable,slot:match?.[1],type:match?.[2] || (match?'Cast':entry.name)});
      }
    }
    return {commands,units,ambiguous};
  }

  // Change only the key token and, if requested, the modifier. Preserve comments,
  // Mode, ChannelCancel and every other byte of the original unit block.
  function rewrite(data,unit,moves) {
    const node=unit.node;
    let text=data.source.slice(node.start,node.end);
    const edits=[];
    for (const {entry,to} of moves) {
      const alt=to.startsWith('ALT+');
      const value=alt?to.slice(4):to;
      const key=entry.children.find(n=>n.name==='Key');
      const modifier=entry.children.find(n=>n.name==='Modifier');
      const replace=(field,v)=>edits.push([field.end-1-field.value.length,field.end-1,v]);
      replace(key,value);
      if (alt) {
        if (modifier) replace(modifier,'ALT');
        else edits.push([entry.close,entry.close,' "Modifier" "ALT" ']);
      }
    }
    for (const [a,b,v] of edits.sort((x,y)=>y[0]-x[0])) {
      text=text.slice(0,a-node.start)+v+text.slice(b-node.start);
    }
    return text;
  }

  function plan(data,selected,choices,released=new Set()) {
    const {units,commands,ambiguous}=scan(data);
    const errors=[], warnings=[], moves=[], replacements=new Map();
    const pending=new Set(choices.keys());
    const reserved=new Set([...commands.filter(c=>c.group).map(c=>c.key), ...selected]);
    const globals=commands.filter(c=>!released.has(c.name));
    for (const key of selected) {
      if (!groupKeys.includes(key)) errors.push('Неизвестная клавиша группы: '+key);
      for (const c of ambiguous) {
        if (c.key===key) warnings.push(key+' · Неоднозначное назначение Keys/'+c.name+'. Проверьте его в игре.');
      }
      for (const c of globals) {
        if (c.group && c.key===key) continue;
        if (c.key===key || c.key==='CTRL+'+key || c.key==='CONTROL+'+key) {
          warnings.push(c.key+' · Keys/'+c.name+' — проверьте '+(c.key===key?'выбор группы.':'назначение состава группы.'));
        }
      }
    }
    for (const unit of units) {
      for (const row of unit.bindings) {
        row.to=row.key;
        row.selected=selected.has(row.key);
        if (/^(CTRL|CONTROL)\+/.test(row.key) && selected.has(row.key.split('+')[1])) {
          warnings.push(row.key+' · '+unit.title+' — проверьте назначение состава группы.');
        }
        if (!row.selected || !row.editable || unit.reason || !choices.has(row.path)) continue;
        pending.delete(row.path);
        const to=choices.get(row.path);
        const code=typeof to==='string' ? to.replace(/^ALT\+/,'') : '';
        if (!destinations.includes(code)) {
          errors.push('Недопустимая клавиша для '+row.path);
          continue;
        }
        if (to===row.key) continue;
        row.to=to;
        moves.push(row);
      }
    }
    for (const path of pending) errors.push('Недоступная запись для переноса: '+path);
    for (const unit of units) {
      const changed=unit.bindings.filter(row=>row.to!==row.key);
      for (const row of changed) {
        const collision=unit.bindings.find(other=>other!==row && other.to===row.to);
        const command=globals.find(c=>c.key===row.to && !c.group && !/^(ShopSlot|ShopTab|Spectator)/i.test(c.name));
        const unclear=ambiguous.find(c=>c.key===row.to.replace(/^ALT\+/,''));
        if (reserved.has(row.to)) row.error='Клавиша занята группой или выбрана для неё.';
        else if (collision) row.error='В этом профиле уже назначено '+collision.entry.name+'.';
        else if (command) row.error='Занято общей командой Keys/'+command.name+'.';
        else if (unclear) row.error='Неоднозначное назначение Keys/'+unclear.name+'. Выберите другую клавишу.';
        if (row.error) errors.push(unit.title+' · '+row.to+' — '+row.error);
        else if (row.to.startsWith('ALT+')) warnings.push('Если у способности есть AutoCast, проверьте его и новое сочетание с Alt в тренировке.');
        for (const other of units) {
          if (other===unit || other.id==='courier' || unit.id==='courier') continue;
          if (unit.id!=='neutral_default' && other.id!=='neutral_default') continue;
          if (other.bindings.some(b=>b.to===row.to)) warnings.push(row.to+' · '+unit.title+' и '+other.title+' — проверьте действие общей и личной раскладок.');
        }
      }
      if (changed.length) replacements.set(unit.node,rewrite(data,unit,changed));
    }
    return {units,commands,errors,warnings,moves,replacements};
  }

  return {groupKeys,destinations,combination,scan,plan};
})(typeof module==='undefined' ? abilityName : require('./transfer.js').abilityName,
   typeof module==='undefined' ? normalizeKeyCode : require('./keyboard.js').normalizeKeyCode);

if (typeof module!=='undefined') module.exports=UnitTransfer;
