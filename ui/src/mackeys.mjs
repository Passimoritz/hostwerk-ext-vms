/*
 * A PC keyboard in front of macOS: the shortcuts a Windows user types work as the Mac's shortcuts.
 *   - Ctrl and the Windows key change places: Ctrl+C / V / X / A / Z / S / F / W … arrive as Command+…
 *   - with a German keyboard the AltGr characters go to where macOS has them (AltGr+Q → Option+L = "@" …)
 * Right Ctrl stays what it is: it gives the keyboard back to this PC.
 *
 *   const keys = macTranslator({ german: true });
 *   const out = keys(event);   // null → pass the event on unchanged; otherwise [{ code, down }] to send instead
 */
const SWAP = { ControlLeft: 'MetaLeft', MetaLeft: 'ControlLeft', MetaRight: 'ControlLeft', OSLeft: 'ControlLeft', OSRight: 'ControlLeft' };

/** Key a German PC keyboard produces the character with (together with AltGr) → the Mac's key (together with Option). */
const ALTGR = {
  KeyQ: { code: 'KeyL' }, // @
  Digit8: { code: 'Digit5' }, // [
  Digit9: { code: 'Digit6' }, // ]
  Digit7: { code: 'Digit8' }, // {
  Digit0: { code: 'Digit9' }, // }
  IntlBackslash: { code: 'Digit7' }, // |
  Minus: { code: 'Digit7', shift: true }, // backslash
  BracketRight: { code: 'KeyN' }, // ~
};

export function macTranslator({ german = false, now = () => Date.now() } = {}) {
  let altGr = false;
  let ctrlAt = 0; // when the left Ctrl went down: Windows sends one just before AltGr
  let fakeCtrl = false;
  const mapped = new Map(); // PC key held → what was sent for it, so the key-up matches
  return (e) => {
    const down = e.type === 'keydown';
    const code = e.code;
    if (german && code === 'AltRight') {
      altGr = down;
      const out = [];
      if (down && ctrlAt && now() - ctrlAt < 60) { out.push({ code: 'MetaLeft', down: false }); fakeCtrl = true; ctrlAt = 0; } // that Ctrl was AltGr's own
      out.push({ code: 'AltRight', down });
      return out;
    }
    if (code === 'ControlLeft' && !down && fakeCtrl) { fakeCtrl = false; return []; }
    if (code === 'ControlLeft' && altGr) return []; // repeats while AltGr is held
    if (SWAP[code]) {
      if (code === 'ControlLeft') ctrlAt = down ? now() : 0;
      return [{ code: SWAP[code], down }];
    }
    ctrlAt = 0;
    if (down && altGr && ALTGR[code]) {
      const m = ALTGR[code];
      mapped.set(code, m);
      return [...(m.shift ? [{ code: 'ShiftLeft', down: true }] : []), { code: m.code, down: true }];
    }
    if (!down && mapped.has(code)) {
      const m = mapped.get(code);
      mapped.delete(code);
      return [{ code: m.code, down: false }, ...(m.shift ? [{ code: 'ShiftLeft', down: false }] : [])];
    }
    return null;
  };
}

/** X11 keysym for a key noVNC is asked to send (QEMU uses the key's position; the keysym is the fallback). */
export function keysymOf(code) {
  const named = { MetaLeft: 0xffeb, ControlLeft: 0xffe3, AltRight: 0xffea, ShiftLeft: 0xffe1 };
  if (named[code]) return named[code];
  const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(code);
  if (m) return (m[1] ? m[1].toLowerCase() : m[2]).charCodeAt(0);
  return 0x20;
}
