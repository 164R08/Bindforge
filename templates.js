// Portable snapshots contain only binding fields, never raw .lst records or offsets.
const LayoutTemplates=(()=>{
 const version=1;
 const format='bindforge-layouts';
 const maxBytes=1024*1024;
 const validName=value=>typeof value==='string'&&value.trim().length>0&&value.length<=40&&!/[\x00-\x1f\x7f]/.test(value);
 function name(value,used){
  if(!validName(value))throw Error('Введите название от 1 до 40 символов.');
  const clean=value.trim().normalize('NFC');
  if(used.has(clean.toLowerCase()))throw Error('Шаблон с таким названием уже есть.');
  return clean;
 }
 function object(value,fields){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!fields.includes(k))){
   throw Error('Неверные поля в файле шаблонов.');
  }
 }
 function collision(entries){
  const seen=new Map();
  for(const entry of entries.filter(transferable)){
   const key=UnitTransfer.combination(entry);
   if(!key)continue;
   if(seen.has(key))throw Error(key+' повторяется. '+castLabel(seen.get(key))+' и '+castLabel(entry.name)+'. Устраните совпадение вручную.');
   seen.set(key,entry.name);
  }
 }
 const codes=new Set([...KEY_ROWS.flat().filter(k=>k.id).map(k=>normalizeKeyCode(k.id)),
  ...Object.values(browserKeyCodes),'INSERT','DELETE','END','PAUSE','NUMLOCK','SCROLLLOCK',
  'MWHEELUP','MWHEELDOWN','SEMICOLON','BACKQUOTE','CAPSLOCK']);
 function keyOK(value){
  if(typeof value!=='string')return false;
  const key=normalizeKeyCode(value);
  return codes.has(key)||/^(MOUSE[1-5]|F(1[3-9]|2[0-4])|NUMPAD(\d|ADD|SUBTRACT|DIVIDE|MULTIPLY|DECIMAL|ENTER)|KP_[A-Z0-9_]{1,16})$/.test(key);
 }
 function record(row){
  object(row,['binding','key','modifier','mode','clear','displaced']);
  const {binding,key,modifier,mode,clear,displaced}=row;
  if(typeof binding!=='string'||!abilityName.test(binding)||binding.includes('AutoCast')||
    (key!==undefined&&!keyOK(key))||
    (modifier!==undefined&&(!key||typeof modifier!=='string'||!/^ALT$/i.test(modifier)))||
    (mode!==undefined&&(typeof mode!=='string'||!/^(-1|0|1|2)?$/.test(mode)))||
    (clear!==undefined&&(clear!==true||key!==undefined))||
    (displaced!==undefined&&(!clear||typeof displaced!=='string'||!keyOK(displaced.replace(/^ALT\+/,''))))){
   throw Error('Недопустимая клавиша, модификатор или режим в шаблоне.');
  }
  const children=[];
  for(const [name,value] of [['Key',key],['Modifier',modifier],['Mode',mode]]){
   if(value!==undefined)children.push({name,value});
  }
  const raw='"'+binding+'"\n{\n'+children.map(n=>'"'+n.name+'" "'+n.value+'"').join('\n')+'\n}';
  return {name:binding,children,raw,cleared:clear,displaced};
 }
 function parse(text,available){
  let doc;
  try{doc=JSON.parse(text)}catch{throw Error('Не удалось прочитать JSON шаблонов.')}
  object(doc,['format','version','layouts']);
  if(doc.format!==format||doc.version!==version)throw Error('Неизвестный формат или версия шаблонов Bindforge.');
  if(!Array.isArray(doc.layouts)||!doc.layouts.length)throw Error('В файле нет шаблонов.');
  const result=[],assigned=new Set(),used=new Set();
  for(const layout of doc.layouts){
   object(layout,['name','heroes','bindings']);
   const label=name(layout.name,used);
   used.add(label.toLowerCase());
   if(!Array.isArray(layout.heroes)||!Array.isArray(layout.bindings)||layout.bindings.length>12){
    throw Error('Проверьте список героев и клавиш шаблона «'+label+'».');
   }
   const targets=new Set();
   for(const id of layout.heroes){
    if(typeof id!=='string'||!available.has(id))throw Error('В шаблоне «'+label+'» недоступен герой '+(typeof id==='string'?id.slice(0,64):'с неверным ID')+'. Проверьте текущий .lst.');
    if(assigned.has(id))throw Error('Повторное назначение героя '+nameOf(id)+'.');
    targets.add(id);
    assigned.add(id);
   }
   let entries;
   try{entries=layout.bindings.map(record)}
   catch(error){throw Error('«'+label+'». '+error.message)}
   if(new Set(entries.map(n=>n.name)).size!==entries.length)throw Error('Повтор строки назначения в шаблоне «'+label+'».');
   collision(entries);
   result.push({name:label,entries,targets,source:null,sourceOpen:false,baseline:[...entries]});
  }
  return result;
 }
 function stringify(sets,available){
  const layouts=sets.map(s=>({
   name:s.name,heroes:[...s.targets],
   bindings:s.entries.filter(transferable).map(n=>({
    binding:n.name,key:field(n,'Key')||undefined,modifier:field(n,'Modifier')||undefined,
    mode:field(n,'Mode'),clear:n.cleared||undefined,displaced:n.displaced
   }))
  }));
  const text=JSON.stringify({format,version,layouts},null,2);
  if(new Blob([text]).size>maxBytes)throw Error('Шаблоны занимают больше 1 МБ.');
  parse(text,available);
  return text;
 }

 // Work on a copy. Either every filled slot can change safely or none change.
 function bulk(entries,action){
  const draft={entries:[...entries]};
  const filled=entries.filter(n=>transferable(n)&&hasKey(n));
  if(!filled.length)throw Error('Сначала назначьте хотя бы одну клавишу.');
  const changed=new Set();
  function write(binding,fields,displaced){
   updateEntry(draft,binding,fields,displaced);
   changed.add(binding);
  }
  for(const entry of filled){
   const {name}=entry;
   const mod=(field(entry,'Modifier')||'').toUpperCase();
   if(mod&&mod!=='ALT')throw Error(castLabel(name)+'. Сначала проверьте модификатор '+mod+'.');
   if(action==='alt'||action==='plain'){
    const next=action==='alt'?'ALT':'';
    if(mod!==next)write(name,{Modifier:next});
    continue;
   }
   const base=name.replace(/QuickCast$/,'');
   const target=base+(action==='cast'?'':'QuickCast');
   const mode=action==='press'?'1':'2';
   if(name===target){
    if(action!=='cast'&&field(entry,'Mode')!==mode)write(name,{Mode:mode});
    continue;
   }
   if(filled.some(other=>other.name===target)){
    throw Error(castLabel(base)+ ' и Quick Cast уже назначены. Выберите одну клавишу для этого слота вручную.');
   }
   const fields={Key:field(entry,'Key'),Modifier:field(entry,'Modifier')};
   if(action!=='cast')fields.Mode=mode;
   write(name,{Key:'',Modifier:''},UnitTransfer.combination(entry));
   write(target,fields);
  }
  collision(draft.entries);
  if(!changed.size)throw Error('Все заполненные слоты уже настроены так.');
  return {entries:draft.entries,changed};
 }
 return {name,parse,stringify,bulk,maxBytes};
})();

// Manual editor only. Quick installation and unit choices have independent state.
function assignHeroes(group,ids){
 for(const id of ids){
  for(const other of sets)other.targets.delete(id);
  group.targets.add(id);
 }
}
function confirmHeroes(group,ids){
 templateDialog({
  title:'Добавить героев в «'+group.name+'»?',action:'Добавить ('+ids.length+')',
  hint:'Каждый герой получит один шаблон. Личные замены потребуют подтверждения перед скачиванием.',
  details:ids.map(id=>{
   const owner=sets.find(s=>s.targets.has(id));
   return nameOf(id)+(data.heroes.has(id)?' ◆':'')+(owner?' · '+owner.name+' → '+group.name:'');
  })
 },()=>{assignHeroes(group,ids);hero=ids[0]});
}
function templateDialog({title,hint,action,initial,source=false,details=[]},apply){
 const dialog=$('templateDialog'),input=$('templateName'),select=$('templateSource');
 $('templateTitle').textContent=title;
 $('templateHint').textContent=hint;
 $('templateNameRow').hidden=initial===undefined;
 input.value=initial??'';
 $('templateSourceRow').hidden=!source;
 if(source){
  const option=(value,label)=>Object.assign(E('option',label),{value});
  select.replaceChildren(option('','Общие способности'),...people().filter(id=>data.templates.has(id)).map(id=>option(id,nameOf(id))));
 }
 $('templateDetails').replaceChildren(...details.map(line=>E('p',line)));
 $('templateError').textContent='';
 $('templateApply').textContent=action;
 $('templateCancel').onclick=()=>dialog.close();
 $('templateForm').onsubmit=e=>{
  e.preventDefault();
  try{apply(input.value,select.value)}
  catch(error){$('templateError').textContent=error.message;return}
  dialog.close();
  $('templateStatus').textContent='';
  render();
  $('setTabs').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
 };
 dialog.showModal();
 if(initial!==undefined){input.focus();input.select()}
 else $('templateCancel').focus();
}
function templateNameDialog(kind){
 const group=recipientSet;
 const rename=kind==='rename',copy=kind==='copy';
 let initial=rename?group.name:copy?group.name.slice(0,30)+' · копия':'Шаблон '+(sets.length+1);
 if(!rename){
  const base=initial;
  for(let n=2;sets.some(s=>s.name.toLowerCase()===initial.toLowerCase());n++)initial=base+' '+n;
 }
 templateDialog({
  title:rename?'Переименовать шаблон':copy?'Копия шаблона «'+group.name+'»':'Новый шаблон',
  hint:rename?'Название видно в редакторе и проверке.':copy?'Клавиши и режимы скопируются. Героев выберите отдельно.':'Выберите исходные назначения. Новый шаблон появится без героев.',
  initial,source:kind==='new',action:rename?'Сохранить':copy?'Создать копию':'Создать'
 },(value,source)=>{
  const used=new Set(sets.filter(s=>!rename||s!==group).map(s=>s.name.toLowerCase()));
  const name=LayoutTemplates.name(value,used);
  if(rename){group.name=name;return}
  const next=make(copy?group.entries:sourceEntries(source));
  next.name=name;
  next.source=copy?group.source:source;
  if(copy)next.baseline=group.baseline;
  sets.push(next);
  recipientSet=next;
  setPane('keys');
 });
}
function deleteTemplate(group){
 templateDialog({
  title:'Удалить шаблон «'+group.name+'»?',action:'Удалить',
  hint:'Герои с личным профилем сохранят его. Остальные получат исходные общие назначения. Отменить удаление нельзя.',
  details:[...group.targets].map(nameOf)
 },()=>{
  const index=sets.indexOf(group);
  sets.splice(index,1);
  recipientSet=sets[Math.max(0,index-1)];
 });
}
function appendTemplateControls(box,head,group){
 const actions=E('div');
 actions.className='templateActions';
 for(const [id,label,click] of [
  ['renameTemplate','Переименовать',()=>templateNameDialog('rename')],
  ['copyTemplate','Дублировать',()=>templateNameDialog('copy')],
  ['deleteTemplate','Удалить',()=>deleteTemplate(group)]
 ]){
  const b=button(label,click);
  b.id=id;
  if(id==='deleteTemplate'&&sets.length===1){b.disabled=true;b.title='Нужен хотя бы один шаблон'}
  actions.append(b);
 }
 head.append(actions);
 const bulk=E('div'),error=E('div');
 bulk.className='bulkActions';
 error.className='bulkError';
 error.setAttribute('role','alert');
 bulk.append(E('small','Заполненные слоты'));
 for(const [action,label] of [['alt','Добавить Alt'],['plain','Снять Alt'],['cast','Обычный каст'],['press','↓ Quick Cast · нажатие'],['release','↑ Quick Cast · отпускание']]){
  const b=button(label,()=>{
   let result;
   try{result=LayoutTemplates.bulk(group.entries,action)}
   catch(err){error.textContent=err.message;return}
   group.lastEdit={entries:group.entries,batch:'Все заполненные слоты · '+label,changed:result.changed};
   group.entries=result.entries;
   render();
   $('sets').querySelector('[data-bulk="'+action+'"]')?.focus({preventScroll:true});
  });
  b.dataset.bulk=action;
  bulk.append(b);
 }
 box.append(bulk,error);
}
let templateRead=0;
function resetTemplateImport(){
 templateRead++;
 if($('templateDialog').open)$('templateDialog').close();
 $('templateStatus').textContent='';
}
function availableHeroes(){
 return new Set(people().filter(id=>!data.excluded.has(id)));
}
function saveTemplates(){
 const status=$('templateStatus');
 try{
  saveCopy(LayoutTemplates.stringify(sets,availableHeroes()),'bindforge-layouts.json');
  status.textContent='Шаблоны и списки героев переданы браузеру. Для игры скачайте .lst на шаге проверки.';
 }catch(error){status.textContent=error.message}
}
async function loadTemplates(e){
 const file=e.target.files[0];
 if(!file)return;
 e.target.value='';
 const read=++templateRead;
 const status=$('templateStatus');
 status.textContent='';
 try{
  if(file.size>LayoutTemplates.maxBytes)throw Error('Файл шаблонов больше 1 МБ.');
  const bytes=await file.arrayBuffer();
  if(read!==templateRead||quickMode||step!==1||!loaded)return;
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  const incoming=LayoutTemplates.parse(text,availableHeroes());
  templateDialog({
   title:'Заменить текущие шаблоны?',action:'Загрузить шаблоны',
   hint:'Текущие шаблоны и выбор героев заменятся. Несохранённые правки будут потеряны. Исходный .lst останется прежним.',
   details:incoming.map(s=>{
    const cleared=s.entries.filter(n=>n.cleared&&!n.displaced).map(n=>castLabel(n.name));
    return s.name+' · героев: '+s.targets.size+' · клавиш: '+s.entries.filter(hasKey).length+
      (cleared.length?' · Явная очистка: '+cleared.join(', '):'');
   })
  },()=>{
   sets=incoming;
   recipientSet=sets[0];
   hero=[...recipientSet.targets][0]??hero;
   pickerData=undefined;
   setPane('keys');
  });
 }catch(error){
  if(read===templateRead)status.textContent='Шаблоны не изменены. '+(error instanceof TypeError?'Проверьте кодировку UTF-8.':error.message);
 }
}
