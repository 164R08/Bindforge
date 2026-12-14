'use strict';

const RecorderAnalytics = (() => {
  const maxBytes = 16 * 1024 * 1024;
  const rootFields = 'schemaVersion recorderVersion gameId sessionId startedUtc endedUtc layoutRevision keyMapVersion elapsedMs activeMs focusGaps keys chords wheel quality';
  const qualityFields = 'status failureCode lastCheckpointOffsetMs unmatchedUp unknownCode overrun focusUncertain crashRecovered chatMayBeIncluded layoutChangedOrUnknown';
  const qualityCounters = ['unmatchedUp', 'unknownCode', 'overrun', 'focusUncertain'];
  const failureCodes = new Set((
    'WINDOW_NOTIFICATIONS RAW_REGISTER RAW_UNREGISTER WINDOW_UNHOOK SESSION_UNREGISTER CHECKPOINT_WRITE START_WRITE FINAL_WRITE ' +
    'INPUT_DESKTOP NO_GAME_FOREGROUND NEUTRAL_TIMEOUT SHIFT_NOT_SEEN GAME_IDENTITY FOREGROUND_CHANGED MESSAGE_LOOP_DELAY ' +
    'CONFIRM_TIMEOUT RAW_STALE RAW_READ RAW_DECODE DEVICE_CHANGED SESSION_CHANGED NO_CONFIRMED_INPUT'
  ).split(' '));
  const gapReasons = new Set(['paused', 'focusLost', 'unknown']);
  const modifiers = {
    'key.2A': 'Левый Shift', 'key.36': 'Правый Shift',
    'key.1D': 'Левый Ctrl', 'key.E0.1D': 'Правый Ctrl',
    'key.38': 'Левый Alt', 'key.E0.38': 'Правый Alt',
    'key.E0.5B': 'Левая Win', 'key.E0.5C': 'Правая Win'
  };
  const keyLabels = {
    ...modifiers,
    'key.01': 'Esc', 'key.0E': 'Backspace', 'key.0F': 'Tab', 'key.1C': 'Enter',
    'key.39': 'Пробел', 'key.3A': 'Caps Lock', 'key.45': 'Num Lock', 'key.46': 'Scroll Lock',
    'key.E0.1C': 'Num Enter', 'key.E0.35': 'Num /', 'key.E0.37': 'Print Screen',
    'key.E0.47': 'Home', 'key.E0.48': '↑', 'key.E0.49': 'Page Up', 'key.E0.4B': '←',
    'key.E0.4D': '→', 'key.E0.4F': 'End', 'key.E0.50': '↓', 'key.E0.51': 'Page Down',
    'key.E0.52': 'Insert', 'key.E0.53': 'Delete', 'key.E0.5D': 'Menu', 'key.E1.45': 'Pause',
    'key.57': 'F11', 'key.58': 'F12',
    'mouse.button1': 'ЛКМ', 'mouse.button2': 'ПКМ', 'mouse.button3': 'СКМ',
    'mouse.button4': 'Кнопка мыши 4', 'mouse.button5': 'Кнопка мыши 5'
  };

  function labelPositions(start, positions) {
    for (const [index, label] of positions.entries()) {
      const code = (start + index).toString(16).toUpperCase().padStart(2, '0');
      keyLabels[`key.${code}`] = label;
    }
  }
  labelPositions(0x02, [...'1234567890-=']);
  labelPositions(0x10, [...'QWERTYUIOP[]']);
  labelPositions(0x1E, [..."ASDFGHJKL;'`"]);
  labelPositions(0x2B, [...'\\ZXCVBNM,./']);
  labelPositions(0x3B, Array.from({length: 10}, (_, index) => `F${index + 1}`));
  labelPositions(0x47, [...'789-456+1230.'].map(key => `Num ${key}`));
  keyLabels['key.37'] = 'Num *';

  function invalid(detail) {
    throw new Error(`Повреждённый или некорректный файл Recorder. ${detail}`);
  }

  function requireFields(object, fields, path) {
    const required = fields.split(' ');
    if (!object || typeof object !== 'object' || Array.isArray(object) ||
        Object.keys(object).length !== required.length ||
        required.some(field => !Object.hasOwn(object, field))) {
      invalid(`Проверьте поля ${path}.`);
    }
  }

  // JSON.parse checks syntax. This pass retains information lost during parsing,
  // including escaped duplicate names and fractional numbers rounded to integers.
  function checkTokens(text, checkIntegers = true) {
    const tokens = /"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/g;
    const scopes = [];
    for (const match of text.matchAll(tokens)) {
      const token = match[0];
      switch (token) {
        case '{':
          scopes.push({names: new Set(), expectsName: true, name: null});
          break;
        case '[':
          scopes.push(null);
          break;
        case '}':
        case ']':
          scopes.pop();
          break;
        case ',':
          if (scopes.at(-1)) scopes.at(-1).expectsName = true;
          break;
        default: {
          const scope = scopes.at(-1);
          if (token[0] === '"' && scope?.expectsName) {
            const name = JSON.parse(token);
            if (scope.names.has(name)) invalid('В объекте повторяется имя поля.');
            scope.names.add(name);
            scope.expectsName = false;
            scope.name = name;
          } else if ((checkIntegers || (scopes.length === 1 && scope?.name === 'schemaVersion')) &&
              /^[-0-9]/.test(token) && !/^-?\d+$/.test(token)) {
            invalid('Счётчики, смещения и версия схемы должны быть целыми числами.');
          }
        }
      }
    }
  }

  function isUtc(value) {
    if (typeof value !== 'string') return false;
    const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,7})?Z(?![\s\S])/.exec(value);
    if (!parts) return false;
    const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
    return year >= 1 && day >= 1 && day <= days && hour < 24 && minute < 60 && second < 60;
  }

  function uint(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  function isPhysicalId(id) {
    return typeof id === 'string' && /^(?:key\.(?:E[01]\.)?[0-9A-F]{2}|mouse\.button[1-5])(?![\s\S])/.test(id);
  }

  function validateGaps({elapsedMs, activeMs, focusGaps}) {
    let previousEnd = 0;
    let gapMs = 0;
    for (const [index, gap] of focusGaps.entries()) {
      const path = `focusGaps[${index}]`;
      requireFields(gap, 'startOffsetMs endOffsetMs reason', path);
      const {startOffsetMs, endOffsetMs, reason} = gap;
      if (!uint(startOffsetMs) || !uint(endOffsetMs) || startOffsetMs < previousEnd ||
          endOffsetMs <= startOffsetMs || endOffsetMs > elapsedMs || !gapReasons.has(reason)) {
        invalid(`Некорректный интервал ${path}.`);
      }
      previousEnd = endOffsetMs;
      gapMs += endOffsetMs - startOffsetMs;
    }
    if (activeMs !== elapsedMs - gapMs) invalid('Активное время расходится с интервалами пропусков.');
    return gapMs;
  }

  function validateKeys(keys, schemaVersion) {
    const remainingDowns = new Map();
    let totalDowns = 0n;
    let interrupted = false;
    const fields = 'physicalId downs completedHolds totalHoldMs interruptedHolds' +
      (schemaVersion === 1 ? ' repeatMakes' : '');
    for (const [index, key] of keys.entries()) {
      const path = `keys[${index}]`;
      requireFields(key, fields, path);
      const {physicalId, downs, completedHolds, totalHoldMs, interruptedHolds, repeatMakes} = key;
      if (!isPhysicalId(physicalId) || remainingDowns.has(physicalId) || !uint(downs) || downs === 0 ||
          !uint(completedHolds) || !uint(totalHoldMs) || !uint(interruptedHolds) ||
          downs - completedHolds !== interruptedHolds || (completedHolds === 0 && totalHoldMs !== 0) ||
          (schemaVersion === 1 && !uint(repeatMakes))) {
        invalid(`Некорректный агрегат ${path}.`);
      }
      remainingDowns.set(physicalId, downs);
      totalDowns += BigInt(downs);
      interrupted ||= interruptedHolds > 0;
    }
    return {remainingDowns, totalDowns, interrupted};
  }

  function chordId({physicalId, modifiers}) {
    return [physicalId, ...modifiers].join('|');
  }

  function isModifier(id, alt) {
    return Object.hasOwn(modifiers, id) || id === alt;
  }

  function validateChords(chords, remainingDowns, alt) {
    const ids = new Set();
    for (const [index, chord] of chords.entries()) {
      const path = `chords[${index}]`;
      requireFields(chord, 'physicalId modifiers count', path);
      const {physicalId, modifiers: held, count} = chord;
      const remaining = remainingDowns.get(physicalId);
      if (remaining === undefined || isModifier(physicalId, alt) ||
          !uint(count) || count === 0 || count > remaining || !Array.isArray(held) || held.length === 0 ||
          held.some((id, i) => !remainingDowns.has(id) || !isModifier(id, alt) ||
            (i > 0 && held[i - 1] >= id))) {
        invalid(`Некорректное сочетание ${path}.`);
      }
      const id = chordId(chord);
      if (ids.has(id)) invalid(`Повторяется сочетание ${path}.`);
      ids.add(id);
      remainingDowns.set(physicalId, remaining - count);
    }
  }

  function validateQuality({quality, elapsedMs, activeMs, endedUtc}, interrupted) {
    requireFields(quality, qualityFields, 'quality');
    const {status, failureCode, lastCheckpointOffsetMs, crashRecovered, chatMayBeIncluded, layoutChangedOrUnknown} = quality;
    if (!['complete', 'partial'].includes(status) || (failureCode !== null && !failureCodes.has(failureCode)) ||
        lastCheckpointOffsetMs !== elapsedMs || !qualityCounters.every(field => uint(quality[field])) ||
        typeof crashRecovered !== 'boolean' || chatMayBeIncluded !== true || layoutChangedOrUnknown !== true ||
        (endedUtc !== null && (crashRecovered || (activeMs === 0 && failureCode === null))) ||
        (status === 'complete' && (endedUtc === null || activeMs === 0 || failureCode !== null ||
          interrupted || qualityCounters.some(field => quality[field] !== 0)))) {
      invalid('Статус и показатели качества не согласуются с данными сессии.');
    }
  }

  function keyLabel(id) {
    return keyLabels[id] ?? id;
  }

  function compareIds(a, b) {
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }

  function ranked(rows) {
    return rows.sort((a, b) => b.count - a.count || compareIds(a, b));
  }

  function roundRatio(numerator, denominator) {
    if (numerator < 0n) return -((-numerator + denominator / 2n) / denominator);
    return (numerator + denominator / 2n) / denominator;
  }

  function perMinute(count, activeMs) {
    // Keep rates exact even when the sum of individually safe counts is large.
    return activeMs === 0n ? null : roundRatio(BigInt(count) * 600000n, activeMs);
  }

  function summarize(session, gapMs, totalDowns, interrupted) {
    const {activeMs, focusGaps, quality, endedUtc} = session;
    const rateTenths = perMinute(totalDowns, BigInt(activeMs));
    const usage = new Map(session.keys.map(({physicalId, downs}) =>
      [physicalId, {downs: BigInt(downs), participations: 0n, chords: new Map()}]));
    const chords = session.chords.map(chord => {
      const row = {
        id: chordId(chord),
        label: [...chord.modifiers, chord.physicalId].map(keyLabel).join(' + '),
        count: chord.count
      };
      // Each chord belongs once to its main key and once to each held modifier.
      for (const id of [chord.physicalId, ...chord.modifiers]) {
        const entry = usage.get(id);
        entry.participations += BigInt(row.count);
        entry.chords.set(row.id, row);
      }
      return row;
    });
    return {
      activeMs, totalDowns, rateTenths, gapMs, gapCount: focusGaps.length,
      quality, endedUtc, interrupted, altModifierPhysicalId: session.altModifierPhysicalId,
      holds: new Map(session.keys.map(({physicalId, completedHolds, interruptedHolds, totalHoldMs}) =>
        [physicalId, {completedHolds, interruptedHolds, totalHoldMs}])),
      keys: ranked(session.keys.map(({physicalId, downs}) => ({
        id: physicalId, label: keyLabel(physicalId), count: downs
      }))),
      chords: ranked(chords), usage
    };
  }

  function keyUsage(id, first, second) {
    const modifier = isModifier(id, first.altModifierPhysicalId);
    if (second && modifier !== isModifier(id, second.altModifierPhysicalId)) {
      // Shares of presses and shares of participations have different denominators.
      const left = keyUsage(id, first);
      const right = keyUsage(id, second);
      return {
        mixed: true, left, right,
        rows: [
          ...left.rows.map(row => ({...row, right: null})),
          ...right.rows.map(row => ({label: row.label, left: null, right: row.left, secondShare: row.firstShare}))
        ]
      };
    }
    const empty = {downs: 0n, participations: 0n, chords: new Map()};
    const a = first.usage.get(id) ?? empty;
    const b = second?.usage.get(id) ?? empty;
    const baseA = modifier ? a.participations : a.downs;
    const baseB = modifier ? b.participations : b.downs;
    function values(label, left, right) {
      return {
        label, left, right,
        firstShare: baseA ? roundRatio(left * 1000n, baseA) : null,
        secondShare: baseB ? roundRatio(right * 1000n, baseB) : null,
        delta: baseA && baseB
          ? roundRatio((right * baseA - left * baseB) * 1000n, baseA * baseB) : null
      };
    }
    const rows = Array.from(new Map([...a.chords, ...b.chords]).values(), row => ({
      id: row.id,
      ...values(row.label, BigInt(a.chords.get(row.id)?.count ?? 0), BigInt(b.chords.get(row.id)?.count ?? 0))
    }));
    rows.sort((x, y) => {
      const diff = y.left + y.right - x.left - x.right;
      return diff > 0n ? 1 : diff < 0n ? -1 : compareIds(x, y);
    });
    if (!modifier && (baseA || baseB)) {
      rows.unshift(values('Без модификаторов', a.downs - a.participations, b.downs - b.participations));
    }
    return {
      modifier, rows,
      summary: values(modifier ? 'Участия в сочетаниях' : 'С модификаторами', a.participations, b.participations)
    };
  }

  function meanNumerator(left, right) {
    return BigInt(left.totalHoldMs) * BigInt(right.completedHolds) -
      BigInt(right.totalHoldMs) * BigInt(left.completedHolds);
  }

  function meanDifference(first, second) {
    if (!first?.completedHolds || !second?.completedHolds) return null;
    const a = BigInt(first.completedHolds);
    const b = BigInt(second.completedHolds);
    // Keep the exact difference until rounding to tenths of a millisecond.
    return roundRatio(meanNumerator(second, first) * 10n, a * b);
  }

  function meanTenths(hold) {
    return hold?.completedHolds ? roundRatio(BigInt(hold.totalHoldMs) * 10n, BigInt(hold.completedHolds)) : null;
  }

  function sortedHolds(rows, side, metric, ascending) {
    return rows.slice().sort((a, b) => {
      const left = a[side];
      const right = b[side];
      const hasLeft = metric === 'mean' ? !!left?.completedHolds : !!left;
      const hasRight = metric === 'mean' ? !!right?.completedHolds : !!right;
      if (hasLeft !== hasRight) return hasLeft ? -1 : 1;
      if (!hasLeft) return compareIds(a, b);
      const diff = metric === 'mean'
        ? meanNumerator(left, right)
        : left.totalHoldMs - right.totalHoldMs;
      if (diff > 0) return ascending ? 1 : -1;
      if (diff < 0) return ascending ? -1 : 1;
      return compareIds(a, b);
    });
  }

  function compareRows(firstRows, secondRows, firstActive, secondActive) {
    const rows = new Map();
    for (const {id, label, count} of firstRows) {
      rows.set(id, {id, label, firstCount: count, secondCount: 0});
    }
    for (const {id, label, count} of secondRows) {
      const row = rows.get(id);
      if (row) row.secondCount = count;
      else rows.set(id, {id, label, firstCount: 0, secondCount: count});
    }
    const denominator = firstActive * secondActive;
    const result = Array.from(rows.values(), row => {
      const {firstCount, secondCount} = row;
      // Subtract the unrounded rates before rounding the signed difference.
      const difference = BigInt(secondCount) * firstActive - BigInt(firstCount) * secondActive;
      return {
        ...row,
        firstRate: perMinute(firstCount, firstActive),
        secondRate: perMinute(secondCount, secondActive),
        delta: denominator === 0n ? null : roundRatio(difference * 600000n, denominator)
      };
    });
    const sortValue = row => {
      if (row.delta === null) return BigInt(row.firstCount) + BigInt(row.secondCount);
      return row.delta < 0n ? -row.delta : row.delta;
    };
    return result.sort((a, b) => {
      const left = sortValue(a);
      const right = sortValue(b);
      return left > right ? -1 : left < right ? 1 : compareIds(a, b);
    });
  }

  function compareSessions(first, second) {
    const firstActive = BigInt(first.activeMs);
    const secondActive = BigInt(second.activeMs);
    return {
      keys: compareRows(first.keys, second.keys, firstActive, secondActive),
      chords: compareRows(first.chords, second.chords, firstActive, secondActive)
    };
  }

  function readSession(bytes) {
    if (bytes.byteLength > maxBytes) throw new Error('Файл превышает 16 МиБ.');
    let text;
    try {
      text = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
    } catch {
      invalid('Ожидается кодировка UTF-8.');
    }
    let session;
    try {
      session = JSON.parse(text);
    } catch {
      invalid('Ожидается один корректный объект JSON.');
    }
    const version = session?.schemaVersion;
    if (!uint(version) || Array.isArray(session)) invalid('Отсутствует целая версия schemaVersion.');
    const supported = version === 1 || version === 2 || version === 3;
    checkTokens(text, supported);
    if (!supported) throw new Error('Версия файла Recorder не поддерживается. Поддерживаются JSON v1, v2 и v3.');
    requireFields(session, version === 3 ? rootFields + ' altModifierPhysicalId' : rootFields, 'сессии');
    const alt = session.altModifierPhysicalId;
    if (version === 3 && alt !== null && (!isPhysicalId(alt) ||
        (alt.startsWith('key.') && !/\.(?!00)[0-7][0-9A-F]$/.test(alt)))) {
      invalid('Некорректный физический код Alt Modifier.');
    }
    if (typeof session.recorderVersion !== 'string' || !session.recorderVersion.trim() ||
        session.gameId !== 'dota2' || typeof session.sessionId !== 'string' ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?![\s\S])/i.test(session.sessionId) ||
        session.layoutRevision !== null || session.keyMapVersion !== 'win32-set1-v1' ||
        !isUtc(session.startedUtc) || (session.endedUtc !== null && !isUtc(session.endedUtc)) ||
        !uint(session.elapsedMs) || !uint(session.activeMs) || !Array.isArray(session.focusGaps) ||
        !Array.isArray(session.keys) || !Array.isArray(session.chords) || !Array.isArray(session.wheel) ||
        session.wheel.length !== 4 || !session.wheel.every(uint)) {
      invalid('Проверьте метаданные и типы полей сессии.');
    }
    const gapMs = validateGaps(session);
    const {remainingDowns, totalDowns, interrupted} = validateKeys(session.keys, version);
    validateChords(session.chords, remainingDowns, alt);
    validateQuality(session, interrupted);
    return summarize(session, gapMs, totalDowns, interrupted);
  }

  return {maxBytes, readSession, compareSessions, keyLabel, keyUsage, meanDifference, meanTenths, sortedHolds};
})();

if (typeof module !== 'undefined') module.exports = RecorderAnalytics;
