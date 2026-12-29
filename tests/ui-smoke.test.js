'use strict';
// Headless smoke test: loads engine.js, render.js and ui.js in a VM with a minimal fake DOM + canvas stub,
// runs animation frames in both projections and exercises the v0.2 controls. Catches runtime errors, not visuals.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm');

function makeCtx(calls) {
  const target = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    measureText: () => ({ width: 10 })
  };
  return new Proxy(target, { get(t, k) { if (k in t) return t[k]; return function () { calls[k] = (calls[k] || 0) + 1; }; }, set(t, k, v) { t[k] = v; return true; } });
}
function makeDom(calls) {
  const els = {};
  function el(id) {
    const e = { id, style: { setProperty() {} }, attrs: {}, children: [], hidden: false, value: '', checked: false, disabled: false, textContent: '', innerHTML: '',
      width: 300, height: 150, classList: { toggle() {}, add() {}, remove() {} }, listeners: {},
      setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return this.attrs[k]; },
      appendChild(c) { this.children.push(c); c.parentNode = this; return c; }, remove() {}, focus() {}, click() {},
      querySelector() { return el('q'); }, addEventListener(k, f) { this.listeners[k] = f; }, setPointerCapture() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 600 }), getContext() { return this._ctx || (this._ctx = makeCtx(calls)); },
      toBlob(cb) { cb(null); } };
    Object.defineProperty(e, 'firstChild', { get() { return e.children[0] || el('fc'); } });
    Object.defineProperty(e, 'lastChild', { get() { return e.children[e.children.length - 1] || el('lc'); } });
    return e;
  }
  const defaults = { modeSel: { value: 'cooperative' }, comms: { checked: true }, losTog: { checked: true }, commsRange: { value: '28' },
    seed: { value: '4207' }, viewSel: { value: 'shared' }, expModel: { value: 'v0.2' }, speed: { value: '12' } };
  return {
    els,
    getElementById(id) { if (!els[id]) { els[id] = el(id); Object.assign(els[id], defaults[id] || {}); } return els[id]; },
    createElement: (t) => el(t), addEventListener() {}, body: el('body')
  };
}

test('UI smoke: frames render in iso and map views; v0.2 controls work without errors', () => {
  const calls = {}, document = makeDom(calls), rafs = [];
  const ctx = { document, console, Math, performance: { now: () => 1000 }, devicePixelRatio: 1,
    requestAnimationFrame: (f) => rafs.push(f), setTimeout: () => 0, URL: { createObjectURL: () => '', revokeObjectURL() {} }, Blob: function () {},
    matchMedia: () => ({ matches: false }), addEventListener() {} };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['engine.js', 'render.js', 'ui.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', f), 'utf8'), ctx, { filename: f });
  const $ = (id) => document.getElementById(id);
  let t = 1000;
  const frames = (n) => { for (let k = 0; k < n; k++) { t += 100; ctx.performance.now = () => t; const f = rafs.shift(); assert.ok(f, 'frame scheduled'); f(t); } };
  frames(40);
  assert.ok(calls.ellipse > 0, 'iso view drew sensor ellipses (default projection is Terrain 3D)');
  $('vMap').onclick(); frames(10);
  assert.equal($('vMap').attrs['aria-pressed'], 'true');
  $('vIso').onclick(); frames(10);
  $('commsRange').value = '6'; $('commsRange').oninput(); frames(10);
  assert.match($('commsRangeVal').textContent, /6 cells/);
  $('commsRange').value = '100'; $('commsRange').oninput();
  assert.match($('commsRangeVal').textContent, /unlimited/);
  $('blackoutBtn').onclick(); frames(5);
  $('losTog').checked = false; $('losTog').onchange(); frames(5);
  $('viewSel').value = 'rover'; $('viewSel').onchange(); frames(5);
  $('stepBtn').onclick();
  assert.match($('sparkLegend').textContent, /Coverage vs time/);
});
