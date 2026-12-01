'use strict';

const fs = require('fs');
const vm = require('vm');
const path = require('path');
const [candidatesPath, pendingPath] = process.argv.slice(2);
const localization = path.resolve(__dirname, '..', 'localization');
const load = name => JSON.parse(fs.readFileSync(path.join(localization, name), 'utf8'));
const candidates = JSON.parse(fs.readFileSync(candidatesPath, 'utf8'));
const kana = /[\u3041-\u3096\u30a1-\u30fa]/;
const tables = {
  TRANSLATIONS: load('machine-text.json'),
  GLOSSARY: Object.assign({}, load('glossary.json'), ...Object.values(load('interface.json'))),
  TEXTURES: {},
  SPRITES: {},
};
const text = fs.readFileSync(path.join(__dirname, 'launcher', 'renderer.js'), 'utf8');
const sandbox = { window: {}, require };
vm.runInNewContext(text.replace(/__SEIKEN_(TRANSLATIONS|GLOSSARY|TEXTURES|SPRITES)__/g, (_, key) => JSON.stringify(tables[key])), sandbox);
const translate = sandbox.window.seikenZhText;
const counts = {};
const pending = [];

for (const [original, groups] of candidates) {
  if (!kana.test(original)) continue;
  const result = translate(original);
  for (const group of groups) {
    if (!counts[group]) counts[group] = { total: 0, pending: 0 };
    counts[group].total++;
    if (kana.test(result)) counts[group].pending++;
  }
  if (kana.test(result)) pending.push([original, groups]);
}

fs.writeFileSync(pendingPath, JSON.stringify(pending));
const sorted = Object.entries(counts).sort(([, a], [, b]) => b.pending - a.pending);
console.log(JSON.stringify({ pending: pending.length, byGroup: sorted.slice(0, 12) }));
