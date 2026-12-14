'use strict';

const AnalyticsMap = (() => {
  const key = (code, width = 1, caption) => ({id: `key.${code}`, width, caption});
  const keys = codes => codes.split(' ').map(code => key(code));
  const space = (width = 1) => ({width});

  const mainRows = [
    [key('01'), space(), ...keys('3B 3C 3D 3E'), space(0.5), ...keys('3F 40 41 42'), space(0.5), ...keys('43 44 57 58')],
    [...keys('29 02 03 04 05 06 07 08 09 0A 0B 0C 0D'), key('0E', 2, 'Backspace')],
    [key('0F', 1.5), ...keys('10 11 12 13 14 15 16 17 18 19 1A 1B'), key('2B', 1.5)],
    [key('3A', 1.75, 'Caps Lock'), ...keys('1E 1F 20 21 22 23 24 25 26 27 28'), key('1C', 2.25)],
    [key('2A', 2.25, 'L Shift'), ...keys('2C 2D 2E 2F 30 31 32 33 34 35'), key('36', 2.75, 'R Shift')],
    [
      key('1D', 1.25, 'L Ctrl'), key('E0.5B', 1.25, 'L Win'), key('38', 1.25, 'L Alt'), key('39', 6.25),
      key('E0.38', 1.25, 'R Alt'), key('E0.5C', 1.25, 'R Win'), key('E0.5D', 1.25), key('E0.1D', 1.25, 'R Ctrl')
    ]
  ];
  const navigationRows = [
    [key('E0.37', 1, 'PrtSc'), key('46', 1, 'ScrLk'), key('E1.45')],
    [key('E0.52', 1, 'Ins'), key('E0.47'), key('E0.49', 1, 'PgUp')],
    [key('E0.53', 1, 'Del'), key('E0.4F'), key('E0.51', 1, 'PgDn')],
    [space(3)],
    [space(), key('E0.48'), space()],
    keys('E0.4B E0.50 E0.4D')
  ];
  const mouse = [
    {id: 'mouse.button1'}, {id: 'mouse.button3'}, {id: 'mouse.button2'},
    {id: 'mouse.button4', caption: '4'}, {id: 'mouse.button5', caption: '5'}
  ];
  const positions = [...mainRows.flat(), ...navigationRows.flat(), ...mouse]
    .map(position => position.id)
    .filter(Boolean);

  function mapReadings(rows, comparison = null, visible = positions) {
    const byId = new Map(rows.map(row => [row.id, row]));
    const zero = comparison ? {
      firstCount: 0, secondCount: 0,
      firstRate: comparison.first ? 0n : null, secondRate: comparison.second ? 0n : null,
      delta: comparison.first && comparison.second ? 0n : null
    } : {count: 0};
    let maximum = 0n;
    const values = Array.from(visible, id => {
      const reading = byId.get(id) ?? zero;
      const value = comparison ? reading.delta : BigInt(reading.count);
      const magnitude = value === null ? 0n : value < 0n ? -value : value;
      if (magnitude > maximum) maximum = magnitude;
      return {id, reading, value, magnitude};
    });
    return new Map(values.map(({id, reading, value, magnitude}) => [id, {
      ...reading,
      level: magnitude === 0n ? 0 : Number((magnitude * 5n + maximum - 1n) / maximum),
      direction: value === null || value === 0n ? 'neutral' : value < 0n ? 'decrease' : 'increase'
    }]));
  }

  function mount(panel, {keyLabel, count, rate, signedRate, showHolds}) {
    const keyboard = panel.querySelector('#map-keyboard');
    const mousePanel = panel.querySelector('#map-mouse');
    const details = panel.querySelector('#map-details');
    const legend = panel.querySelector('#map-legend');
    const unavailable = panel.querySelector('#map-unavailable');
    const tableLink = panel.querySelector('#map-tables');
    const buttons = new Map();
    let currentReadings;
    let comparing = false;
    let selected;

    function comparisonRate(value) {
      return value === null ? 'частота недоступна' : `${rate(value)} / мин`;
    }

    function selectionText(id, reading) {
      if (!comparing) return `${keyLabel(id)} · Нажатия — ${count(reading.count)}`;
      const {firstCount, secondCount, firstRate, secondRate, delta} = reading;
      const difference = delta === null ? 'Разница недоступна' : `Разница — ${signedRate(delta)} / мин`;
      return `${keyLabel(id)} · Первая — ${count(firstCount)} (${comparisonRate(firstRate)}) · Вторая — ${count(secondCount)} (${comparisonRate(secondRate)}) · ${difference}`;
    }

    function select(id) {
      if (selected) buttons.get(selected).button.setAttribute('aria-pressed', 'false');
      selected = id;
      buttons.get(id).button.setAttribute('aria-pressed', 'true');
      details.textContent = selectionText(id, currentReadings.get(id));
      showHolds(id);
    }

    function addKey(parent, {id, width = 1, caption}) {
      if (!id) {
        const spacer = parent.appendChild(document.createElement('span'));
        spacer.className = 'map-spacer';
        spacer.style.setProperty('--key-width', width);
        return;
      }
      const button = parent.appendChild(document.createElement('button'));
      button.type = 'button';
      button.className = 'map-key';
      button.style.setProperty('--key-width', width);
      button.dataset.key = id;
      button.textContent = caption ?? keyLabel(id);
      button.setAttribute('aria-pressed', 'false');
      const marker = button.appendChild(document.createElement('span'));
      marker.className = 'map-direction';
      marker.setAttribute('aria-hidden', 'true');
      button.addEventListener('click', () => select(id));
      buttons.set(id, {button, marker});
    }

    for (const rows of [mainRows, navigationRows]) {
      const block = keyboard.appendChild(document.createElement('div'));
      block.className = 'map-key-block';
      for (const keys of rows) {
        const row = block.appendChild(document.createElement('div'));
        row.className = 'map-key-row';
        for (const position of keys) addKey(row, position);
      }
    }
    for (const position of mouse) addKey(mousePanel, position);

    return (parent, rows, comparison = null, firstAlt = null, secondAlt = null) => {
      comparing = comparison !== null;
      panel.dataset.mode = comparing ? 'comparison' : 'single';
      const available = !comparing || (comparison.first && comparison.second);
      unavailable.hidden = available;
      legend.hidden = !available;
      tableLink.href = comparing ? '#compare-keys-title' : '#keys-title';
      const altNote = panel.querySelector('#map-alt');
      const roles = new Map();
      if (firstAlt) roles.set(firstAlt, comparing ? 'первая сессия' : '');
      if (secondAlt) roles.set(secondAlt, secondAlt === firstAlt ? 'обе сессии' : 'вторая сессия');
      const extra = panel.querySelector('#map-extra');
      for (const [id, {button}] of buttons) {
        if (button.parentElement === extra && !roles.has(id)) {
          if (selected === id) selected = null;
          button.remove();
          buttons.delete(id);
        }
      }
      for (const id of roles.keys()) {
        if (!buttons.has(id)) addKey(extra, {id, width: 3});
      }
      extra.hidden = !extra.childElementCount;
      currentReadings = mapReadings(rows, comparison, buttons.keys());
      altNote.hidden = roles.size === 0;
      altNote.textContent = !roles.size ? '' : 'Alt Modifier · ' + Array.from(roles, ([id, role]) =>
        '◆ ' + keyLabel(id) + (role ? ' (' + role + ')' : '')).join(' · ');
      for (const [id, {button, marker}] of buttons) {
        const reading = currentReadings.get(id);
        button.dataset.level = reading.level;
        button.dataset.direction = reading.direction;
        marker.textContent = comparing && reading.level > 0 ? (reading.direction === 'decrease' ? '−' : '+') : '';
        if (roles.has(id)) button.dataset.alt = roles.get(id);
        else delete button.dataset.alt;
        const role = roles.has(id) ? ' · Alt Modifier ' + roles.get(id) : '';
        button.setAttribute('aria-label', selectionText(id, reading) + role);
      }
      if (panel.parentElement !== parent) parent.appendChild(panel);
      panel.hidden = false;
      select(selected ?? rows.find(row => buttons.has(row.id))?.id ?? 'key.10');
    };
  }

  return {mapReadings, mount};
})();

if (typeof module !== 'undefined') module.exports = AnalyticsMap;
