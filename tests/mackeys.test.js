'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const K = require('../server/keys');
const load = () => import(pathToFileURL(path.join(__dirname, '..', 'ui', 'src', 'mackeys.mjs')).href);
const down = (code) => ({ type: 'keydown', code });
const up = (code) => ({ type: 'keyup', code });
const flat = (list) => list.flatMap((x) => (x || []).map((k) => `${k.down ? '+' : '-'}${k.code}`));

test('mac keys: Ctrl is Command, the Windows key is Control, everything else passes', async () => {
  const { macTranslator } = await load();
  const k = macTranslator({ german: true, now: () => 1000 });
  assert.deepStrictEqual(flat([k(down('ControlLeft'))]), ['+MetaLeft']);
  assert.strictEqual(k(down('KeyC')), null);
  assert.deepStrictEqual(flat([k(up('ControlLeft'))]), ['-MetaLeft']);
  assert.deepStrictEqual(flat([k(down('MetaLeft')), k(up('MetaLeft'))]), ['+ControlLeft', '-ControlLeft']);
  assert.strictEqual(k(down('ControlRight')), null);
});

test('mac keys: AltGr on a German keyboard – the Ctrl Windows adds is taken back, the characters move', async () => {
  const { macTranslator, keysymOf } = await load();
  let t = 1000;
  const k = macTranslator({ german: true, now: () => t });
  const out = [k(down('ControlLeft'))]; t += 2; out.push(k(down('AltRight')), k(down('KeyQ')), k(up('KeyQ')), k(up('ControlLeft')), k(up('AltRight')));
  assert.deepStrictEqual(flat(out), ['+MetaLeft', '-MetaLeft', '+AltRight', '+KeyL', '-KeyL', '-AltRight']);
  assert.deepStrictEqual(flat([k(down('AltRight')), k(down('Minus')), k(up('Minus')), k(up('AltRight'))]), ['+AltRight', '+ShiftLeft', '+Digit7', '-Digit7', '-ShiftLeft', '-AltRight']);
  // a Ctrl held long before AltGr stays
  k(down('ControlLeft')); t += 500;
  assert.deepStrictEqual(flat([k(down('AltRight'))]), ['+AltRight']);
  const us = macTranslator({ german: false });
  assert.strictEqual(us(down('AltRight')), null);
  assert.strictEqual(keysymOf('KeyL'), 108);
});

test('typed text in a German macOS: the AltGr characters use the Mac keys', () => {
  assert.deepStrictEqual(K.textToKeys('a@[\\', 'de-mac'), [['a'], ['alt_r', 'l'], ['alt_r', '5'], ['alt_r', 'shift', '7']]);
  assert.deepStrictEqual(K.textToKeys('A@', 'de'), [['shift', 'a'], ['alt_r', 'q']]);
  assert.deepStrictEqual(K.textToKeys('A', 'us'), [['shift', 'a']]);
});
