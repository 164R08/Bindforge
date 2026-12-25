const aliases={antimage:'Anti-Mage',rattletrap:'Clockwerk',shredder:'Timbersaw',necrolyte:'Necrophos',skeleton_king:'Wraith King',furion:"Nature’s Prophet",zuus:'Zeus',wisp:'Io',nevermore:'Shadow Fiend',abyssal_underlord:'Underlord',obsidian_destroyer:'Outworld Destroyer',magnataur:'Magnus',windrunner:'Windranger',doom_bringer:'Doom',centaur:'Centaur Warrunner',queenofpain:'Queen of Pain',life_stealer:'Lifestealer',vengefulspirit:'Vengeful Spirit'};
const nameOf=n=>Object.hasOwn(aliases,n)?aliases[n]:n.split('_').map(s=>s.charAt(0).toUpperCase()+s.slice(1)).join(' ');
const field=(entry,name)=>entry.children.find(n=>n.name===name)?.value;
const combo=n=>[field(n,'Modifier'),normalizeKeyCode(field(n,'Key'))].filter(Boolean).join('+');
const $=id=>document.getElementById(id), E=(tag,text='')=>Object.assign(document.createElement(tag),{textContent:text});
const slots=['Primary1','Primary2','Primary3','Secondary1','Secondary2','Ultimate'];
let data,sets=[],hero='chen',sequence=0;
const keepShared=new Set();
const unitKeys=new Set(), unitChoices=new Map();
let unitsOnly=false;
let originalBytes,backupRead=0;
const title=i=>quickMode?'Раскладка '+(i+1):sets[i].name;
const people=()=>[...new Set([...roster,...data.heroes])].sort((a,b)=>nameOf(a).localeCompare(nameOf(b)));
function button(text,click){const b=E('button',text);b.onclick=click;return b}
function appendQuickCastControl(cell,group,name,entry,original,slot){
 const mode=entry && field(entry,'Mode');
 const sourceMode=original && field(original,'Mode');
 const controlId='quick-mode-'+slot;
 function setMode(value){
  edit(group,name,{Mode:value});
  $(controlId).focus({preventScroll:true});
 }
 const next=mode==='1'?'2':'1';
 const toggle=button('',()=>setMode(next));
 toggle.id=controlId;
 toggle.className='quickModeButton';
 const symbol=E('b',mode==='1'?'↓':mode==='2'?'↑':'·');
 symbol.setAttribute('aria-hidden','true');
 const label=mode==='1'?'Нажатие':mode==='2'?'Отпускание':'Из файла';
 toggle.append(symbol,E('span',label));
 toggle.setAttribute('aria-label','Слот '+slot+' · '+label+'. Переключить на '+(next==='1'?'нажатие':'отпускание'));
 toggle.disabled=!loaded;
 cell.append(toggle);
 if(mode!==sourceMode){
  const reset=button('Как в файле',()=>setMode(sourceMode));
  reset.className='quickReset';
  cell.append(reset);
 }
}
function make(entries){return {name:'Основной',entries:[...entries],targets:new Set(),source:'',sourceOpen:false}}
function updateEntry(s,name,changes,displaced){
 const old=s.entries.find(n=>n.name===name);
 const children=(old?.children||[]).filter(n=>!Object.hasOwn(changes,n.name));
 for(const [k,v] of Object.entries(changes))if(v)children.push({name:k,value:v});
 const raw='"'+name+'"\n{\n'+children.map(n=>n.start!==undefined?data.source.slice(n.start,n.end):'"'+n.name+'" "'+n.value+'"').join('\n')+'\n}';
 const cleared=Object.hasOwn(changes,'Key')?!changes.Key:old?.cleared;
 const entry={name,children,raw,cleared,displaced:Object.hasOwn(changes,'Key')?displaced:old?.displaced};
 if(old)s.entries.splice(s.entries.indexOf(old),1,entry);else s.entries.push(entry);
}
function edit(s,name,changes){
 s.lastEdit={entries:[...s.entries],name};
 updateEntry(s,name,changes);
 render();
}
function undoEdit(s){
 if(!s.lastEdit)return;
 const {entries,name}=s.lastEdit;
 s.entries=entries;
 s.lastEdit=undefined;
 render();
 $('sets').querySelector(name?'[data-binding="'+name+'"]':'.bulkActions button')?.focus({preventScroll:true});
}
function assignKey(s,slot,variant,key,modifier){
 const name='Ability'+slot+variant;
 const combination=[modifier.toUpperCase(),normalizeKeyCode(key)].filter(Boolean).join('+');
 const current=s.entries.find(entry=>entry.name===name);
 if(key&&current&&UnitTransfer.combination(current)===combination){
  render();
  return;
 }
 const owners=key?s.entries.filter(entry=>transferable(entry)&&UnitTransfer.combination(entry)===combination):[];
 if(owners.length>1){
  render({rejected:{attempt:name,owners:owners.map(n=>n.name),key:combination}});
  return;
 }
 const from=owners[0]?.name;
 s.lastEdit={entries:[...s.entries],name,from,key:key?combination:''};
 if(from)updateEntry(s,from,{Key:'',Modifier:''},combination);
 updateEntry(s,name,{Key:key,Modifier:key?modifier:''});
 render();
 $('sets').querySelector('[data-binding="'+name+'"]')?.focus({preventScroll:true});
}
function capture(b,save){if(!loaded){$('file').click();return}b.classList.add('listening');b.textContent='Нажмите…';b.focus();b.onblur=render;
 function finish(key,mod){b.onblur=null;b.onkeydown=null;b.onpointerdown=null;b.onwheel=null;save(key,mod)}
 b.onkeydown=e=>{e.preventDefault();if(e.key==='Escape'){b.onblur=null;render();return}if(['Alt','Shift','Control','Meta'].includes(e.key))return;
 const key=['Delete','Backspace'].includes(e.key)?'':capturedKeyCode(e.code);
 finish(key,e.altKey?'ALT':'')};
 b.onpointerdown=e=>{e.preventDefault();finish('MOUSE'+([1,3,2,4,5][e.button]||1),e.altKey?'ALT':'')};b.onwheel=e=>{e.preventDefault();finish(e.deltaY<0?'MWHEELUP':'MWHEELDOWN',e.altKey?'ALT':'')};
}
let quickMode=true,quickSet,loaded=false,step=0,choosingMode=false;
function activeSets(){return quickMode?[quickSet]:sets}
let advancedVisited=false,pickerData,recipientSet;
$('change').onclick=()=>{
 if(quickMode&&!advancedVisited){sets=[{...make(quickSet.entries),source:quickSet.source}];advancedVisited=true}
 quickMode=!quickMode;
 recipientSet=quickMode?undefined:sets[0];

 $('devicePanel').open=true;
 setPane('heroes');
 render();
 if(recipientSet)revealRecipients();
};
function setPane(pane){
 $('editing').dataset.pane=pane;
 $('showHeroes').setAttribute('aria-pressed',pane==='heroes');
 $('showKeys').setAttribute('aria-pressed',pane==='keys');
}
$('showHeroes').onclick=()=>setPane('heroes');
$('showKeys').onclick=()=>setPane('keys');
$('chooseQuick').onclick=()=>{choosingMode=false;render()};
$('chooseManual').onclick=()=>{choosingMode=false;$('change').click()};
$('chooseUnits').onclick=()=>{
 unitsOnly=true;
 choosingMode=false;
 goStep(2);
};
function revealRecipients(){
 setPane('heroes');
 const picker=$('picker');
 picker.scrollIntoView({block:'nearest'});
 picker.querySelector('input').focus({preventScroll:true});
}
function sourceEntries(id){
 return data.templates.get(id)??data.abilities;
}
function hasSourceEdits(group){
 if(group.source===null)return true;
 const originals=sourceEntries(group.source);
 if(group.entries.length!==originals.length)return true;
 const byName=new Map(originals.map(entry=>[entry.name,entry]));
 return group.entries.some(entry=>{
  const original=byName.get(entry.name);
  return !original||entry.cleared||['Key','Modifier','Mode'].some(name=>field(entry,name)!==field(original,name));
 });
}
function applySource(group,id){
 if(data.excluded.has(id))return;
 function finish(){
  group.sourceOpen=false;
  render();
  $('sets').querySelector('.routeTabs button')?.focus({preventScroll:true});
 }
 function replace(){
  group.source=id;
  group.baseline=undefined;
  group.entries=[...sourceEntries(id)];
  group.lastEdit=undefined;
  finish();
 }
 if(group.source===id){
  finish();
  return;
 }
 if(!hasSourceEdits(group)){
  replace();
  return;
 }
 const dialog=$('sourceDialog');
 $('sourceReplace').onclick=()=>{
  dialog.close();
  replace();
 };
 dialog.showModal();
}
function attributeGrid(host,group=null,choosing=false,query=''){
 const search=E('input');search.type='search';search.placeholder='Найти героя';search.setAttribute('aria-label','Найти героя');
 search.value=query;
 const board=E('div');board.className='attributeBoard';
 function fill(){
  board.replaceChildren();
  for(const [attr,title] of [['str','Сила'],['agi','Ловкость'],['int','Интеллект'],['all','Универсалы'],['unknown','Другие']]){
   const names=people().filter(n=>!data.excluded.has(n)&&(!choosing||data.templates.has(n))&&(attributes[n]||'unknown')===attr&&(nameOf(n)+' '+n).toLowerCase().includes(search.value.trim().toLowerCase()));if(!names.length)continue;
   const col=E('div');col.className='attributeCol '+attr;const heading=E('h4'),icon=E('img');icon.src='attributes/'+({str:'strength',agi:'agility',int:'intelligence',all:'universal'})[attr]+'.png';icon.alt=title;heading.title=title;if(attr==='unknown')heading.textContent=title;else heading.append(icon);col.append(heading);
   const tiles=E('div');tiles.className='faces';
   for(const n of names){
    const face=button('',null);
    if(!choosing){
     face.dataset.previewHero=n;
     face.onpointerenter=()=>preview(n);
     face.onpointerleave=()=>preview();
     face.onfocus=()=>preview(n);
     face.onblur=()=>preview();
    }

    const img=E('img');if(roster.includes(n))img.src='portraits/'+n+'.png';img.alt=roster.includes(n)?'':nameOf(n);img.loading='lazy';face.append(img);face.title=nameOf(n);face.setAttribute('aria-label',nameOf(n));
    if(data.heroes.has(n)){face.classList.add('profileFace');face.title+=' · Личный профиль';face.setAttribute('aria-label',face.title)}
    if(host.id==='previewGrid'){
     face.setAttribute('aria-pressed',hero===n);
     face.onclick=()=>{hero=n;$('heroDialog').close();preview();};
    }else if(choosing){face.setAttribute('aria-pressed',group.source===n);face.onclick=()=>applySource(group,n)}
    else if(group){
     face.append(E('span',nameOf(n)));
     const owner=sets.find(s=>s.targets.has(n));
     face.setAttribute('aria-pressed',owner===group);
     if(owner){
      const badge=E('b',sets.indexOf(owner)+1);
      badge.className='ownerBadge';
      face.append(badge);
      face.title+=' · '+owner.name+(owner===group?' · Снять выбор':' → '+group.name);
      face.setAttribute('aria-label',face.title);
     }
     face.onclick=()=>{
      if(owner===group)owner.targets.delete(n);
      else assignHeroes(group,[n]);
      hero=n;
      render();
      const updated=[...host.querySelectorAll('[data-preview-hero]')].find(tile=>tile.dataset.previewHero===n);
      updated?.focus({preventScroll:true});
     }
    }
    tiles.append(face)
   }col.append(tiles);board.append(col)
  }
  if(!board.children.length)board.append(E('p','Героев не найдено'))
 }
 search.oninput=fill;
 const tools=E('div');tools.className='atlasTools';tools.append(search,E('span','◆ Личный профиль'));
 if(group&&!choosing){
  const heading=E('h3',group.name+' · Выбрано: '+group.targets.size);
  host.append(heading);
  const remaining=people().filter(n=>!data.heroes.has(n)&&!sets.some(s=>s.targets.has(n)));
  const addRemaining=button('Выбрать свободных без профиля ('+remaining.length+')',()=>{
   for(const n of remaining)group.targets.add(n);
   render()
  });
  addRemaining.disabled=remaining.length===0;
  const clearTargets=button('Снять весь выбор',()=>{group.targets.clear();render()});
  clearTargets.disabled=group.targets.size===0;
  const addFound=button('Добавить найденных',()=>{
   const ids=[...board.querySelectorAll('[data-preview-hero]')].map(b=>b.dataset.previewHero).filter(n=>!group.targets.has(n));
   if(ids.length)confirmHeroes(group,ids);
  });
  addFound.id='addFound';
  search.oninput=()=>{
   fill();
   addFound.hidden=!search.value.trim();
   addFound.disabled=!board.querySelector('[aria-pressed=false]');
  };
  tools.append(addFound,addRemaining,clearTargets);
  host.append(E('p','Цифра на портрете — номер шаблона. Нажмите на героя, чтобы перенести его сюда или снять выбор.'));
 }
 host.append(tools,board);search.oninput()
}
$('choosePreviewHero').onclick=()=>{
 const grid=$('previewGrid');
 grid.replaceChildren();
 attributeGrid(grid);
 $('heroDialog').showModal();
 grid.querySelector('input').focus();
};
$('closeHeroDialog').onclick=()=>$('heroDialog').close();
function render({rejected}={}){
 $('templateStatus').textContent='';
 if(loaded&&!quickMode){
  const picker=$('picker');
  const query=pickerData===data?picker.querySelector('input')?.value:'';
  picker.replaceChildren();
  attributeGrid(picker,recipientSet,false,query);
  pickerData=data;
 }
 $('setBar').hidden=quickMode;
 $('recipientPanel').hidden=quickMode;

 $('setTabs').replaceChildren(...(quickMode?[]:sets.map((set,index)=>{
  const tab=button((index+1)+' · '+set.name+' ('+set.targets.size+')',()=>{
   recipientSet=set;
   render();
   $('setTabs').children[index].focus({preventScroll:true});
  });
  tab.setAttribute('aria-pressed',set===recipientSet);
  tab.title=set.name+' · Выбрано: '+set.targets.size;
  tab.setAttribute('aria-controls','sets picker');
  return tab;
 })));
 const s=quickMode?quickSet:recipientSet;
 const i=quickMode?0:sets.indexOf(s);
 if(!quickMode){
  const tabs=$('setTabs'),active=tabs.children[i];
  if(active.offsetLeft<tabs.scrollLeft||active.offsetLeft+active.offsetWidth>tabs.scrollLeft+tabs.clientWidth){
   tabs.scrollLeft=active.offsetLeft-(tabs.clientWidth-active.offsetWidth)/2;
  }
 }
 const box=E('section'),head=E('div');head.className='heading';
 head.append(E('h2',quickMode?'Назначения':title(i)));
 box.append(head);
 if(!quickMode)appendTemplateControls(box,head,s);
 const deck=E('div');
 deck.className='slots';
 const originals=s.baseline??sourceEntries(s.source);
 const common=UnitTransfer.scan(data).commands.filter(c=>UnitTransfer.gameplay(c.name)&&!abilityName.test(c.name));
 for(const [index,slot] of slots.entries()){
  const cell=E('div');
  cell.className='slot';
  const heading=E('div');
  heading.className='slotHeading';
  heading.append(E('small','Слот '+(index+1)));
  cell.append(heading);
  const notes=E('div');
  notes.className='slotNotes';
  for(const [suffix,cast] of castModes){
   const name='Ability'+slot+suffix;
   const entry=s.entries.find(n=>n.name===name);
   const original=originals.find(n=>n.name===name);
   const value=entry&&field(entry,'Key')?combo(entry):'';
   const row=E('div');
   row.className='slotBinding';
   const key=button(value||'—',()=>capture(key,(k,m)=>assignKey(s,slot,suffix,k,m)));
   key.dataset.binding=name;
   key.className=value?(field(entry,'Modifier')?.toUpperCase()==='ALT'?'bindAlt':'bindMain'):'emptyBinding';
   if(rejected?.owners.includes(name))key.classList.add('occupiedKey');
   if(s.lastEdit?.from===name)key.classList.add('vacatedKey');
   if(s.lastEdit?.name===name||s.lastEdit?.changed?.has(name))key.classList.add('updatedKey');
   if(rejected?.attempt===name){
    key.classList.add('rejectedKey');
    const warning=E('small',unitKeyLabel(rejected.key)+' назначена несколько раз. Сначала освободите лишнее назначение: '+rejected.owners.map(castLabel).join(', ')+'.');
    warning.className='bindingConflict';
    warning.id='bindingConflict';
    warning.setAttribute('role','alert');
    key.setAttribute('aria-describedby',warning.id);
    notes.append(warning);
   }
   key.setAttribute('aria-label','Слот '+(index+1)+' · '+cast+' · '+(value||'назначить'));
   key.title=(value?'Изменить':'Назначить')+' клавишу · '+cast;
   row.append(key,E('small',cast));
   cell.append(row);
   if(value){
    for(const risk of bindingRisks(entry,common)){
     const note=E('small',risk.text);
     note.setAttribute('role','status');
     note.className='slotRisk '+risk.level;
     notes.append(note);
    }
   }
   const previous=original&&field(original,'Key')?combo(original):'';
   if(previous!==value){
    const change=E('small',cast+' · '+(previous||'Без клавиши')+' → '+(value||'Без клавиши'));
    change.className='slotChange';
    notes.append(change);
   }
   if(suffix && (value || entry))appendQuickCastControl(notes,s,name,entry,original,index+1);
  }
  cell.append(notes);
  deck.append(cell);
 }
 box.append(deck);
 if(s.lastEdit)appendLastEdit(box,s);
 box.append(E('p','Выберите слот и нажмите клавишу. Занятая клавиша перейдёт в этот слот. Delete очищает назначение, Esc отменяет ввод. Пустое место в исходной раскладке сохраняет клавишу получателя.'));
 appendCommandList(box,common,$('sets').querySelector('.commandList')?.open);
 if(!quickMode){
  const area=E('div');area.className='routing';
  const route=E('div');route.className='routeTabs';
  const source=button('',()=>{s.sourceOpen=!s.sourceOpen;render()});
  source.setAttribute('aria-expanded',s.sourceOpen);
  source.append(E('small','Взять назначения из'),E('b',s.source===null?'Шаблон из JSON':s.source?nameOf(s.source):'Общие способности'));
  route.append(source);area.append(route);
  if(s.sourceOpen){
   area.append(button('Использовать общие способности',()=>applySource(s,'')));
   attributeGrid(area,s,true);
  }
  box.append(area)
 }
 $('sets').replaceChildren(box);
 updateSummary(editorTransferPlan());
 preview();showStep()
 if(rejected)$('sets').querySelector('.rejectedKey')?.focus({preventScroll:true});
}
const castModes=[['','Обычный каст'],['QuickCast','Quick Cast']];
function castLabel(name){
 const [,slot,suffix='']=abilityName.exec(name);
 return 'Слот '+(slots.indexOf(slot)+1)+' · '+castModes.find(([mode])=>mode===suffix)[1];
}
function appendLastEdit(box,s){
 const {name,from,key,entries}=s.lastEdit;
 const bar=E('div');
 bar.className='editNotice';
 const status=E('div');
 status.setAttribute('role','status');
 const before=entries.find(n=>n.name===name);
 const prior=before&&UnitTransfer.combination(before);
 if(s.lastEdit.batch){
  status.append(E('span',s.lastEdit.batch));
 }else if(from){
  status.append(E('kbd',unitKeyLabel(key)),E('span',castLabel(from)),E('b','→'),E('span',castLabel(name)));
 }else{
  status.append(E('span',castLabel(name)));
  if(key===undefined)status.append(E('span','Изменён режим применения'));
  else status.append(E('kbd',unitKeyLabel(prior||'—')),E('b','→'),E('kbd',unitKeyLabel(key||'—')));
 }
 const undo=button('Отменить',()=>undoEdit(s));
 undo.className='undoEdit';
 undo.setAttribute('aria-label','Отменить последнее изменение раскладки');
 bar.append(status,undo);
 box.append(bar);
}
function bindingRisks(entry,commands){
 const key=UnitTransfer.combination(entry);
 if(!key)return [];
 const risks=[];
 for(const cmd of commands){
  if(cmd.key!==key)continue;
  const label=unitKeyLabel(key)+' · '+UnitTransfer.commandLabel(cmd.name);
  if(cmd.group){
   risks.push({level:'groupInfo',text:label+'. С выбранным героем способность может сработать вместо выбора группы. Назначение группы через Ctrl проверяйте отдельно.'});
  }else{
   risks.push({level:'commandRisk',text:label+'. При выборе героя эта команда может стать недоступна на '+unitKeyLabel(key)+'.'});
  }
 }
 return risks;
}
function slotBindingLabels(entries,slot,suffix){
 const name='Ability'+slot+suffix;
 return entries.filter(entry=>entry.name===name&&field(entry,'Key')).map(entry=>{
  const key=combo(entry).replace(/^ALT\+/i,'Alt+');
  if(!suffix)return key;
  const mode=field(entry,'Mode');
  const trigger=mode==='1'?'При нажатии':mode==='2'?'При отпускании':
   mode===undefined?'Режим из файла':'Режим из файла (Mode='+JSON.stringify(mode)+')';
  return key+' · '+trigger;
 });
}
function abilityIcon(heroId,index){
 if(['morphling','invoker','rubick','kez','lone_druid','troll_warlord'].includes(heroId))return null;
 const id=abilitiesByHero[heroId]?.[index];
 if(!id||id==='generic_hidden')return null;
 const image=E('img');
 image.alt='';
 image.src='https://cdn.cloudflare.steamstatic.com/apps/dota2/images/dota_react/abilities/'+id+'.png';
 image.onerror=()=>image.remove();
 return image;
}
let showOriginal=false;
function preview(previewHero=hero){
 if(!previewHero||data.excluded.has(previewHero))return;
 const before=data.templates.get(previewHero)??data.abilities,after=resultEntries(data,activeSets(),previewHero),shown=showOriginal?before:after;
 const idx=activeSets().findIndex(s=>s.targets.has(previewHero));$('choosePreviewHero').textContent=nameOf(previewHero)+' ▾';$('profileStatus').replaceChildren(E('span',showOriginal?(data.heroes.has(previewHero)?'Исходный личный профиль':'Исходные общие назначения'):(idx>=0?'Получит: '+title(idx):data.heroes.has(previewHero)?'Сохранит личный профиль':'Копия исходных общих назначений')));
 $('previewPortrait').hidden=!roster.includes(previewHero);
 if(!$('previewPortrait').hidden)$('previewPortrait').src='portraits/'+previewHero+'.png';
 document.querySelectorAll('#sets .slotHeading').forEach((heading,index)=>{
  heading.querySelector('img')?.remove();
  const image=abilityIcon(previewHero,index);
  if(image)heading.prepend(image);
 });
 $('before').setAttribute('aria-pressed',showOriginal);
 $('after').setAttribute('aria-pressed',!showOriginal);
 if($('devicePanel').open)renderDeviceMap(shown,previewHero);
}
function updateSummary(plan){
 const selected=new Set(activeSets().flatMap(s=>[...s.targets]));
 $('summary').textContent=(quickMode?'Новых профилей: ':'Выбрано вручную: ')+selected.size+' · Получат исходные общие: '+people().filter(n=>!selected.has(n)&&!data.heroes.has(n)).length+' · Общих назначений будет снято: '+plan.released.size;
 $('editSummary').textContent=$('summary').textContent;
 $('summary').textContent+=' · Сохранят личный профиль: '+[...data.heroes].filter(id=>!selected.has(id)).length;
}
$('devicePanel').ontoggle=()=>{
 if($('devicePanel').open)preview();
};
function renderDeviceMap(shown,previewHero){
 const bindings=new Map();
 const registerBinding=(entry,allowAlt)=>{
  const key=field(entry,'Key');
  const modifier=(field(entry,'Modifier')||'').toUpperCase();
  if(!key||(modifier&&!allowAlt))return;
  const code=modifier+normalizeKeyCode(key);
  if(!bindings.has(code))bindings.set(code,[]);
  bindings.get(code).push(entry);
 };
 for(const entry of data.keys.children){
  if(entry.children&&UnitTransfer.gameplay(entry.name)&&!data.abilities.includes(entry)&&
    ['','ALT'].includes((field(entry,'Modifier')||'').toUpperCase()))registerBinding(entry,true);
 }
 for(const entry of shown.filter(transferable))registerBinding(entry,true);
 function cap(k,label=k){const c=E('span');c.append(E('b',label));c.className='cap';const hints=[];for(const mod of ['','ALT']){const ns=bindings.get(mod+k)||[];if(!ns.length)continue;c.classList.add(mod?'alternate':'ordinary');if(mod){const badge=E('span','Alt');badge.className='altLabel';c.append(badge)}hints.push((mod?'Alt+':'')+k+' · '+ns.map(n=>{const i=slots.findIndex(slot=>n.name.startsWith('Ability'+slot));if(i<0)return UnitTransfer.commandLabel(n.name);const quick=n.name.endsWith('QuickCast');const trigger=field(n,'Mode');return 'Слот '+(i+1)+' · '+(quick?'Quick Cast · '+(trigger==='1'?'при нажатии':trigger==='2'?'при отпускании':'режим из файла'):'Обычный каст')}).join(', '));const j=slots.findIndex(id=>ns.some(n=>n.name.startsWith('Ability'+id)));if(j<0)continue;const mark=E('em',String(j+1));mark.className=mod?'alt':'';c.append(mark);const im=abilityIcon(previewHero,j);if(!im)continue;im.className=mod?'alt':'';im.onload=()=>mark.hidden=true;im.onerror=()=>im.remove();c.append(im)}c.title=hints.join('\n');if(k==='SPACE')c.style.flex=5;return c}
 $('map').replaceChildren(...KEY_ROWS.map(row=>{
  const line=E('div');line.className='row';
  for(const key of row){if(key.gap)continue;const tile=cap(normalizeKeyCode(key.id),key.id==='LIGHT'?'RGB':key.label);if(/^(ESCAPE|[LR](CTRL|WIN|SHIFT)|PRTSC|LIGHT|FN)$/.test(key.id))tile.classList.add('systemKey');tile.style.flex=String(key.gap||key.w||1);line.append(tile)}
  return line;
 }));
 const shell=E('div');shell.className='mouseShell';
 for(const [id,label,part] of [['MOUSE1','M1','left'],['MOUSE2','M2','right'],['MOUSE3','M3','wheel'],['MOUSE4','4','back'],['MOUSE5','5','forward']]){
  const tile=cap(id,label);tile.classList.add(part);tile.title=[id,tile.title].filter(Boolean).join(' · ');shell.append(tile)
 }
 const wheel=E('div');wheel.className='scrollKeys';wheel.append(cap('MWHEELUP','↑ Колесо'),cap('MWHEELDOWN','↓ Колесо'),cap('MOUSE4','M4'),cap('MOUSE5','M5'));$('mouse').replaceChildren(shell,wheel);
}
$('before').onclick=()=>{showOriginal=true;preview()};$('after').onclick=()=>{showOriginal=false;preview()};
$('add').onclick=()=>templateNameDialog('new');
$('saveTemplates').onclick=saveTemplates;
$('loadTemplates').onclick=()=>$('templateFile').click();
$('templateFile').onchange=loadTemplates;
$('file').onchange=async e=>{
 const file=e.target.files[0];
 if(!file)return;
 const id=++sequence;
 resetTemplateImport();
 e.target.value='';
 originalBytes=undefined;
 backupRead++;
 keepShared.clear();
 unitKeys.clear();
 unitChoices.clear();
 unitsOnly=false;
 $('backupStatus').textContent='';
 delete $('backupStatus').dataset.error;
 $('checkBackup').classList.toggle('actionCue',false);
 $('profileWarning').replaceChildren();
 if($('sourceDialog').open)$('sourceDialog').close();
 exportText=undefined;
 $('download').disabled=true;
 loaded=false;
 step=0;
 showStep();
 try{
  const bytes=await file.arrayBuffer();
  if(id!==sequence)return;
  data=readBindings(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));
  for(const command of UnitTransfer.scan(data).commands){
   if(command.group&&UnitTransfer.groupKeys.includes(command.key))unitKeys.add(command.key);
  }
  originalBytes=new Uint8Array(bytes);
  const warning=$('profileWarning');
  if(data.excluded.size){
   warning.append(E('strong','Повтор назначения. Эти профили останутся без изменений.'));
   for(const [id,names] of data.excluded){
    warning.append(E('div',nameOf(id)+' · '+[...names].join(', ')));
   }
   warning.append(E('div','Их нельзя выбрать для копирования или замены. Остальные герои доступны.'));
  }
  const extra=[...data.heroes].filter(id=>!roster.includes(id));
  if(extra.length)warning.append(E('div','Вне каталога Bindforge: '+extra.join(', ')+'. Проверьте ID перед заменой личных настроек.'));
  sets=[make(data.abilities)];
  recipientSet=undefined;
  loaded=true;
  showOriginal=false;
  advancedVisited=false;
  choosingMode=true;
  quickMode=true;
  $('devicePanel').open=true;
  step=1;
  quickSet=make(data.abilities);
  quickSet.targets=new Set(people().filter(n=>!data.heroes.has(n)));
  hero=people().find(id=>!data.excluded.has(id));
  $('work').hidden=false;
  $('status').textContent=file.name;
  render();
 }catch(err){
  if(id!==sequence)return;
  loaded=false;
  originalBytes=undefined;
  step=0;
  showStep();
  $('status').textContent=err.message;
 }
};
let exportText;
function saveCopy(content,name){
 const u=URL.createObjectURL(new Blob([content]));
 const a=E('a');
 a.href=u;
 a.download=name;
 a.click();
 setTimeout(()=>URL.revokeObjectURL(u),2000);
}
$('download').onclick=()=>{
 if(exportText===undefined||!loaded||step!==2)return;
 saveCopy(exportText,'dotakeys_personal.lst');
 $('outcome').textContent='Файл передан браузеру. Перед установкой проверьте резервную копию.';
};
$('backup').onclick=()=>{
 if(!originalBytes)return;
 saveCopy(originalBytes,'dotakeys_personal.backup.lst');
 backupRead++;
 delete $('backupStatus').dataset.error;
 $('checkBackup').classList.add('actionCue');
 $('backupStatus').textContent='Оригинал передан браузеру. Для сверки выберите сохранённый файл.';
};
$('checkBackup').onclick=()=>$('backupFile').click();
$('backupFile').onchange=async e=>{
 const file=e.target.files[0];
 if(!file||!originalBytes)return;
 e.target.value='';
 const read=++backupRead;
 const status=$('backupStatus');
 delete status.dataset.error;
 $('checkBackup').classList.toggle('actionCue',false);
 status.textContent='Сверяем файлы…';
 try{
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(read!==backupRead)return;
  const equal=bytes.length===originalBytes.length&&bytes.every((byte,i)=>byte===originalBytes[i]);
  status.dataset.error=String(!equal);
  status.textContent=equal?file.name+' совпадает с оригиналом байт в байт.':'Файлы отличаются. Не используйте эту копию для восстановления.';
 }catch{
  if(read!==backupRead)return;
  status.dataset.error='true';
  status.textContent='Не удалось прочитать копию. Выберите сохранённый файл ещё раз.';
 }
};

const stepNames=['Файл','Раскладки','Проверка'];
function goStep(target){
 if(unitsOnly&&target!==2){
  unitsOnly=false;
  choosingMode=true;
 }
 step=target;showStep();$('steps').scrollIntoView({block:'start'});
}
function showStep(){
 $('steps').hidden=false;
 $('steps').replaceChildren(...stepNames.map((name,i)=>{
  const b=button((i+1)+' · '+name,()=>goStep(i));b.disabled=(i>0&&!loaded)||(i===2&&choosingMode);
  if(i===step)b.setAttribute('aria-current','step');return b
 }));
 $('upload').hidden=step!==0;
 $('profileWarning').hidden=step===0||!$('profileWarning').children.length;
 if(step!==2){exportText=undefined;$('download').disabled=true}

 $('modeChoice').hidden=step!==1||!choosingMode;
 $('quickCount').textContent='Получателей: '+quickSet.targets.size+' · Одна общая раскладка';
 $('editing').hidden=step!==1||choosingMode;
 $('finish').hidden=step!==2;
 $('actions').hidden=step===0;
 $('actions').classList.toggle('editingActions',step===1&&quickMode&&!choosingMode);
 $('editing').dataset.mode=quickMode?'quick':'manual';
 $('editNext').hidden=step!==1||choosingMode;
 $('next').textContent='К проверке';
 $('modeTitle').textContent=quickMode?'Общая раскладка':'Раскладки героев';
 $('modeHint').textContent=quickMode?(quickSet.targets.size?'Герои без личного профиля ('+quickSet.targets.size+').':'У всех героев уже есть личный профиль.'):'Выберите шаблон и отметьте героев. JSON сохраняет все шаблоны и их героев. Файл .lst для игры доступен на шаге проверки.';
 $('change').textContent=quickMode?'Выбрать героев вручную':'Вернуться к быстрой установке';
 if(step===2)renderExportReview();
}
function changedSlots(before,after){
 const changes=[];
 slots.forEach((slot,index)=>{
  for(const [suffix,cast] of castModes){
   const from=slotBindingLabels(before,slot,suffix);
   const to=slotBindingLabels(after,slot,suffix);
   if(from.length===to.length&&from.every((binding,i)=>binding===to[i]))continue;
   changes.push({
    label:'Слот '+(index+1)+' · '+cast,
    hadBinding:from.length>0,
    from:from.join(' / ')||'Без клавиши',
    to:to.join(' / ')||'Без клавиши'
   });
  }
 });
 return changes;
}
function changeList(changes){
 const list=E('ul');
 list.className='exportChanges';
 for(const {label,from,to} of changes){
  const item=E('li');
  item.append(E('strong',label),E('span','Было: '+from),E('span','Стало: '+to));
  list.append(item);
 }
 return list;
}
function appendUnitBindingReview(host, parsed){
 const readCombination=entry=>{
  const id=UnitTransfer.combination(entry);
  if(id)return {id,label:id.replace(/^ALT\+/,'Alt+')};
 };
 const groups=new Map();
 for(const entry of parsed.keys.children){
  if(!/^ControlGroup\d+$/.test(entry.name))continue;
  const binding=readCombination(entry);
  if(!binding)continue;
  if(!groups.has(binding.id))groups.set(binding.id,new Set());
  groups.get(binding.id).add(entry.name);
 }
 const details=E('details');
 const summary=E('summary');
 details.append(summary,E('p','Назначения из готового файла. Совпадение с группой нужно проверить в игре при выборе этого юнита.'));
 let matches=0;
 for(const {node:unit,title} of UnitTransfer.scan(parsed).units){
   const id=unit.name;
   if(!unit.children)continue;
   const list=E('ul');
   for(const entry of unit.children){
    const ability=abilityName.exec(entry.name);
    if(!ability)continue;
    const binding=readCombination(entry);
    if(!binding)continue;
    const suffix=ability[2];
    const type=suffix==='QuickCast'?'Quick Cast':suffix??'Обычный каст';
    const mode=field(entry,'Mode');
    let trigger='';
    if(suffix==='QuickCast'){
     trigger=mode==='1'?' · при нажатии':mode==='2'?' · при отпускании':' · режим из файла';
    }
    const matching=groups.get(binding.id);
    if(matching)matches++;
    const item=E('li',binding.label+' · '+type+trigger+(mode===undefined?'':' · Mode='+mode));
    item.append(
     E('p',matching
      ? 'Совпадение с группой в файле · '+[...matching].map(name=>'Keys/'+name).join(', ')
      : 'Группа на это сочетание в файле не указана.'),
     E('code','Units/'+id+'/'+entry.name)
    );
    list.append(item);
   }
   if(list.children.length){
    details.append(E('h3',title));
    if(id==='npc_dota_neutral_default'){
     details.append(E('p','У отдельных существ могут быть свои назначения.'));
    }
    details.append(list);
   }
 }
 if(details.children.length===2)return;
 summary.textContent='Назначения курьера и юнитов в экспорте'+(matches?' · Совпадений с группами: '+matches:'');
 host.append(details);
}
function unitKeyLabel(key){return key.replace(/^ALT\+/,'Alt+').replace(/(^|\+)SEMICOLON$/,'$1;')}

function appendCommandList(host,commands,open=false){
 if(!commands.length)return;
 const details=E('details');
 details.open=open;
 details.className='commandList';
 details.append(E('summary','Занятые клавиши · общие команды из файла'),
   E('p','Проверьте, как вернуться к герою, остановить юнита и переключить выделение. В файле могут отсутствовать стандартные назначения игры.'));
 const list=E('ul');
 for(const {key,name} of commands){
  const item=E('li');
  item.title='Keys/'+name;
  item.append(E('kbd',unitKeyLabel(key)),E('span',UnitTransfer.commandLabel(name)));
  list.append(item);
 }
 details.append(list);
 host.append(details);
}

function unitDestination(row,title,plan,unit){
 const select=E('select');
 select.id='unit-key-'+row.entry.start;
 select.dataset.path=row.path;
 select.setAttribute('aria-label',title+' · новое сочетание');
 const keep=E('option','Оставить '+row.key);
 keep.value='';
 select.append(keep);
 for(const prefix of ['','ALT+']){
  const options=E('optgroup');
  options.label=prefix?'С Alt':'Без модификатора';
  for(const key of UnitTransfer.destinations){
   if(prefix+key===row.key)continue;
   const taken=plan.conflicts(unit,row,prefix+key);
   const marker=taken.some(c=>!c.optional)?' · ⚠ ':' · проверить · ';
   const option=E('option',unitKeyLabel(prefix+key)+(taken.length?marker+taken.map(c=>c.label).join(', '):''));
   option.value=prefix+key;
   options.append(option);
  }
  select.append(options);
 }
 select.value=unitChoices.get(row.path)??'';
 if(row.error)select.setAttribute('aria-invalid','true');
 select.onchange=()=>{
  if(select.value)unitChoices.set(row.path,select.value);
  else unitChoices.delete(row.path);
  renderExportReview();
  $(select.id)?.focus({preventScroll:true});
 };
 return select;
}

function unitSlotTable(unit){
 const table=E('table');
 table.className='unitSlots';
 table.setAttribute('aria-label',unit.title+' · исходные назначения');
 const body=E('tbody'),header=E('tr');
 table.append(body);
 body.append(header);
 header.append(E('th','Слот'));
 slots.forEach((_,i)=>header.append(E('th',String(i+1))));
 const labels={missing:['—','Нет записи'],unbound:['∅','Запись без клавиши'],empty:['∅','Пустое поле Key'],unclear:['?','Неоднозначная запись']};
 for(const quick of [false,true]){
  const tr=E('tr'),type=quick?'Quick Cast':'Обычный каст';
  body.append(tr);
  tr.append(E('th',type));
  for(const slot of slots){
   const {state,row}=UnitTransfer.slotState(unit,slot,quick);
   const cell=E('td');
   tr.append(cell);
   cell.dataset.state=state;
   if(!row){
    const [mark,title]=labels[state];
    cell.textContent=mark;
    cell.title=title;
    cell.setAttribute('aria-label',title);
    continue;
   }
   const key=E('kbd',unitKeyLabel(row.key));
   if(row.selected){
    key.className=row.key===row.to||row.error?'unitMatch':'unitReplaced';
    key.title=row.key===row.to?'Совпадает с клавишей группы':row.error?'Проверьте замену':'Замена на '+unitKeyLabel(row.to);
   }
   cell.append(key);
  }
 }
 return table;
}

function missingUnitProfiles(host,units){
 const missing=['courier','neutral_default'].filter(id=>!units.some(u=>u.id===id));
 if(!missing.length)return false;
 const box=E('div');
 box.className='unitUnknown';
 for(const id of missing){
  const title=id==='courier'?'Курьер':'All Units';
  const line=E('div');
  line.append(E('strong',title),E('span','Профиля нет в файле'));
  box.append(line);
 }
 box.append(E('p','Без профиля Bindforge не видит клавиши способностей. Проверьте обычный каст и Quick Cast в Dota 2. Если клавиша группы занята, переназначьте способность в игре и после выхода откройте обновлённый файл.'));
 host.append(box);
 return true;
}

function showUnitPlan(plan,listOpen){
 const host=$('unitReview');
 const {commands,units,moves,errors,warnings}=plan;
 const warn=(parent,message)=>{
  const note=E('p',message);
  note.className='unitWarning';
  parent.append(note);
 };
 const heading=E('h3','Курьер и подконтрольные существа');
 const picker=E('div');
 picker.className='unitKeys';
 picker.setAttribute('role','group');
 picker.setAttribute('aria-label','Клавиши подконтрольных групп');
 host.replaceChildren(heading,E('p','Отметьте текущие или будущие клавиши групп. Выберите замену для каждой мешающей способности. Сами группы настраиваются в Dota 2.'),picker);
 appendCommandList(host,commands.filter(c=>UnitTransfer.gameplay(c.name)&&!abilityName.test(c.name)),listOpen);
 const help=E('details');
 help.append(E('summary','Какие клавиши можно использовать повторно?'),
  E('p','⚠ означает, что новая привязка блокирует экспорт. «Проверить» позволяет оставить обе команды. После переноса испытайте клавишу в тренировке за героя и за выбранного юнита.'),
  E('p','Курьер и кентавр могут использовать клавишу предмета или телепорта героя. Для курьера можно также попробовать атаку или переход к следующему юниту. Сверьте назначение Tab в своём файле. Для других существ атака и переключение могут понадобиться.'),
  E('p','Оставьте доступными остановку, выбор героя, групп и других юнитов, захват камеры, глиф, сканирование и голосовой чат. Вспомните про магазин и фильтры целей, например при подборе предмета под героем.'));
 host.append(help);
 for(const key of UnitTransfer.groupKeys){
  const numbers=commands.filter(c=>c.group&&c.key===key).map(c=>c.name.slice(12));
  const tile=button('',()=>{
   if(unitKeys.has(key)){
    unitKeys.delete(key);
    for(const unit of units)for(const row of unit.bindings)if(row.key===key)unitChoices.delete(row.path);
   }else unitKeys.add(key);
   renderExportReview();
   $(tile.id).focus({preventScroll:true});
  });
  tile.id='unit-group-'+key;
  tile.setAttribute('aria-pressed',String(unitKeys.has(key)));
  tile.append(E('strong',key),E('small',numbers.length?'Группа '+numbers.join(', '):'План'));
  picker.append(tile);
 }
 if(moves.length)host.append(E('p','Снятие отметки с клавиши отменит её переносы у юнитов.'));
 const status=E('p');
 status.setAttribute('role','status');
 host.append(status);
 const incomplete=missingUnitProfiles(host,units)||units.some(u=>u.reason);
 const general=commands.filter(c=>/^Courier/.test(c.name));
 if(general.length){
  const details=E('details');
  details.append(E('summary','Общие команды курьера · без изменений'));
  for(const c of general)details.append(E('p',unitKeyLabel(c.key)+' · Keys/'+c.name));
  host.append(details);
 }
 if(units.length)host.append(E('p','Исходные назначения · — нет записи · ∅ запись без клавиши · ? неоднозначная запись'));
 const others=E('details');
 const otherTitle=E('summary');
 others.append(otherTitle);
 let remaining=0;
 // Keep matching cards first and stable while choosing destinations.
 const matched=unit=>unit.bindings.some(row=>row.selected);
 for(const unit of [...units].sort((a,b)=>Number(matched(b))-Number(matched(a)))){
  const rows=unit.bindings.filter(row=>row.selected);
  const card=E('article');
  card.className='unitCard';
  card.dataset.profile=unit.id;
  const title=E('h4',unit.id==='neutral_centaur_khan'?'Кентавр · Centaur Conqueror':unit.title);
  const badge=E('span');
  badge.className='unitBadge';
  const hits=rows.filter(r=>r.to===r.key||r.error);
  badge.textContent=unit.reason?'Только просмотр':!unitKeys.size?'В файле':hits.length?
   'Совпадение · '+[...new Set(hits.map(r=>unitKeyLabel(r.key)))].join(', '):
   rows.length?'Замена выбрана':'Нет явных совпадений';
  if(hits.length||unit.reason)badge.classList.add('attention');
  title.append(badge);
  card.append(title,unitSlotTable(unit));
  if(unit.reason)warn(card,unit.reason);
  for(const hint of unit.hints)warn(card,hint);
  if(unit.id==='lycan_wolf1'){
   const shared=units.find(u=>u.id==='neutral_default');
   if(shared&&!shared.reason){
    const fifth=shared.bindings.filter(b=>b.slot===slots[4]).map(b=>b.type+' · '+unitKeyLabel(b.to));
    card.append(E('p','All Units, слот 5 после переноса — '+(fifth.join(', ')||'нет явной клавиши')+'.'));
   }
  }
  const slotList=E('details');
  slotList.append(E('summary','Все записи слотов, включая AutoCast'),E('code','Units/'+unit.node.name));
  for(const [index,slot] of slots.entries()){
   const bindings=unit.bindings.filter(b=>b.slot===slot).map(b=>b.type+' · '+unitKeyLabel(b.key));
   slotList.append(E('p','Слот '+(index+1)+' — '+(bindings.join(', ')||'нет явной клавиши')));
  }
  card.append(slotList);
  for(const row of rows){
   const line=E('div');
   line.className='unitMove';
   const type=row.type==='QuickCast'?'Quick Cast':row.type==='Cast'?'Обычный каст':row.type;
   const label=(row.slot?'Слот '+(slots.indexOf(row.slot)+1)+' · ':'')+type;
   const mode=field(row.entry,'Mode');
   const trigger=row.type==='QuickCast'?(mode==='1'?' · нажатие':mode==='2'?' · отпускание':' · режим из файла'):'';
   const desc=E('div');
   desc.append(E('strong',label+trigger),E('small',row.entry.name));
   const keys=E('b');
   keys.append(E('kbd',unitKeyLabel(row.key)));
   if(row.to!==row.key){
    keys.append(' → ',E('kbd',unitKeyLabel(row.to)));
    keys.className=row.error?'conflict':row.shared?'shared':'moved';
   }
   line.append(desc,keys);
   if(row.editable&&!unit.reason)line.append(unitDestination(row,unit.title+' · '+label,plan,unit));
   else line.append(E('span','Только просмотр'));
   card.append(line);
   if(row.error){
    const alert=E('p',unitKeyLabel(row.to)+' · '+row.occupied+'. При выборе этого юнита команда может стать недоступна с этой клавиши. Выберите другую клавишу.');
    alert.setAttribute('role','alert');
    alert.className='unitError';
    card.append(alert);
   }else if(row.shared){
    warn(card,row.advice);
   }
  if(row.to===row.key||row.error)remaining++;
  }
  if(rows.some(r=>r.to!==r.key)){
   card.append(button('Пропустить профиль',()=>{
    for(const row of rows)unitChoices.delete(row.path);
    renderExportReview();
   }));
  }
  const compact=!rows.length&&!unit.reason&&!['courier','neutral_default','neutral_centaur_khan'].includes(unit.id);
  (compact?others:host).append(card);
 }
 if(others.childElementCount>1){
  otherTitle.textContent='Другие профили без выбранных совпадений · '+(others.childElementCount-1);
  host.append(others);
 }
 status.textContent=!unitKeys.size?'Выберите клавишу группы для проверки.':
  (incomplete?'Проверка неполная. ':'')+(moves.length?'После замен останется совпадений':'Совпадений в файле')+': '+remaining+' · Выбрано замен: '+moves.length+'.';
 if(remaining)warn(host,'При сохранённом совпадении клавиша может применить способность вместо выбора группы.');
 for(const message of new Set(warnings))if(!moves.some(row=>row.advice===message))warn(host,message);
 host.append(E('p','Проверяются только явные записи файла. Отдельно проверьте назначение группы через Ctrl и переключение с каждого юнита.'));
 if(errors.length)status.textContent+=' Исправьте ошибки перед скачиванием.';
}

function editorTransferPlan(){
 return UnitTransfer.protectShared(data,transferPlan(data,activeSets(),roster,keepShared));
}

function showSharedBindings(plan){
 const host=$('sharedReview');
 host.replaceChildren(E('h3','Какие общие назначения снять?'));
 if(!plan.released.size&&!plan.retained.size){
  host.append(E('p','В общих Cast и Quick Cast нет назначенных клавиш.'));
  return;
 }
 if(plan.unitHolds.size){
  const notice=E('div');
  notice.className='unitProtection';
  notice.append(E('strong','Защита общих клавиш курьера и существ'),
   E('p','После очистки общих назначений курьер или существа могут потерять доступ к способностям. Перенос в личные профили продолжится. Клавиши с пометкой «Защищено» останутся в общих настройках.'),
   E('p','Проверьте указанные слоты в Dota 2. Если способность доступна, задайте ей отдельную клавишу для того же типа каста. После выхода из игры заново откройте файл.'));
  host.append(notice);
 }
 if(plan.released.size||[...plan.retained].some(([name,heroes])=>!heroes.length&&!plan.unitHolds.has(name)))
  host.append(E('p','Снимите отметку, чтобы оставить назначение в общих настройках. Состав групп и их клавиши задаются в Dota 2.'));
 for(const entry of data.abilities){
  if(!plan.released.has(entry.name)&&!plan.retained.has(entry.name))continue;
  const blocked=plan.retained.get(entry.name)??[];
  const label=E('label'),check=E('input');
  check.type='checkbox';
  check.id='release-'+entry.name;
  check.checked=plan.released.has(entry.name);
  const reasons=plan.unitHolds.get(entry.name);
  check.disabled=blocked.length>0||!!reasons;
  check.onchange=()=>{
   if(check.checked)keepShared.delete(entry.name);
   else keepShared.add(entry.name);
   renderExportReview();
   $(check.id).focus({preventScroll:true});
  };
  const [,slot,suffix]=abilityName.exec(entry.name);
  const description='Слот '+(slots.indexOf(slot)+1)+' · '+(suffix?'Quick Cast':'Обычный каст')+' · '+combo(entry);
  label.append(check,E('span',description+(check.checked?' — снять':' — оставить')));
  host.append(label);
  if(reasons){
   label.className='protectedKey';
   const note=E('small','Защищено · '+reasons.join(' / '));
   note.id=check.id+'-reason';
   check.setAttribute('aria-describedby',note.id);
   host.append(note);
  }
  const cleared=plan.cleared.get(entry.name);
  if(cleared){
   host.append(E('p',cleared.map(nameOf).join(', ')+' — обычный каст этого слота останется без клавиши в личном профиле.'));
  }
  if(blocked.length){
   label.className='protectedKey';
   const why=E('details');
   why.append(E('summary','Снятие заблокировано · героев без однозначной клавиши: '+blocked.length),
    E('p','В этих профилях нет однозначного назначения для этого варианта. Они могут зависеть от общей клавиши.'),
    E('p',blocked.map(nameOf).join(', ')));
   host.append(why);
  }
 }
}
// A sparse source can retain a recipient's binding in another slot or cast mode.
// Compare pairs per hero so unchanged overlaps in the input stay untouched.
function checkCastPairs(plan){
 for(const [id,entries] of plan.entries){
  const before=sourceEntries(id);
  const seen=new Map();
  for(const entry of entries){
   if(!transferable(entry))continue;
   const key=UnitTransfer.combination(entry);
   if(!key)continue;
   const first=seen.get(key);
   if(!first){seen.set(key,entry.name);continue}
   if([first,entry.name].every(name=>before.some(old=>old.name===name&&UnitTransfer.combination(old)===key)))continue;
   throw Error(nameOf(id)+'. После переноса совпадает клавиша '+unitKeyLabel(key)+' ('+
    castLabel(first)+' и '+castLabel(entry.name)+'). Задайте разные сочетания или явно очистите один вариант.');
  }
 }
}
// Compare the actual merged result with each selected personal profile.
// Empty source slots and unrelated heroes do not require a decision.
function personalChanges(parsed){
 const changes=[];
 for(const set of activeSets())for(const id of set.targets){
  if(!data.templates.has(id))continue;
  const after=parsed.templates.get(id);
  const rows=changedSlots(data.templates.get(id),after).filter(row=>row.hadBinding);
  if(!rows.length)continue;
  const kept=[];
  for(const entry of set.entries){
   if(!entry.displaced)continue;
   const saved=after.find(n=>n.name===entry.name);
   const key=saved&&UnitTransfer.combination(saved);
   if(key)kept.push(castLabel(entry.name)+' · '+unitKeyLabel(key));
  }
  changes.push({id,rows,kept});
 }
 return changes;
}
function askPersonalApproval(host,changes,onChange){
 host.hidden=false;
 host.append(E('h3','Изменятся личные назначения · '+changes.length),
  E('p','Проверьте замены и удаление клавиш. Чтобы сохранить исходный профиль, вернитесь к раскладкам и снимите выбор с героя.'));
 for(const {id,rows,kept} of changes){
  host.append(E('strong',nameOf(id)),changeList(rows));
  for(const label of kept)host.append(E('p','Сохранено личное назначение · '+label));
 }
 const label=E('label');
 const check=E('input');
 check.type='checkbox';
 check.id='acceptPersonalChanges';
 check.onchange=()=>onChange(check.checked);
 label.append(check,E('span','Применить перечисленные изменения личных назначений'));
 host.append(label);
}
function appendCommandRisks(host,parsed,commands){
 const common=commands.filter(c=>UnitTransfer.gameplay(c.name)&&!abilityName.test(c.name));
 const risks=new Map();
 for(const set of activeSets())for(const id of set.targets){
  for(const entry of parsed.templates.get(id)||[]){
   if(!transferable(entry))continue;
   for(const risk of bindingRisks(entry,common)){
    const text=castLabel(entry.name)+' · '+risk.text;
    if(!risks.has(text))risks.set(text,{level:risk.level,names:[]});
    risks.get(text).names.push(nameOf(id));
   }
  }
 }
 if(!risks.size)return;
 host.append(E('h3','Совпадения с общими командами'));
 for(const [text,{level,names}] of risks){
  const item=E('details');
  item.className='reviewRisk '+level;
  item.append(E('summary',text+' Героев: '+names.length),E('p',names.join(', ')));
  host.append(item);
 }
}
function renderExportReview(){
 const host=$('exportReview');
 const personal=$('personalReview');
 personal.replaceChildren();
 personal.hidden=true;
 const download=$('download');
 host.replaceChildren();
 $('sharedReview').replaceChildren();
 $('sharedReview').hidden=unitsOnly;
 const listOpen=$('unitReview').querySelector('.commandList')?.open;
 $('unitReview').replaceChildren();
 download.disabled=true;
 exportText=undefined;
 try{
  const plan=unitsOnly?unitOnlyPlan(data):editorTransferPlan();
  plan.unitPlan=UnitTransfer.plan(data,unitKeys,unitChoices,plan.released);
  showUnitPlan(plan.unitPlan,listOpen);
  if(unitsOnly){
   $('summary').textContent='Только курьер и существа. Профили героев, общие настройки и группы останутся без изменений.';
   if(!plan.unitPlan.errors.length&&!plan.unitPlan.moves.length){
    $('outcome').dataset.error='false';
    const canMove=plan.unitPlan.units.some(u=>!u.reason&&u.bindings.some(r=>r.selected&&r.editable));
    $('outcome').textContent=canMove?'Для скачивания выберите хотя бы одну замену у юнита.':
     'Для выбранных клавиш нет доступных замен. Скачивать нечего.';
    return;
   }
  }else{
   updateSummary(plan);
   showSharedBindings(plan);
   checkCastPairs(plan);
  }
  const result=buildResult(data,activeSets(),roster,plan);
  const parsed=readBindings(result);
  const heroes=people().filter(id=>!data.excluded.has(id));
  verifyResult(data,activeSets(),roster,parsed,plan);
  if(plan.unitPlan.moves.length){
   host.append(E('h3','Изменения у юнитов'),changeList(plan.unitPlan.moves.map(m=>({
    label:m.path,from:unitKeyLabel(m.key),to:unitKeyLabel(m.to)
   }))));
  }
  host.append(E('p','Bindforge сохраняет существующие записи AutoCast, предметов, групп и команд курьера. После смены клавиши Dota 2 может изменить связанное сочетание с Alt. Проверьте AutoCast и применение на себя в тренировке.'));
  if(!unitsOnly){
   appendCommandRisks(host,parsed,plan.unitPlan.commands);
   appendHeroReview(host,parsed,heroes);
  }
  appendUnitBindingReview(host,parsed);
  function allowDownload(ok){
   exportText=ok?result:undefined;
   download.disabled=!ok;
   $('outcome').dataset.error=String(!ok);
   $('outcome').textContent=!ok?'Подтвердите изменения личных назначений в начале проверки.':
    plan.unitHolds?.size?'Общие назначения сохранены для защиты юнитов: '+plan.unitHolds.size+'. Проверьте список перед скачиванием.':
    'Копия соответствует плану. Действия в игре нужно проверить в тренировке.';
  }
  const changes=unitsOnly?[]:personalChanges(parsed);
  if(changes.length)askPersonalApproval(personal,changes,allowDownload);
  allowDownload(!changes.length);
 }catch(err){
  host.replaceChildren();
  $('outcome').dataset.error='true';
  $('outcome').textContent='Не удалось подготовить файл. '+err.message;
 }
}
function appendHeroReview(host,parsed,heroes){
  if(data.flag?.value!=='1')host.append(E('p','В копии включатся индивидуальные настройки способностей (PerUnitKeybinds = 1).'));
  const created=heroes.filter(id=>!data.heroes.has(id));
  if(created.length){
   const added=E('details');
   added.append(E('summary','Новые личные профили: '+created.length),E('p',created.map(nameOf).join(', ')));
   host.append(added);
  }
  const groups=new Map();
  for(const id of heroes){
   const changes=changedSlots(data.templates.get(id)??data.abilities,parsed.templates.get(id));
   if(!changes.length)continue;
   const signature=JSON.stringify(changes);
   if(!groups.has(signature))groups.set(signature,{changes,names:[]});
   groups.get(signature).names.push(nameOf(id));
  }
  for(const {changes,names} of groups.values()){
   const card=E('article');
   if(names.length===1)card.append(E('h3',names[0]));
   else{
    const heroes=E('details');
    heroes.append(E('summary','Героев с такими изменениями: '+names.length),E('p',names.join(', ')));
    card.append(heroes);
   }
   card.append(changeList(changes));
   host.append(card);
  }
  if(!groups.size)host.append(E('p','В проверенных профилях клавиши и режимы совпадают с исходными назначениями.'));
  const preserved=E('details');
  preserved.append(E('summary','Сохранённые назначения героев'));
  const same=new Map();
  for(const id of heroes){
   const before=data.templates.get(id)??data.abilities;
   const after=parsed.templates.get(id);
   const rows=[];
   for(const [index,slot] of slots.entries())for(const [suffix,cast] of castModes){
    const key=slotBindingLabels(before,slot,suffix)[0];
    if(key&&key===slotBindingLabels(after,slot,suffix)[0])rows.push('Слот '+(index+1)+' · '+cast+' · '+key);
   }
   if(!rows.length)continue;
   const signature=rows.join(' / ');
   if(!same.has(signature))same.set(signature,[]);
   same.get(signature).push(nameOf(id));
  }
  for(const [bindings,names] of same)preserved.append(E('h4',names.join(', ')),E('p',bindings));
  if(same.size)host.append(preserved);
  const globalChanges=changedSlots(data.abilities,parsed.abilities);
  if(globalChanges.length){
   const general=E('details');
   general.append(E('summary','Снятые общие назначения: '+globalChanges.length),changeList(globalChanges));
   host.append(general);
  }
  const recipients=E('details');
  recipients.append(E('summary','Получатели раскладок'));
  activeSets().forEach((set,index)=>{
   if(set.targets.size)recipients.append(E('p',title(index)+' · '+[...set.targets].map(nameOf).sort().join(', ')));
  });
  if(recipients.children.length>1)host.append(recipients);
}
$('back').onclick=()=>goStep(step-1);
$('next').onclick=()=>goStep(step+1);
// Show the workspace immediately, with empty slots until a profile is opened.
data=readBindings('"KeyBindings" { "Keys" { } }');
sets=[make([])];quickSet=make([]);

$('work').hidden=false;$('download').disabled=true;
$('status').textContent='Выберите dotakeys_personal.lst для переноса';
render();
