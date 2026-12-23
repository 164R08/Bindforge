// Keep the existing capture spelling for new assignments. Imported values are kept verbatim.
function normalizeKeyCode(key) {
 const code = key?.toUpperCase() ?? '';
 if (code === 'PGUP') return 'PAGEUP';
 if (code === 'PGDN') return 'PAGEDOWN';
 return code;
}

if (typeof module !== 'undefined') module.exports = {normalizeKeyCode};

const browserKeyCodes = {
 Space:'SPACE', Backquote:'`', ArrowUp:'UPARROW', ArrowDown:'DOWNARROW',
 ArrowLeft:'LEFTARROW', ArrowRight:'RIGHTARROW', Backslash:'\\',
 Minus:'-', Equal:'=', BracketLeft:'[', BracketRight:']',
 Semicolon:';', Quote:"'", Comma:',', Period:'.', Slash:'/'
};

function capturedKeyCode(code) {
 return normalizeKeyCode(browserKeyCodes[code] ?? code.replace(/^(Key|Digit)/,''));
}

const KEY_ROWS=[
 [{id:'ESCAPE',label:'ESC'},{gap:.45},{id:'F1',label:'F1'},{id:'F2',label:'F2'},{id:'F3',label:'F3'},{id:'F4',label:'F4'},{id:'F5',label:'F5'},{id:'F6',label:'F6'},{id:'F7',label:'F7'},{id:'F8',label:'F8'},{id:'F9',label:'F9'},{id:'F10',label:'F10'},{id:'F11',label:'F11'},{id:'F12',label:'F12'},{id:'PRTSC',label:'PRT'},{id:'DEL',label:'DEL'},{id:'LIGHT',label:'☼'}],
 [{id:'`',label:'`'},{id:'1',label:'1'},{id:'2',label:'2'},{id:'3',label:'3'},{id:'4',label:'4'},{id:'5',label:'5'},{id:'6',label:'6'},{id:'7',label:'7'},{id:'8',label:'8'},{id:'9',label:'9'},{id:'0',label:'0'},{id:'-',label:'-'},{id:'=',label:'='},{id:'BACKSPACE',label:'⌫',w:2},{gap:.45},{id:'PGUP',label:'PGUP'}],
 [{id:'TAB',label:'TAB',w:1.5},{id:'Q',label:'Q'},{id:'W',label:'W'},{id:'E',label:'E'},{id:'R',label:'R'},{id:'T',label:'T'},{id:'Y',label:'Y'},{id:'U',label:'U'},{id:'I',label:'I'},{id:'O',label:'O'},{id:'P',label:'P'},{id:'[',label:'['},{id:']',label:']'},{id:'\\',label:'\\',w:1.5},{gap:.45},{id:'PGDN',label:'PGDN'}],
 [{id:'CAPSLOCK',label:'CAPS',w:1.75},{id:'A',label:'A'},{id:'S',label:'S'},{id:'D',label:'D'},{id:'F',label:'F'},{id:'G',label:'G'},{id:'H',label:'H'},{id:'J',label:'J'},{id:'K',label:'K'},{id:'L',label:'L'},{id:';',label:';'},{id:"'",label:"'"},{id:'ENTER',label:'ENTER',w:2.25},{gap:.45},{id:'HOME',label:'HOME'}],
 [{id:'LSHIFT',label:'SHIFT',w:2.25},{id:'Z',label:'Z'},{id:'X',label:'X'},{id:'C',label:'C'},{id:'V',label:'V'},{id:'B',label:'B'},{id:'N',label:'N'},{id:'M',label:'M'},{id:',',label:','},{id:'.',label:'.'},{id:'/',label:'/'},{id:'RSHIFT',label:'SHIFT',w:2.75},{gap:.45},{id:'UPARROW',label:'↑'},{id:'END',label:'END'}],
 [{id:'LCTRL',label:'CTRL',w:1.25},{id:'LWIN',label:'WIN',w:1.25},{id:'LALT',label:'ALT',w:1.25},{id:'SPACE',label:'SPACE',w:6.25},{id:'RALT',label:'ALT',w:1.25},{id:'FN',label:'FN',w:1},{id:'RCTRL',label:'CTRL',w:1.25},{gap:.45},{id:'LEFTARROW',label:'←'},{id:'DOWNARROW',label:'↓'},{id:'RIGHTARROW',label:'→'}]
];
