'use strict';

(() => {
  const {maxBytes, readSession, compareSessions, keyLabel, keyUsage} = RecorderAnalytics;
  const {meanDifference, meanTenths, sortedHolds} = RecorderAnalytics;
  const element = id => document.getElementById(id);
  const number = new Intl.NumberFormat('ru-RU');
  const seconds = new Intl.NumberFormat('ru-RU', {minimumFractionDigits: 3, maximumFractionDigits: 3});
  const first = {
    input: element('session-file'), status: element('import-status'), error: element('import-error'),
    session: null, latestRead: 0
  };
  const second = {
    input: element('comparison-file'), status: element('comparison-status'), error: element('comparison-error'),
    session: null, latestRead: 0
  };
  const openFile = element('open-file');
  const openComparison = element('open-comparison');
  const rankings = new Map();
  const renderMap = AnalyticsMap.mount(element('activity-map'), {
    keyLabel, count: number.format, rate, signedRate,
    onSelect(id) {
      showHolds(id);
      showUsage(id);
    }
  });

  function duration(ms) {
    if (ms === 0) return '0 с';
    const minutes = Math.floor(ms / 60000);
    const remainder = ms % 60000;
    const parts = [];
    if (minutes) parts.push(`${number.format(minutes)} мин`);
    if (remainder) parts.push(`${seconds.format(remainder / 1000)} с`);
    return parts.join(' ');
  }

  function decimal(tenths, signed = false, trimZero = false) {
    const sign = tenths < 0n ? '−' : signed && tenths > 0n ? '+' : '';
    const value = tenths < 0n ? -tenths : tenths;
    const fraction = trimZero && value % 10n === 0n ? '' : `,${value % 10n}`;
    return sign + number.format(value / 10n) + fraction;
  }

  function rate(tenths) {
    return tenths === null ? 'Частота недоступна' : decimal(tenths);
  }

  function signedRate(tenths) {
    return tenths === null ? '—' : decimal(tenths, true);
  }

  function milliseconds(tenths, signed = false) {
    if (tenths === null) return 'Нет данных';
    return decimal(tenths, signed, true) + ' мс';
  }

  function holdValues(hold) {
    return [
      number.format(hold?.completedHolds ?? 0),
      number.format(hold?.interruptedHolds ?? 0),
      milliseconds(meanTenths(hold)),
      duration(hold?.totalHoldMs ?? 0)
    ];
  }

  function showHolds(id) {
    const panel = element('map-holds');
    const a = first.session.data.holds.get(id);
    const b = second.session?.data.holds.get(id);
    panel.replaceChildren();
    function line(title, hold) {
      const [completed, interrupted, mean, total] = holdValues(hold);
      const p = panel.appendChild(document.createElement('p'));
      p.append(title + ' · В среднем ');
      p.appendChild(document.createElement('strong')).textContent = mean;
      p.append(` · Суммарно ${total} · Завершено ${completed} · Прервано ${interrupted}`);
    }
    line(second.session ? 'Удержания первой сессии' : 'Удержания', a);
    if (second.session) {
      line('Удержания второй сессии', b);
      panel.appendChild(document.createElement('p')).textContent =
        'Разница средних — ' + milliseconds(meanDifference(a, b), true);
    }
  }

  function percent(value) {
    return value === null ? '—' : decimal(value, false, true) + '%';
  }

  function points(value) {
    return value === null ? '—' : decimal(value, true, true) + ' п. п.';
  }

  function usageHeader(id, {modifier, summary}, comparing) {
    const total = (count, share) => modifier ? number.format(count)
      : number.format(count) + (share === null ? ' (доля недоступна)' : ` (${percent(share)})`);
    const left = total(summary.left, summary.firstShare);
    const right = total(summary.right, summary.secondShare);
    const change = comparing && !modifier && summary.delta !== null ? ' · Разница долей — ' + points(summary.delta) : '';
    element('usage-summary').textContent = summary.label + ' · ' +
      (comparing ? `Первая — ${left} · Вторая — ${right}` : left) + change;
    element('usage-title').textContent = keyLabel(id) + (modifier ? ' · Участие в сочетаниях' : ' · Варианты нажатия');
    const note = modifier
      ? 'Доля от всех участий этого модификатора. За одно удержание возможно несколько сочетаний.'
      : 'Доля от всех нажатий выбранной клавиши или кнопки.';
    element('usage-note').textContent = note + (comparing
      ? ' Разница — вторая доля минус первая, в процентных пунктах. Прочерк означает, что доля или разница недоступна.' : '');
    element('usage-empty').textContent = modifier ? 'Сочетаний с этим модификатором нет.' : 'Нажатий нет.';
  }

  function showUsage(id) {
    const comparing = !!second.session;
    const usage = keyUsage(id, first.session.data, second.session?.data);
    const {mixed, modifier, rows} = usage;
    if (mixed) {
      const describe = part => part.summary.label + ' — ' + number.format(part.summary.left);
      element('usage-summary').textContent = 'Первая · ' + describe(usage.left) + ' / Вторая · ' + describe(usage.right);
      element('usage-title').textContent = keyLabel(id) + ' · Разные роли';
      element('usage-note').textContent = 'Для модификатора показана доля участий, для основной кнопки — доля нажатий. Разница долей не рассчитывается.';
      element('usage-empty').textContent = 'Нет вариантов для отображения.';
    } else usageHeader(id, usage, comparing);
    const heading = part => part.modifier ? 'участия' : 'нажатия';
    element('usage-first').textContent = mixed ? 'Первая · ' + heading(usage.left) :
      comparing ? 'Первая' : modifier ? 'Участия и доля' : 'Нажатия и доля';
    element('usage-second').textContent = mixed ? 'Вторая · ' + heading(usage.right) : 'Вторая';
    element('usage-second').hidden = !comparing;
    element('usage-delta').hidden = !comparing || !!mixed;
    renderRanking('usage', rows, (row, data) => {
      const title = row.appendChild(document.createElement('th'));
      title.scope = 'row';
      title.textContent = data.label;
      function addValue(count, share) {
        const cell = row.insertCell();
        if (count === null) {
          cell.textContent = '—';
          return;
        }
        cell.textContent = number.format(count);
        const detail = cell.appendChild(document.createElement('span'));
        detail.className = 'detail';
        detail.textContent = percent(share);
      }
      addValue(data.left, data.firstShare);
      if (comparing) {
        addValue(data.right, data.secondShare);
        if (!mixed) row.insertCell().textContent = points(data.delta);
      }
    });
  }

  function holdCells(row, {label, first: a, second: b}) {
    const title = row.appendChild(document.createElement('th'));
    title.scope = 'row';
    title.textContent = label;
    const values = holdValues(a);
    if (!second.session) {
      for (const value of values) row.insertCell().textContent = value;
      return;
    }
    const other = holdValues(b);
    function pair(left, right) {
      const cell = row.insertCell();
      cell.appendChild(document.createElement('span')).textContent = left;
      cell.appendChild(document.createElement('span')).textContent = right;
    }
    pair('Первая', 'Вторая');
    values.forEach((value, i) => pair(value, other[i]));
    row.insertCell().textContent = milliseconds(meanDifference(a, b), true);
  }

  function renderHolds() {
    const a = first.session.data.holds;
    const b = second.session?.data.holds;
    const rows = Array.from(new Set([...a.keys(), ...(b?.keys() ?? [])]), id => ({
      id, label: keyLabel(id), first: a.get(id), second: b?.get(id)
    }));
    for (const id of ['hold-side', 'hold-session', 'hold-delta', 'hold-note']) {
      element(id).hidden = !b;
    }
    if (!b) element('hold-side').value = 'first';
    element('hold-controls').hidden = !rows.length;
    element('holds-empty').textContent = b ? 'В обеих записях нет удержаний.' : 'В записи нет удержаний.';
    const ordered = sortedHolds(rows, element('hold-side').value, element('hold-metric').value,
      element('hold-order').value === 'asc');
    renderRanking('holds', ordered, holdCells);
    element('holds').hidden = false;
  }

  function partialReason({quality, endedUtc, activeMs, interrupted}) {
    const reasons = [];
    if (quality.crashRecovered) reasons.push('сессия восстановлена');
    else if (endedUtc === null) reasons.push('в файле нет отметки завершения');
    if (activeMs === 0) reasons.push('нет подтверждённого активного времени');
    if (quality.focusUncertain) reasons.push('часть ввода возле границы записи не подтверждена');
    if (quality.unmatchedUp || quality.unknownCode || quality.overrun) reasons.push('есть пропущенные события ввода');
    if (interrupted) reasons.push('есть прерванные удержания');
    if (quality.failureCode && quality.failureCode !== 'NO_CONFIRMED_INPUT') {
      reasons.push(`код Recorder — ${quality.failureCode}`);
    }
    return reasons.length ? `Запись неполная · ${reasons.join(', ')}.` : 'Запись неполная.';
  }

  function appendRows(kind) {
    const ranking = rankings.get(kind);
    const body = element(`${kind}-rows`);
    const batch = document.createDocumentFragment();
    const end = Math.min(ranking.shown + 100, ranking.rows.length);
    for (const data of ranking.rows.slice(ranking.shown, end)) {
      const row = batch.appendChild(document.createElement('tr'));
      ranking.insertCells(row, data);
    }
    const firstNewRow = batch.firstElementChild;
    body.appendChild(batch);
    const button = element(`${kind}-more`);
    if (ranking.shown > 0 && firstNewRow) {
      firstNewRow.tabIndex = -1;
      firstNewRow.focus();
    }
    ranking.shown = end;
    button.hidden = end >= ranking.rows.length;
  }

  function renderRanking(kind, rows, insertCells) {
    rankings.set(kind, {rows, shown: 0, insertCells});
    element(`${kind}-rows`).replaceChildren();
    element(`${kind}-table`).hidden = rows.length === 0;
    element(`${kind}-empty`).hidden = rows.length > 0;
    appendRows(kind);
  }

  function singleCells(row, {label, count}) {
    row.insertCell().textContent = label;
    row.insertCell().textContent = number.format(count);
  }

  function comparisonCells(row, {label, firstCount, secondCount, firstRate, secondRate, delta}) {
    const title = row.appendChild(document.createElement('th'));
    title.scope = 'row';
    title.textContent = label;
    for (const [count, frequency] of [[firstCount, firstRate], [secondCount, secondRate]]) {
      const cell = row.insertCell();
      cell.textContent = number.format(count);
      const detail = cell.appendChild(document.createElement('span'));
      detail.className = 'detail';
      detail.textContent = frequency === null ? '—' : `${rate(frequency)} / мин`;
    }
    row.insertCell().textContent = signedRate(delta);
  }

  function altLabel({altModifierPhysicalId: alt}) {
    return 'Alt Modifier · ' + (alt === undefined ? 'нет сведений в v1/v2' : alt === null ? 'не указан' : keyLabel(alt));
  }

  function showSession(fileName, data) {
    element('session-alt').textContent = altLabel(data);
    element('session-name').textContent = fileName;
    element('active-time').textContent = duration(data.activeMs);
    element('total-downs').textContent = number.format(data.totalDowns);
    element('rate').textContent = rate(data.rateTenths);
    element('gaps').textContent = number.format(data.gapCount);
    element('gap-time').textContent = `${duration(data.gapMs)} суммарно`;
    const quality = element('quality');
    quality.hidden = data.quality.status === 'complete';
    quality.textContent = quality.hidden ? '' : partialReason(data);
    renderMap(element('single-map'), data.keys, null, data.altModifierPhysicalId);
    renderRanking('keys', data.keys, singleCells);
    renderRanking('chords', data.chords, singleCells);
    element('session').hidden = false;
  }

  function comparisonCard(title, {fileName, data}) {
    const card = element('comparison-card').content.cloneNode(true);
    card.querySelector('h3').textContent = title;
    card.querySelector('.file-name').textContent = fileName;
    card.querySelector('.session-alt').textContent = altLabel(data);
    card.querySelector('.active').textContent = duration(data.activeMs);
    card.querySelector('.gap-summary').textContent = `${number.format(data.gapCount)} · ${duration(data.gapMs)} суммарно`;
    const quality = card.querySelector('.recording-quality');
    const partial = data.quality.status === 'partial';
    quality.textContent = partial ? partialReason(data) : 'Запись завершена';
    quality.classList.add(...(partial ? ['notice', 'warning'] : ['muted']));
    return card;
  }

  function showSessions() {
    renderHolds();
    const comparing = second.session !== null;
    openFile.textContent = comparing ? 'Заменить первую сессию' : 'Открыть JSON';
    openComparison.textContent = comparing ? 'Заменить вторую сессию' : 'Сравнить с другой сессией';
    openComparison.hidden = false;
    element('comparison').hidden = !comparing;
    if (!comparing) {
      showSession(first.session.fileName, first.session.data);
      return;
    }

    element('session').hidden = true;
    element('comparison-sessions').replaceChildren(
      comparisonCard('Первая сессия', first.session),
      comparisonCard('Вторая сессия', second.session)
    );
    const firstData = first.session.data;
    const secondData = second.session.data;
    const {keys, chords} = compareSessions(firstData, secondData);
    const comparisonTime = {first: firstData.activeMs > 0, second: secondData.activeMs > 0};
    element('comparison-unavailable').hidden = comparisonTime.first && comparisonTime.second;
    const a = firstData.altModifierPhysicalId;
    const b = secondData.altModifierPhysicalId;
    element('alt-warning').hidden = (a ?? null) === (b ?? null);
    renderMap(element('compare-map'), keys, comparisonTime, a, b);
    renderRanking('compare-keys', keys, comparisonCells);
    renderRanking('compare-chords', chords, comparisonCells);
  }

  async function importSession(slot) {
    const {input, status, error} = slot;
    const file = input.files[0];
    if (!file) return;
    input.value = '';
    const read = ++slot.latestRead;
    error.textContent = '';
    status.textContent = slot === second ? 'Читаем файл второй сессии…' : 'Читаем файл…';
    try {
      if (file.size > maxBytes) throw new Error('Файл превышает 16 МиБ.');
      let bytes;
      try {
        bytes = await file.arrayBuffer();
      } catch {
        throw new Error('Не удалось прочитать файл. Выберите его ещё раз.');
      }
      if (read !== slot.latestRead) return;
      slot.session = {fileName: file.name, data: readSession(bytes)};
      showSessions();
      status.textContent = slot === second ? 'Вторая сессия открыта.' : 'Сессия открыта.';
    } catch (failure) {
      if (read !== slot.latestRead) return;
      status.textContent = '';
      error.textContent = slot === second ? `Вторая сессия. ${failure.message}` : failure.message;
    }
  }

  openFile.addEventListener('click', () => first.input.click());
  openComparison.addEventListener('click', () => second.input.click());
  first.input.addEventListener('change', () => importSession(first));
  second.input.addEventListener('change', () => importSession(second));
  element('hold-controls').addEventListener('change', renderHolds);
  for (const kind of ['keys', 'chords', 'compare-keys', 'compare-chords', 'holds', 'usage']) {
    element(`${kind}-more`).addEventListener('click', () => appendRows(kind));
  }
  element('close-comparison').addEventListener('click', () => {
    second.latestRead++;
    second.session = null;
    second.status.textContent = '';
    second.error.textContent = '';
    element('comparison-sessions').replaceChildren();
    renderRanking('compare-keys', [], comparisonCells);
    renderRanking('compare-chords', [], comparisonCells);
    showSessions();
    openComparison.focus();
  });
})();
