'use strict';

// The lesson starts in Dota. After assigning Q to the group, the source
// imported by Bindforge no longer contains a shared key in the first slot.
function guideExample(engine, units, catalog, preset='press') {
  const slots = ['Primary1','Primary2','Primary3','Secondary1','Secondary2','Ultimate'];
  const modes=(Array.isArray(preset)?preset:slots.map(()=>preset))
    .map(type=>({press:'1',release:'2',cast:'0'})[type]);
  if(modes.length!==slots.length||modes.includes(undefined))throw Error('Выберите режим для каждого слота.');
  const names = slots.map((slot,i)=>'Ability'+slot+(modes[i]==='0'?'':'QuickCast'));
  const records = first=>names.map((name,i)=>{
    const binding=i?'"Key" "'+'QWEDFR'[i]+'"':first;
    return '"'+name+'" { '+binding+' "Mode" "'+modes[i]+'" }';
  }).join('\n');
  const file = (assigned,personal=false)=>engine.readBindings(
    '"KeyBindings" { "PerUnitKeybinds" "1" "Keys" { '+records(assigned?'':'"Key" "Q"')+
    (assigned?' "ControlGroup1" { "Key" "Q" }':'')+
    ' "HeroStop" { "Key" "S" } "HeroAttack" { "Key" "A" } "HeroHold" { "Key" "H" } "HeroMove" { "Key" "M" }'+
    ' "HeroSelect" { "Key" "F1" } "ControlGroupCycle" { "Key" "TAB" }'+
    ' "CourierSelect" { "Key" "F2" } "CourierDeliver" { "Key" "F3" } "Item1" { "Key" "X" } }'+
    ' "Units" { "npc_dota_hero_chen" { '+records('"Key" "Q" "Modifier" "ALT"')+' }'+
    (personal?' "npc_dota_hero_dragon_knight" { '+records('"Key" "Q"')+' }':'')+
    ' "npc_dota_courier" { "AbilityPrimary1" { "Key" "Q" "Mode" "0" } }'+
    ' "npc_dota_neutral_centaur_khan" { "AbilityPrimary1QuickCast" { "Key" "Q" "Mode" "2" "ChannelCancel" "ALT" } } } }'
  );
  // Only after the player gives Dragon Knight his own Q do we have
  // the source file for the manual and bulk comparison.
  const before=file(false), grouped=file(true), original=file(true,true);
  const recipients = catalog.filter(id=>!original.heroes.has(id));
  // The player explicitly supplies Q in the recipients' layout. Never infer
  // a missing binding from the previous scene.
  const firstSlot={name:names[0],raw:'"'+names[0]+'" { "Key" "Q" "Mode" "'+modes[0]+'" }'};
  const sets=[{targets:new Set(recipients),entries:[firstSlot,...original.abilities.slice(1)]}];
  const unitRows = [
    {label:'Кентавр',icon:'centaurMark',example:'C',cast:'Quick Cast · при отпускании',path:'npc_dota_neutral_centaur_khan/AbilityPrimary1QuickCast'},
    {label:'Курьер',icon:'courierMark',example:'Z',cast:'Обычный каст',path:'npc_dota_courier/AbilityPrimary1'}
  ];
  function prepare(choices=new Map()) {
    const plan = engine.transferPlan(original,sets,catalog);
    plan.unitPlan = units.plan(original,new Set(['Q']),choices,plan.released);
    if(plan.unitPlan.errors.length) return {plan,errors:plan.unitPlan.errors};
    const output = engine.buildResult(original,sets,catalog,plan);
    const parsed = engine.readBindings(output);
    engine.verifyResult(original,sets,catalog,parsed,plan);
    return {parsed, plan, errors:[]};
  }
  function keys(data,id) {
    const entries = data.templates.get(id) ?? data.abilities;
    return names.map(name=>units.combination(entries.find(n=>n.name===name)) || '—');
  }
  function casts(data,id){
    const entries=data.templates.get(id)??data.abilities;
    return names.map(name=>{
      const entry=entries.find(n=>n.name===name);
      if(!units.combination(entry))return '—';
      if(!name.endsWith('QuickCast'))return 'Обычный каст';
      return entry.children.find(n=>n.name==='Mode').value==='2'?'При отпускании':'При нажатии';
    });
  }
  function unitKey(data,path) {
    const [unit,record] = path.split('/');
    const block = data.units.children.find(n=>n.name===unit);
    return units.combination(block.children.find(n=>n.name===record));
  }
  function groupKey(data){
    return units.scan(data).commands.find(c=>c.name==='ControlGroup1')?.key || '—';
  }
  return {before,grouped,original,recipients,unitRows,prepare,keys,casts,unitKey,groupKey};
}

if (typeof module!=='undefined') module.exports=guideExample;
else startGuide();

function startGuide() {
  const example=preset=>guideExample({readBindings,transferPlan,buildResult,verifyResult},UnitTransfer,roster,preset);
  let sample=example();
  const {before,grouped,original,recipients,unitRows,keys,unitKey,groupKey}=sample;
  const $ = id=>document.getElementById(id);
  const element = (tag,text='',cls='')=>Object.assign(document.createElement(tag),{textContent:text,className:cls});
  const label = value=>value.replace('ALT+','Alt+');
  const names = ['Результат','Приоритет','Вручную','Bindforge','Существа','Файл'];
  const manual = new Set(), choices = new Map();
  let step=1, lesson=before, transferred=false, checked;
  const replay = setupReplay($);
  const chapters = names.map((name,i)=>{
    const button = element('button');
    button.append(element('span'),element('b',name));
    button.onclick=()=>go(i+1);
    $('chapters').append(button);
    return button;
  });
  const merged=()=>!$('separate').checked;
  const nextStep=()=>merged()&&step===2?4:step+1;
  let gridInView=false;
  new IntersectionObserver(([entry])=>{
    gridInView=entry.isIntersecting;
    navigation();
  },{rootMargin:'0px 0px -90px 0px'}).observe($('configure'));
  function navigation() {
    const combined=merged();
    const available = lesson!==original ? 2 : !manual.size ? 3 : !transferred ? 4 : !checked?.parsed || choices.size!==unitRows.length ? 5 : 6;
    const number=id=>combined&&id>2?id-1:id;
    const showGrid=combined&&step===2&&lesson===original;
    $('step3').hidden=step!==3&&!showGrid;
    $('step3').classList.toggle('inlineGrid',showGrid);
    $('chapters').classList.toggle('combined',combined);
    chapters.forEach((button,i)=>{
      button.hidden=combined&&i===2;
      button.disabled=button.hidden||i+1>available;
      button.firstChild.textContent=String(number(i+1)).padStart(2,'0');
      button.setAttribute('aria-label',number(i+1)+' · '+names[i]);
      if(step===i+1) button.setAttribute('aria-current','step');
      else button.removeAttribute('aria-current');
    });
    const jump=showGrid&&!manual.size&&!gridInView;
    $('layoutOption').hidden=step!==1;
    $('nextHint').hidden=step===1;
    $('toManual').hidden=!jump;
    $('toManual').classList.toggle('actionCue',jump);
    $('configure').classList.toggle('actionCue',!jump&&!manual.size&&!$('configure').disabled);
    $('next').disabled=nextStep()>available;
    $('next').hidden=step===6||jump;
    $('next').textContent=step===6?'':'Дальше · '+names[nextStep()-1]+' →';
    $('open').hidden=step!==6;
    $('nextHint').textContent=step===2&&lesson===before?'Назначьте Q группе':
      step===2&&lesson===grouped?'Q для Dragon Knight':
      (showGrid||step===3)&&!manual.size?'Назначьте Q ещё одному герою':
      step===4&&!transferred?'Сначала перенесите раскладку':
      step===5&&available===5?(checked.errors.length?'Исправьте конфликт':'Освободите Q у обоих'):'Шаг '+number(step)+' из '+number(names.length);
  }
  function go(number) {
    if(number<1||number>names.length||chapters[number-1].disabled)return;
    if(step===4)finishMotion();
    if(step===1 && number!==1) replay.stop();
    step=number;
    chapters.forEach((_,i)=>$('step'+(i+1)).hidden=i+1!==step);
    if(step===1) replay.paint();
    navigation();
    $('title'+step).focus({preventScroll:true});
    window.scrollTo(0,0);
  }
  $('separate').onchange=navigation;
  $('next').onclick=()=>go(nextStep());
  $('back').onclick=()=>go(merged()&&step===4?2:step-1);
  $('toManual').onclick=()=>{
    $('title3').scrollIntoView({block:'start'});
    $('title3').focus({preventScroll:true});
  };

  function strip(values,personal=false) {
    const box=element('div','','strip');
    values.forEach((value,i)=>{
      const key=element('kbd',label(value),value==='—'?'empty':i===0&&personal?'personal':'');
      key.title='Слот '+(i+1);
      box.append(key);
    });
    return box;
  }
  const aliases={antimage:'Anti-Mage',rattletrap:'Clockwerk',shredder:'Timbersaw',necrolyte:'Necrophos',skeleton_king:'Wraith King',furion:"Nature’s Prophet",zuus:'Zeus',wisp:'Io',nevermore:'Shadow Fiend',abyssal_underlord:'Underlord',obsidian_destroyer:'Outworld Destroyer',magnataur:'Magnus',windrunner:'Windranger',doom_bringer:'Doom',centaur:'Centaur Warrunner',queenofpain:'Queen of Pain',life_stealer:'Lifestealer',vengefulspirit:'Vengeful Spirit'};
  const nameOf=id=>aliases[id]||id.split('_').map(word=>word.charAt(0).toUpperCase()+word.slice(1)).join(' ');
  function renderPriority(highlight) {
    const assigned=lesson!==before;
    $('defaultKeys').replaceChildren(strip(keys(lesson)));
    $('groupKey').textContent=groupKey(lesson);
    $('groupKey').className=assigned?'gold':'empty';
    $('assign').textContent=assigned?'Начать пример заново':'Назначить Q группе';
    $('assign').classList.toggle('brass',!assigned);
    $('assign').classList.toggle('actionCue',!assigned);
    $('affected').replaceChildren(...['chen','dragon_knight','lina'].map(id=>{
      const row=element('div','','duel');
      row.dataset.hero=id;
      const personal=lesson.heroes.has(id)||manual.has(id);
      const values=keys(lesson,id);
      if(manual.has(id))values[0]='Q';
      const info=element('div');
      info.append(element('strong',nameOf(id)),element('small',personal?'Личный профиль':'Общие настройки'));
      const ability=id==='dragon_knight'?'Breathe Fire':'Первая способность';
      const action=values[0]==='Q'?' → '+ability:assigned?' → Выбор группы 1':' не используется';
      const outcomes=element('div','','outcomes');
      const result=element('p');
      result.append(element('kbd','Q',values[0]==='Q'?(personal?'personal':''):assigned?'gold':''),action);
      outcomes.append(result);
      if(assigned&&values[0]==='Q'){
        result.className='winner';
        const blocked=element('p','','blocked');
        blocked.append(element('kbd','Q'),element('span','→ Выбор группы 1'),element('small','не сработает'));
        if(id===highlight)outcomes.classList.add('showPriority');
        outcomes.append(blocked);
      }
      const bar=strip(values,personal);
      if(personal&&id!=='chen'){
        for(const key of [...bar.children].slice(1)){
          key.classList.add('copied');
          key.title+=' · Скопировано из общих настроек';
        }
      }
      if(lesson===grouped&&id==='dragon_knight'){
        row.classList.add('teachQ');
        const target=element('button','—','slotTarget');
        target.tabIndex=-1;
        target.setAttribute('aria-label','Первый слот пуст. Назначить Q для Breathe Fire');
        const bind=element('button','','brass bindKey actionCue');
        bind.id='personalQ';
        bind.setAttribute('aria-keyshortcuts','Q');
        bind.append(element('kbd','Q'),'→ Breathe Fire');
        bind.setAttribute('aria-label','Назначить Q для Breathe Fire');
        target.onclick=bind.onclick=assignPersonal;
        bar.firstChild.replaceWith(target);
        outcomes.append(bind);
      }
      row.append(portrait(id),info,bar,outcomes);
      if(id==='lina'){
        const rest=recipients.filter(hero=>hero!==id&&!manual.has(hero));
        if(rest.length){
          const crowd=element('div','','crowd');
          const faces=element('div');
          faces.append(...rest.slice(0,7).map(portrait));
          crowd.append(faces,element('small','Ещё без профиля · '+rest.length));
          row.append(crowd);
        }
      }
      return row;
    }));
    const sharedCount=roster.length-lesson.heroes.size-manual.size;
    $('commonEffect').textContent=lesson===before
      ? 'Общие настройки служат шаблоном для героев без личного профиля. Сейчас таких героев — '+sharedCount+'.'
      : lesson===grouped
        ? 'Один общий слот опустел сразу у всех героев без профиля. Alt+Q в профиле Chen сохранилась.'
        : 'Зелёную Q вы назначили сами. Голубые W, E, D, F и R игра скопировала из общих настроек.';
    $('priorityLead').textContent=lesson===before
      ? 'Вы назначаете клавиши один раз. Dragon Knight и Lina получают одну и ту же раскладку. У Chen свой профиль, поэтому вместо Q у него Alt+Q.'
      : lesson===grouped
        ? 'Q теперь выбирает группу. Верните её первой способности только у Dragon Knight.'
        : 'Вы изменили только первую клавишу Dragon Knight. При создании личного профиля Dota 2 скопировала остальные пять из общих настроек.';
    $('lostStatus').textContent=lesson===before
      ? 'Назначьте Q группе и посмотрите, у кого изменится первая способность.'
      : lesson===grouped
        ? 'Нажмите Q на экране или клавиатуре, чтобы создать личный профиль.'
        : manual.has('lina')
          ? 'У Dragon Knight и Lina способности имеют приоритет. За Chen клавиша Q по-прежнему выбирает группу.'
          : 'У Dragon Knight Breathe Fire имеет приоритет над выбором группы. За Chen и Lina Q выбирает группу.';
    navigation();
  }
  $('assign').onclick=()=>{
    lesson=lesson===before?grouped:before;
    if(lesson===before)resetWork();
    renderPriority();
    if(lesson===grouped){
      $('personalQ').focus({preventScroll:true});
      const row=$('personalQ').closest('.duel');
      const rect=row.getBoundingClientRect();
      if(rect.top<0||rect.bottom>document.querySelector('footer').getBoundingClientRect().top)
        row.scrollIntoView({block:'center'});
    }
  };
  function assignPersonal(){
    if(lesson!==grouped)return;
    lesson=original;
    renderPriority('dragon_knight');
    $(merged()?'toManual':'next').focus({preventScroll:true});
  }

  function portrait(id){
    return Object.assign(element('img'),{src:'portraits/'+id+'.png',alt:'',decoding:'async',draggable:false});
  }
  const sorted=[...roster].sort((a,b)=>nameOf(a).localeCompare(nameOf(b),'en'));
  const initial='lina';
  function gallery(id,preview,selectHero){
    const grid=$(id);
    grid.previousElementSibling.querySelector('.total').textContent=sorted.length;
    const buttons=new Map();
    const columns=()=>getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    for(const hero of sorted){
      const button=element('button');
      button.dataset.hero=hero;
      button.append(portrait(hero),element('span'));
      button.onclick=()=>{
        selectHero(hero);
        if($(preview).getBoundingClientRect().top<0)$(preview).scrollIntoView({block:'start'});
      };
      button.onkeydown=e=>{
        const offset={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns(),ArrowDown:columns()}[e.key];
        if(!offset)return;
        e.preventDefault();
        const next=sorted[sorted.indexOf(hero)+offset];
        if(next) {
          selectHero(next);
          buttons.get(next).focus();
        }
      };
      grid.append(button);
      buttons.set(hero,button);
    }
    return (current,read,pending)=>{
      sorted.forEach(hero=>{
        const btn=buttons.get(hero);
        const first=read(hero)[0];
        const state=first==='—'?'missing':first==='Q'?'bound':'alt';
        btn.tabIndex=hero===current?0:-1;
        btn.setAttribute('aria-pressed',String(hero===current));
        const title=nameOf(hero)+' · '+(state==='missing'?'Без личного профиля':'Личная '+label(first));
        const apply=()=>{
          btn.title=title;
          btn.setAttribute('aria-label',title);
          btn.dataset.state=state;
          btn.lastChild.textContent=label(first);
        };
        if(pending&&state==='bound'&&btn.dataset.state==='missing')pending.push({btn,apply});
        else apply();
      });
      const values=read(current);
      const info=element('div');
      const head=element('div','','previewHead');
      info.append(element('strong',nameOf(current)),element('small',values[0]==='—'?'Общие способности':'Личный профиль'));
      head.append(portrait(current),info);
      $(preview).replaceChildren(head,strip(values,values[0]!=='—'));
    };
  }
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let manualHero=initial, transferHero=initial, transferFile=original;
  const showManual=gallery('manual','manualPreview',id=>{manualHero=id;manualRows()});
  const showTransfer=gallery('profiles','transferPreview',id=>{finishMotion();transferHero=id;renderProfiles()});
  function renderQueue(assigned){
    const pending=recipients.filter(id=>!manual.has(id));
    const index=pending.indexOf(manualHero);
    if(index>0)pending.unshift(...pending.splice(index,1));
    $('queueCount').textContent=pending.length;
    const faces=$('queueFaces');
    const first=faces.firstElementChild;
    const pictures=pending.slice(0,7).map(id=>{
      const img=portrait(id);
      img.dataset.hero=id;
      return img;
    });
    faces.replaceChildren(...pictures);
    if(!assigned||reduced.matches||!first)return;
    const width=faces.clientWidth/6;
    first.removeAttribute('data-hero');
    first.className='leaving';
    faces.append(first);
    const fade=first.animate([{opacity:1},{opacity:0,transform:'translateY(-8px)'}],
      {duration:360,fill:'forwards'});
    fade.onfinish=()=>first.remove();
    for(const img of pictures)img.animate([{transform:'translateX('+width+'px)'},{transform:'none'}],
      {delay:160,duration:350,easing:'ease-out',fill:'backwards'});
  }
  function manualRows(assigned=false){
    const fixed=original.heroes.has(manualHero);
    const done=manual.has(manualHero);
    const remaining=recipients.length-manual.size;
    $('manualCount').textContent='Без профиля · '+remaining;
    $('manualLead').textContent=manual.size
      ? 'Вручную вы создаёте по одному профилю. Попробуйте ещё одного героя или перейдите к массовому переносу в Bindforge.'
      : 'У героев без личного профиля остались пять клавиш из общих настроек. Верните Q для Lina или выберите другого героя с пустым слотом.';
    renderQueue(assigned);
    showManual(manualHero,id=>{
      const values=keys(original,id);
      if(manual.has(id))values[0]='Q';
      return values;
    });
    $('configure').textContent=fixed?'Профиль уже был':done?'Отменить настройку':'';
    if(!fixed&&!done)$('configure').append(element('kbd','Q'),'Назначить герою');
    $('undoManual').disabled=!manual.size;
    $('configure').classList.toggle('brass',!done&&!fixed);
    $('configure').disabled=fixed;
    $('manualStatus').textContent=fixed?'Этот профиль сохранён. Выберите героя с пустым слотом.':
      done?'У '+nameOf(manualHero)+' появилась личная Q. '+(remaining?'Осталось без профиля — '+remaining+'.':'Теперь у всех есть профили.'):
      'Нажмите Q на клавиатуре или на экране, чтобы назначить её в первый слот.';
    navigation();
  }
  $('configure').onclick=()=>{
    if(manual.has(manualHero))manual.delete(manualHero);else manual.add(manualHero);
    renderPriority(manualHero);
    manualRows(manual.has(manualHero));
  };
  $('undoManual').onclick=()=>{manual.clear();manualHero=initial;renderPriority();manualRows()};

  function renderProfiles(pending){
    showTransfer(transferHero,id=>sample.keys(transferFile,id),pending);
    const modes=sample.casts(transferFile,transferHero);
    const marks={'Обычный каст':'К','При нажатии':'↓','При отпускании':'↑','—':'·'};
    $('transferPreview').querySelectorAll('kbd').forEach((key,i)=>{
      key.dataset.mode=marks[modes[i]];
      key.title+=' · '+modes[i];
      key.classList.toggle('personal',transferFile.heroes.has(transferHero));
    });
  }
  // Only the presentation is staged. The whole export has already been verified.
  let motion=null;
  function paintTransfer(){
    $('transferLead').textContent=transferred
      ? 'Общие слоты пусты, а способности остались на своих клавишах. У каждого героя теперь есть личный профиль. Освободившимся клавишам можно назначить другие команды в Dota 2.'
      : 'Общие настройки — это шаблон для героев без личного профиля. Вместо того чтобы настраивать каждого вручную, перенесите раскладку сразу всем оставшимся героям.';
    $('sharedLabel').textContent=transferred?'Общие способности · все слоты свободны':'Общие способности · шаблон';
    $('sharedLabel').classList.toggle('released',transferred);
    $('sharedKeys').replaceChildren(strip(sample.keys(transferFile)));
    renderProfiles();
    const added=transferFile.heroes.size-sample.original.heroes.size;
    $('transferCount').textContent=transferred?'Новых профилей · '+added:'Без профиля · '+recipients.length;
    $('transferStatus').textContent=transferred
      ? 'Новых профилей — '+added+'. Нажмите на портрет, чтобы увидеть сохранённые клавиши и тип каста.'
      : 'Начнём с тех же двух профилей. К пяти общим назначениям добавим личную Q. Группа останется на Q.';
  }
  function stopMotion(){
    cancelAnimationFrame(motion.frame);
    for(const animation of motion.animations)animation.cancel();
    motion=null;
    delete $('step4').dataset.phase;
    $('profiles').removeAttribute('aria-busy');
  }
  function finishMotion(){
    if(!motion)return;
    stopMotion();
    paintTransfer();
  }
  reduced.addEventListener('change',finishMotion);
  window.addEventListener('resize',finishMotion);

  function animateTransfer(){
    const cells=[];
    renderProfiles(cells);
    $('step4').dataset.phase='copy';
    $('profiles').setAttribute('aria-busy','true');
    $('transferLead').textContent='Bindforge копирует пять общих назначений и добавляет Q в новые профили. У Chen остаётся Alt+Q, у Dragon Knight — Q.';
    $('transferStatus').textContent='Создаём личные профили. Общие назначения пока на месте.';
    const source=[...$('sharedKeys').querySelectorAll('kbd')];
    const target=[...$('transferPreview').querySelectorAll('kbd')];
    const run={animations:[]};
    motion=run;
    function animate(node,frames,options){
      run.animations.push(node.animate(frames,options));
    }
    // Q already belongs to the group. Only the five populated slots travel.
    const recipient=!sample.original.heroes.has(transferHero);
    source.forEach((key,i)=>{
      if(key.classList.contains('empty'))return;
      animate(key,[{background:'#42695b',borderColor:'#b9f4d0'},{}],{delay:i*55,duration:670});
      if(!recipient)return;
      const a=key.getBoundingClientRect(),b=target[i].getBoundingClientRect();
      animate(target[i],[
        {transform:'translate('+(a.left-b.left)+'px,'+(a.top-b.top)+'px)',opacity:0},
        {opacity:1,offset:.24,boxShadow:'0 0 14px #90efbd99'},
        {transform:'none',opacity:1,boxShadow:'none'}
      ],{delay:i*55,duration:550,easing:'ease-in-out',fill:'backwards'});
    });
    if(recipient)animate(target[0],[{opacity:0,transform:'scale(.6)'},{opacity:1,transform:'scale(1.13)'},{transform:'none'}],
      {delay:500,duration:380,fill:'backwards'});

    const grid=$('profiles').getBoundingClientRect();
    const stacked=grid.top>=$('sharedKeys').getBoundingClientRect().bottom;
    for(const cell of cells){
      const rect=cell.btn.getBoundingClientRect();
      const x=(rect.left-grid.left)/grid.width,y=(rect.top-grid.top)/grid.height;
      cell.time=800+810*(stacked?y+.18*x:x+.18*y);
    }
    cells.sort((a,b)=>a.time-b.time);
    let completed=0,clearAt=Infinity;
    const start=performance.now();
    function tick(now){
      const elapsed=now-start;
      const previous=completed;
      while(completed<cells.length&&elapsed>=cells[completed].time){
        const {btn,apply}=cells[completed++];
        apply();
        animate(btn,[{transform:'scale(.94)'},{transform:'scale(1.05)',boxShadow:'0 0 9px #96ffc7'}, {transform:'none',boxShadow:'none'}],260);
      }
      if(completed!==previous){
        $('step4').dataset.phase='profiles';
        $('transferCount').textContent='Создано · '+completed+' из '+cells.length;
      }
      if(completed===cells.length&&clearAt===Infinity){
        clearAt=elapsed+800;
        $('step4').dataset.phase='clear';
        $('transferStatus').textContent='У каждого героя есть профиль. Освобождаем общие слоты.';
        const empty=strip(sample.keys(transferFile));
        source.forEach((key,i)=>{
          if(key.classList.contains('empty'))return;
          const slot=empty.children[i];
          key.setAttribute('aria-hidden','true');
          slot.append(key);
          animate(key,[{opacity:1},{opacity:0,transform:'translateY(-5px)'}],
            {duration:320,delay:155+i*65,fill:'forwards'});
        });
        $('sharedKeys').replaceChildren(empty);
      }
      if(elapsed>=clearAt)finishMotion();
      else run.frame=requestAnimationFrame(tick);
    }
    run.frame=requestAnimationFrame(tick);
  }
  function renderTransfer(play=false){
    if(motion)stopMotion();
    renderUnits();
    transferFile=transferred?checked.parsed:sample.original;
    $('transfer').textContent=transferred?'Отменить перенос':'Перенести раскладку';
    $('transfer').classList.toggle('brass',!transferred);
    $('transfer').classList.toggle('actionCue',!transferred);
    if(play&&!reduced.matches)animateTransfer();
    else paintTransfer();
  }
  const customModes=Array(6).fill('press');
  const grid=$('castGrid');
  grid.append(element('span'),...[...'QWEDFR'].map(key=>element('b',key)));
  for(const [type,name] of [['cast','Обычный'],['press','Нажатие'],['release','Отпускание']]){
    grid.append(element('span',name));
    customModes.forEach((mode,i)=>{
      const cell=element('label');
      const input=element('input');
      input.type='radio';
      input.name='slot'+i;
      input.value=type;
      input.checked=mode===type;
      input.setAttribute('aria-label','QWEDFR'[i]+' · '+name);
      input.onchange=()=>{
        customModes[i]=type;
        changePreset();
      };
      cell.append(input);
      grid.append(cell);
    });
  }
  function changePreset(){
    const preset=$('castPreset').value;
    $('customCast').hidden=preset!=='custom';
    sample=example(preset==='custom'?customModes:preset);
    transferred=false;
    choices.clear();
    renderTransfer();
  }
  $('castPreset').onchange=changePreset;
  $('transfer').onclick=()=>{
    transferred=!transferred;
    choices.clear();
    renderTransfer(transferred);
    const preview=$('transferPreview').getBoundingClientRect();
    const grid=$('profiles').getBoundingClientRect();
    if(grid.top>=preview.bottom){
      $('transferPreview').scrollIntoView({block:'start'});
    }else if($('transferStatus').getBoundingClientRect().bottom>document.querySelector('footer').getBoundingClientRect().top){
      $('transferStatus').scrollIntoView({block:'nearest'});
    }
  };

  function makeCard(row){
    const card=element('article','','unitCard');
    const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');
    icon.setAttribute('aria-hidden','true');
    const use=document.createElementNS(icon.namespaceURI,'use');
    use.setAttribute('href','#'+row.icon);
    icon.append(use);
    const heading=element('div','','unitHead');
    const title=element('div');
    title.append(element('h2',row.label),element('small',row.cast));
    heading.append(icon,title);
    const route=element('div','','route');
    const message=element('p','','unitMessage');
    message.setAttribute('role','status');
    const bar=element('div','','abilityBar');
    const slot=element('label','','activeSlot');
    const badge=element('kbd');
    const input=element('input');
    input.type='text';
    input.autocomplete='off';
    input.spellcheck=false;
    input.setAttribute('autocapitalize','characters');
    input.setAttribute('aria-label',row.label+' · клавиша первой способности');
    const art=document.createElementNS(icon.namespaceURI,'svg');
    art.setAttribute('aria-hidden','true');
    art.setAttribute('viewBox','0 0 64 64');
    const shape=document.createElementNS(icon.namespaceURI,'path');
    shape.setAttribute('d',row.icon==='centaurMark'
      ?'M22 4h22l-5 25 6 8-20 1-4-7zm-5 25L4 42l17-4-11 13 19-8 3 16 6-16 17 9-9-13 15 3-16-16 3 10-16 4-14-4z'
      :'M5 33 32 9l27 24h-9v22H14V33Zm15-3v19h8V36h8v13h8V30L32 19Z');
    art.append(shape);
    slot.append(art,badge,input);
    bar.append(slot);
    for(let i=1;i<6;i++)bar.append(element('span','—'));
    const reset=element('button','Вернуть Q','resetSlot');
    reset.onclick=()=>bind('Q');
    function bind(key){
      if(key==='Q')choices.delete(row.path);
      else choices.set(row.path,key);
      input.value='';
      input.blur();
      renderUnits();
      if(message.getBoundingClientRect().bottom>document.querySelector('footer').getBoundingClientRect().top)
        message.scrollIntoView({block:'nearest'});
    }
    function showExample(){
      message.replaceChildren('Например, ',element('kbd','Q','gold'),' → ',element('kbd',row.example));
    }
    input.onfocus=()=>{
      badge.textContent='…';
      message.replaceChildren('Нажмите клавишу, например ',element('kbd',row.example),'. Esc отменяет ввод.');
    };
    input.onblur=()=>{input.value='';update()};
    input.onkeydown=e=>{
      if(e.key==='Escape'){e.preventDefault();input.blur();return}
      if(e.repeat||e.isComposing||e.ctrlKey||e.metaKey||e.shiftKey)return;
      if(!/^(Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2]))$/.test(e.code))return;
      e.preventDefault();
      bind((e.altKey?'ALT+':'')+capturedKeyCode(e.code));
    };
    input.oninput=()=>{
      const key=input.value.trim().toUpperCase();
      input.value='';
      if(/^[A-Z0-9]$/.test(key))bind(key);
      else message.textContent='Введите одну латинскую букву или цифру.';
    };
    input.onpointerdown=e=>{
      if(document.activeElement===input && (e.button===3||e.button===4)){
        e.preventDefault();
        bind('MOUSE'+(e.button+1));
      }
    };
    card.append(heading,bar,route,message,reset);
    $('units').append(card);
    function update(){
      const key=choices.get(row.path)||'Q';
      const move=checked?.plan.unitPlan.moves.find(move=>move.path===row.path);
      const conflict=move?.occupied;
      const freed=key!=='Q'&&!conflict;
      slot.classList.toggle('actionCue',!freed);
      card.dataset.state=conflict?'error':freed?'free':'busy';
      reset.hidden=key==='Q';
      badge.textContent=label(key);
      input.setAttribute('aria-invalid',String(Boolean(conflict)));
      input.setAttribute('aria-label',row.label+' · первый слот · '+label(key)+' · изменить');
      route.replaceChildren(element('kbd',conflict?label(key):'Q',conflict?'empty':'gold'),element('span','→'),element('strong',freed?'Выбор группы 1':conflict?'Конфликт':'Способность'));
      if(key==='Q')showExample();
      else message.textContent=conflict?label(key)+' занята · '+conflict+'. При выборе этого юнита команда может не сработать. Выберите другую клавишу.':
        move?.shared?label(key)+' · '+move.shared+'. Обе записи сохранятся. Проверьте переключение в игре.':
        'Способность на '+label(key)+'. Q свободна для группы.';
    }
    return update;
  }
  const cards=unitRows.map(makeCard);
  function renderUnits() {
    checked=transferred?sample.prepare(choices):null;
    cards.forEach(update=>update());
    const status=$('unitStatus');
    status.classList.toggle('error',Boolean(checked?.errors.length));
    $('result').replaceChildren();
    if(checked?.errors.length) {
      status.textContent='Исправьте конфликт, чтобы продолжить. Копия не создана.';
    }else if(checked?.parsed){
      const file=checked.parsed;
      const {original,keys,casts}=sample;
      const remaining=unitRows.filter(row=>unitKey(file,row.path)==='Q');
      status.textContent=remaining.length
        ? remaining.length===1 ? remaining[0].label+' всё ещё использует Q для способности.' : 'Нажмите на первую способность и задайте новую клавишу.'
        : 'Q свободна у обоих. Режимы применения сохранены. Сверьте результат на следующем шаге.';
      const table=element('table');
      const add=(a,b,c,tag='td')=>{
        const row=table.insertRow();
        for(const value of [a,b,c])row.append(element(tag,value));
        if(tag==='td'&&b!==c)row.classList.add('changed');
      };
      add('Назначение','Было','Стало','th');
      add('Общие',keys(original).join(' '),keys(file).join(' '));
      add('Группа 1',groupKey(original),groupKey(file));
      add('Личные профили',String(original.heroes.size),String(file.heroes.size));
      for(const id of original.heroes){
        add(nameOf(id),label(keys(original,id)[0]),label(keys(file,id)[0]));
      }
      const layouts=data=>[...new Set(recipients.map(id=>keys(data,id).join(' ')))].join(', ');
      add('Остальные герои ('+recipients.length+')',layouts(original),layouts(file));
      add('Каст получателей',casts(original).join(' · '),casts(file,recipients[0]).join(' · '));
      for(const row of unitRows)add(row.label,unitKey(original,row.path),unitKey(file,row.path));
      $('result').append(table);
    }
    navigation();
  }

  document.addEventListener('keydown',event=>{
    if(event.code!=='KeyQ'||event.repeat||event.ctrlKey||event.metaKey||event.altKey||event.shiftKey||event.isComposing)return;
    if(step===1)$('play').click();
    if(step===2&&lesson===grouped){assignPersonal();return}
    if($('step3').hidden)return;
    const button=$('configure');
    const rect=button.getBoundingClientRect();
    if(!manual.has(manualHero)&&rect.top>=0&&rect.bottom<=document.querySelector('footer').getBoundingClientRect().top)
      button.click();
  });
  function resetWork(){
    transferred=false;
    manual.clear();
    manualHero=transferHero=initial;
    $('unitHelp').open=false;
    $('castPreset').value='press';
    $('customCast').hidden=true;
    customModes.fill('press');
    for(const input of grid.querySelectorAll('input[value=press]'))input.checked=true;
    sample=example();
    choices.clear();
    $('setup').open=false;
    manualRows();
    renderTransfer();
  }
  function reset(){
    lesson=before;
    replay.stop();
    resetWork();
    renderPriority();
  }
  $('reset').onclick=()=>{reset();go(1)};
  reset();
}
// The v0.10 recording packs two fields above two HUD strips in one WebM.
function setupReplay($) {
  const video=$('capture');
  const fields=[...document.querySelectorAll('.arena canvas')];
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const status=$('playStatus');
  const outcome='Chen выбрал группу. Dragon Knight применил Breathe Fire.';
  let frame=0, run=0, played=false;
  function paint() {
    if(video.readyState<2)return;
    const group=video.currentTime>=.05;
    fields.forEach((canvas,i)=>{
      const scale=Math.min(2,window.devicePixelRatio || 1);
      const w=Math.round(canvas.clientWidth*scale), h=Math.round(canvas.clientHeight*scale);
      if(!w||!h)return;
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
      const g=canvas.getContext('2d');
      const fieldHeight=h*.83;
      const sw=Math.min(1230,786*w/fieldHeight),sh=sw*fieldHeight/w;
      const x=Math.min(1280-sw,Math.max(0,(i?630:617)-sw/2));
      const y=Math.min(826-sh,Math.max(0,(i?516:415)-sh*.51));
      g.fillStyle='#101914';
      g.fillRect(0,0,w,h);
      g.drawImage(video,x,y+i*826,sw,sh,0,0,w,fieldHeight);
      const fade=g.createLinearGradient(0,h*.64,0,fieldHeight);
      fade.addColorStop(0,'#10191400');
      fade.addColorStop(1,'#101914');
      g.fillStyle=fade;
      g.fillRect(0,h*.64,w,h*.2);
      const width=Math.min(w*.76,h*1.21);
      const hud=i||!group?870:818;
      g.save();
      g.translate((w-width)/2,h-width*.253-h*.035);
      g.scale(width/hud,width/hud);
      g.beginPath();
      g.rect(!i&&group?108:50,25,!i&&group?705:815,188);
      g.clip();
      g.drawImage(video,i?1:0,i?1871:1653,hud,217,0,0,hud,217);
      g.restore();
      canvas.classList.add('ready');
    });
  }
  function update(){
    paint();
    if(!video.paused&&!video.ended)frame=requestAnimationFrame(update);
  }
  function stop(){
    run++;
    played=false;
    $('play').classList.add('pressCue');
    cancelAnimationFrame(frame);
    video.pause();
    if(video.readyState)video.currentTime=0;
    status.textContent='Нажмите Q на клавиатуре или на экране, чтобы сравнить.';
    $('play').setAttribute('aria-label','Нажать Q и сравнить два эпизода');
  }
  video.onloadeddata=video.onseeked=video.onended=paint;
  window.addEventListener('resize',paint);
  $('play').onclick=async()=>{
    const token=++run;
    cancelAnimationFrame(frame);
    played=true;
    $('play').classList.remove('pressCue');
    $('play').setAttribute('aria-label','Повторить сравнение по Q');
    status.textContent=outcome;
    if(video.error)return;
    if(reduced.matches){
      if(Number.isFinite(video.duration))video.currentTime=video.duration;
      return;
    }
    video.currentTime=0;
    try {
      await video.play();
      if(token===run)update();
    }catch{
      if(token===run)status.textContent=outcome+' Запись недоступна.';
    }
  };
  video.onloadedmetadata=()=>{
    if(played&&reduced.matches)video.currentTime=video.duration;
  };
  return {stop,paint};
}
