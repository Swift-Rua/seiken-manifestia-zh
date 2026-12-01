'use strict';

const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const walk = require('acorn-walk');

const [archive, output] = process.argv.slice(2);
const fd = fs.openSync(archive, 'r');
const prefix = Buffer.alloc(16);
fs.readSync(fd, prefix, 0, prefix.length, 0);
const index = Buffer.alloc(prefix.readUInt32LE(12));
fs.readSync(fd, index, 0, index.length, 16);
const base = 8 + prefix.readUInt32LE(4);
const texts = new Map();
const audit = { javascript: 0, masterTables: 0, images: 0, decodedDialogue: 0, parseErrors: [] };
const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function collect(text, group) {
  if (typeof text !== 'string' || !japanese.test(text) || text.length > 5000) return;
  if (/[\/\\][^\s]*\.(?:js|png|webp|jpg|ttf|plist|mp3)$/i.test(text)) return;
  let groups = texts.get(text);
  if (!groups) texts.set(text, groups = new Set());
  groups.add(group);
}

function collectJson(value, group) {
  if (typeof value === 'string') collect(value, group);
  else if (value && typeof value === 'object') Object.values(value).forEach(field => collectJson(field, group));
}

function decodeAffairDialogue(text) {
  let decoded = '';
  let newline = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) - i % 5;
    if (code === 0x5c || code === 0xff3c) newline = true;
    if (newline) {
      if (code === 0x6e || code === 0xff4e) {
        decoded += '\n';
        newline = false;
      }
    } else if (code !== 0x22) {
      decoded += String.fromCharCode(code);
    }
  }
  return decoded;
}

function inspect(name, item) {
  if (item.files) {
    for (const [child, entry] of Object.entries(item.files)) inspect(name ? `${name}/${child}` : child, entry);
    return;
  }
  if (/^res\/.*\.(png|webp|jpe?g)$/i.test(name)) audit.images++;
  const script = /^(?:main\.js$|js\/(?!cocos2d-html5\/).+\.js$)/.test(name);
  const table = /^res\/json\/master\/.*\.json$/.test(name);
  if ((!script && !table) || item.unpacked || !item.size) return;
  const data = Buffer.alloc(item.size);
  fs.readSync(fd, data, 0, data.length, base + Number(item.offset));
  const source = data.toString();
  const group = name.startsWith('js/Constants/master/') || table ? path.basename(name) : 'interface';
  if (table) {
    audit.masterTables++;
    collectJson(JSON.parse(source), group);
    return;
  }
  audit.javascript++;
  try {
    const parsed = acorn.parse(source, { ecmaVersion: 2022, allowHashBang: true });
    const dialogues = new Set();
    if (/"(?:secretText|secretTextWithoutFrame|directSecretRewardDialog)"/.test(source)) {
      walk.simple(parsed, {
        NewExpression(node) {
          const operation = node.arguments[1]?.value;
          const argument = operation === 'directSecretRewardDialog' ? 2
            : ['secretText', 'secretTextWithoutFrame'].includes(operation) ? 3 : -1;
          const line = node.arguments[argument];
          if (typeof line?.value !== 'string') return;
          collect(decodeAffairDialogue(line.value), group);
          dialogues.add(line.start);
          audit.decodedDialogue++;
        },
      });
    }
    walk.simple(parsed, {
      Literal(node) { if (!dialogues.has(node.start)) collect(node.value, group); },
      TemplateElement(node) { collect(node.value.cooked, group); },
    });
  } catch (error) {
    audit.parseErrors.push(`${name}: ${error.message}`);
  }
}

try {
  inspect('', JSON.parse(index.toString()));
} finally {
  fs.closeSync(fd);
}
const rows = [...texts.entries()].map(([text, groups]) => [text, [...groups]]);
fs.writeFileSync(output, JSON.stringify(rows));
fs.writeFileSync(`${output}.audit.json`, JSON.stringify({ ...audit, strings: rows.length }, null, 2));
console.log(JSON.stringify({ ...audit, strings: rows.length }));
