'use strict';

const fs = process.versions.electron ? require('original-fs') : require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { pipeline } = require('stream');
const { promisify } = require('util');

const pipe = promisify(pipeline);
const originalHash = '11919957c3dddb0a3c6c6378252c3728a5e8f18dcb68a3e5bad1704c92f8a3e9';
const scriptFiles = ['patch.js', 'scenarios.json', 'interface.json', 'draw-glyphs.ps1', 'renderer.js',
  'machine-text.json', 'glossary.json', 'texture-text.json', 'artwork.json'];
const archivePath = path.join('resources', 'app.asar');
const interfaceStrings = require('./interface.json');
const scenarios = require('./scenarios.json');
const machineText = require('./machine-text.json');
const glossary = require('./glossary.json');
const textureText = require('./texture-text.json');
const artworkManifest = require('./artwork.json');
const weaponPlist = 'res/texture/zh-roster-weapons.plist';
const weaponTexture = 'res/texture/zh-roster-weapons.webp';

function replaceRequired(source, original, replacement, file) {
  if (!source.includes(original)) throw new Error(`Patch location not found in ${file}`);
  return source.replace(original, replacement);
}

async function digest(file) {
  const hash = crypto.createHash('sha256');
  await pipe(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

function copyRuntime(source, target, relative = '') {
  fs.mkdirSync(target, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    const name = path.join(relative, entry.name);
    if (name === archivePath || name.startsWith(`${archivePath}.seiken-zh.`)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      copyRuntime(from, to, name);
    } else if (entry.isFile()) {
      try {
        fs.linkSync(from, to);
      } catch (error) {
        if (!['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EMLINK'].includes(error.code)) throw error;
        fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
      }
    } else {
      throw new Error(`Unsupported game entry: ${name}`);
    }
  }
}

function translateLiterals(source, entries, file) {
  for (const [original, translated] of Object.entries(entries)) {
    const quoted = JSON.stringify(original);
    const single = `'${quoted.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'")}'`;
    if (!source.includes(quoted) && !source.includes(single)) {
      throw new Error(`No matching interface string in ${file}: ${quoted}`);
    }
    source = source.split(quoted).join(JSON.stringify(translated));
    source = source.split(single).join(JSON.stringify(translated));
  }
  return source;
}

function translateScenarios(source) {
  const primitive = String.raw`(?:null|"(?:\\.|[^"\\])*")`;
  const command = new RegExp(String.raw`new b\((\d+,"(?:textByMultiplePersons|text|directRewardDialog)"(?:,${primitive}){4})\)`, 'g');
  const found = new Set();
  const translated = source.split(/(?="\w+": new a\()/).map(section => {
    const match = /^"(\w+)": new a\(/.exec(section);
    const scene = match && match[1];
    if (!Object.prototype.hasOwnProperty.call(scenarios, scene)) return section;
    return section.replace(command, (call, argumentsText) => {
      const args = JSON.parse(`[${argumentsText}]`);
      const [id, operation] = args;
      const translation = scenarios[scene][id];
      if (!translation) return call;
      const textIndex = operation === 'textByMultiplePersons' ? 4 : args[3] === null ? 2 : 3;
      if (typeof args[textIndex] !== 'string') throw new Error(`Missing dialogue text: ${scene}/${id}`);
      if (Array.isArray(translation)) args[2] = translation[0];
      args[textIndex] = Array.isArray(translation) ? translation[1] : translation;
      found.add(`${scene}/${id}`);
      return `new b(${args.map(value => JSON.stringify(value)).join(',')})`;
    });
  }).join('');
  for (const [scene, lines] of Object.entries(scenarios)) {
    for (const id of Object.keys(lines)) {
      if (!found.has(`${scene}/${id}`)) throw new Error(`Missing dialogue command: ${scene}/${id}`);
    }
  }
  return translated;
}

function addGlyphs(fnt, png, characters, folder, name) {
  const font = /size=(\d+)/.exec(fnt);
  const layout = /lineHeight=(\d+) base=(\d+) scaleW=(\d+) scaleH=(\d+) pages=1/.exec(fnt);
  if (!font || !layout) throw new Error(`Unsupported bitmap font: ${name}`);
  const size = Number(font[1]);
  const [cellHeight, , oldWidth, oldHeight] = layout.slice(1).map(Number);
  const cellWidth = size + 4;
  const existing = new Set();
  let top = 0;
  for (const row of fnt.matchAll(/^char id=(\d+)\s+x=\d+\s+y=(\d+)\s+width=\d+\s+height=(\d+)/gm)) {
    existing.add(Number(row[1]));
    top = Math.max(top, Number(row[2]) + Number(row[3]));
  }
  const ids = characters.filter(id => !existing.has(id));
  if (!ids.length) return { fnt, png };

  let width = oldWidth;
  while (top + 2 + Math.ceil(ids.length / Math.floor(width / cellWidth)) * cellHeight > 4096 && width < 4096) width *= 2;
  const columns = Math.floor(width / cellWidth);
  const glyphs = ids.map((id, i) => ({ id, x: (i % columns) * cellWidth, y: top + 2 + Math.floor(i / columns) * cellHeight }));
  let height = oldHeight;
  while (height < glyphs[glyphs.length - 1].y + cellHeight) height *= 2;
  if (height > 4096) throw new Error(`Bitmap font exceeds texture limit: ${name}`);
  const source = path.join(folder, `${name}.png`);
  const output = path.join(folder, `${name}-zh.png`);
  const manifest = path.join(folder, `${name}.json`);
  fs.writeFileSync(source, png);
  fs.writeFileSync(manifest, JSON.stringify({ source, output, size, width, height, glyphs, cellWidth, cellHeight }));
  const rendering = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'draw-glyphs.ps1'), manifest,
  ], { windowsHide: true, encoding: 'utf8' });
  if (rendering.error) throw rendering.error;
  if (rendering.status !== 0) throw new Error(`Could not render ${name}: ${rendering.stderr || rendering.stdout}`);

  const lines = glyphs.map(({ id, x, y }) =>
    `char id=${id} x=${x} y=${y} width=${cellWidth} height=${cellHeight} xoffset=-2 yoffset=0 xadvance=${size} page=0 chnl=0`);
  fnt = fnt.replace(/scaleW=\d+ scaleH=\d+/, `scaleW=${width} scaleH=${height}`);
  fnt = fnt.replace(/chars count=(\d+)/, (_, count) => `chars count=${Number(count) + glyphs.length}`);
  const beforeKerning = /^(kernings count=)/m;
  fnt = beforeKerning.test(fnt) ? fnt.replace(beforeKerning, `${lines.join('\r\n')}\r\n$1`) : `${fnt.trimEnd()}\r\n${lines.join('\r\n')}\r\n`;
  return { fnt, png: fs.readFileSync(output) };
}

function makeHeader(tree) {
  const json = Buffer.from(JSON.stringify(tree));
  const padded = Math.ceil(json.length / 4) * 4;
  const header = Buffer.alloc(16 + padded);
  header.writeUInt32LE(4, 0);
  header.writeUInt32LE(8 + padded, 4);
  header.writeUInt32LE(4 + padded, 8);
  header.writeUInt32LE(json.length, 12);
  json.copy(header, 16);
  return header;
}

function archiveIndex(fd) {
  const prefix = Buffer.alloc(16);
  fs.readSync(fd, prefix, 0, prefix.length, 0);
  const json = Buffer.alloc(prefix.readUInt32LE(12));
  fs.readSync(fd, json, 0, json.length, 16);
  return { tree: JSON.parse(json.toString()), dataOffset: 8 + prefix.readUInt32LE(4) };
}

function artworkRanges(artwork) {
  if (!artwork) return [];
  const fd = fs.openSync(artwork, 'r');
  try {
    const { tree, dataOffset } = archiveIndex(fd);
    const size = fs.fstatSync(fd).size;
    return artworkManifest.files.map(file => {
      const item = file.split('/').reduce((dir, name) => dir && dir.files && dir.files[name], tree);
      const start = item && dataOffset + Number(item.offset);
      if (!item || item.unpacked || !Number.isSafeInteger(start) || start < dataOffset ||
          !Number.isSafeInteger(item.size) || item.size < 1 || start + item.size > size) {
        throw new Error(`Invalid artwork archive entry: ${file}`);
      }
      return { file, start, size: item.size };
    });
  } finally {
    fs.closeSync(fd);
  }
}

function activeTextureMarks(artwork) {
  if (!artwork) return textureText;
  const marks = { ...textureText };
  for (const [file, areas] of Object.entries(artworkManifest.suppressed)) {
    if (!marks[file]) continue;
    const suppressed = new Set(areas.map(area => JSON.stringify(area)));
    marks[file] = marks[file].filter(mark => !suppressed.has(JSON.stringify([mark.frame || null, mark.area])));
    if (!marks[file].length) delete marks[file];
  }
  return marks;
}

async function buildArchive(source, destination, fontWork, artwork) {
  const ranges = artworkRanges(artwork);
  const fd = fs.openSync(source, 'r');
  let originalDataOffset;
  let tree;
  const additions = new Map();
  const hasWeaponAtlas = artwork && artworkManifest.files.includes(weaponPlist) &&
    artworkManifest.files.includes(weaponTexture);
  try {
    ({ tree, dataOffset: originalDataOffset } = archiveIndex(fd));
    let nextOffset = fs.fstatSync(fd).size - originalDataOffset;
    const entry = file => file.split('/').reduce((dir, name) => dir.files[name], tree);
    const read = file => {
      if (additions.has(file)) return additions.get(file);
      const item = entry(file);
      const contents = Buffer.alloc(item.size);
      fs.readSync(fd, contents, 0, contents.length, originalDataOffset + Number(item.offset));
      return contents;
    };
    const replace = (file, value) => additions.set(file, Buffer.from(value));
    const reserve = (file, size) => {
      const parts = file.split('/');
      const name = parts.pop();
      const parent = parts.reduce((dir, part) => dir.files[part] || (dir.files[part] = { files: {} }), tree);
      const item = parent.files[name] || (parent.files[name] = {});
      if (item.integrity || item.unpacked) throw new Error(`Unsupported archive entry: ${file}`);
      item.offset = String(nextOffset);
      item.size = size;
      nextOffset += size;
    };

    for (const [file, entries] of Object.entries(interfaceStrings)) {
      if (file === 'main.js') continue;
      replace(file, translateLiterals(read(file).toString(), entries, file));
    }
    const scenarioFile = 'js/Constants/master/scenarioInfo.js';
    replace(scenarioFile, translateScenarios(read(scenarioFile).toString()));

    const reviewed = Object.assign({}, glossary, ...Object.values(interfaceStrings));
    const renderer = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
    const marks = activeTextureMarks(artwork);
    replace('seiken-zh.js', renderer.replace(/__SEIKEN_(TRANSLATIONS|GLOSSARY|TEXTURES)__/g, (_, name) =>
      JSON.stringify({ TRANSLATIONS: machineText, GLOSSARY: reviewed, TEXTURES: marks }[name])));

    const rendererHooks = [
      ['loadfile.js', '"js/Game.js",', '"seiken-zh.js",\r\n\t"js/Game.js",'],
      ['js/cocos2d-html5/CCBoot.js', 'if (!_urlRegExp.test(url)) {\r\n                    cc.loader.cache[url] = img;',
        'if (window.seikenZhTexture) img = window.seikenZhTexture(url, img);\r\n                if (!_urlRegExp.test(url)) {\r\n                    cc.loader.cache[url] = img;'],
      ['js/cocos2d-html5/cocos2d/labels/CCLabelBMFont.js', 'this._setString(newString, needUpdateLabel);',
        'this._setString(window.seikenZhText ? window.seikenZhText(newString) : newString, needUpdateLabel);'],
      ['js/cocos2d-html5/cocos2d/core/labelttf/CCLabelTTF.js', 'this._string = this._originalText;',
        'this._string = window.seikenZhText ? window.seikenZhText(this._originalText) : this._originalText;'],
    ];
    for (const [file, anchor, insertion] of rendererHooks) {
      const source = read(file).toString();
      const usesCrLf = source.includes('\r\n');
      const lineEndings = value => usesCrLf ? value : value.replace(/\r\n/g, '\n');
      replace(file, replaceRequired(source, lineEndings(anchor), lineEndings(insertion), file));
    }

    const help = 'js/View/HomeScene/HomeHelpLayer.js';
    const pageCheck = "if (text != null && text.indexOf('[page]') > -1) {";
    replace(help, replaceRequired(read(help).toString(), pageCheck,
      `if (window.seikenZhText) text = window.seikenZhText(text);\n    ${pageCheck}`, help));

    const labelFunctions = 'js/View/Common/GameFunction.js';
    const coloredLabel = 'createLabelBMFontWithParseCommandTag: function(text, fntFileKey, alignment, position){';
    replace(labelFunctions, replaceRequired(read(labelFunctions).toString(), coloredLabel,
      `${coloredLabel}\n    if (window.seikenZhText) text = window.seikenZhText(text);`, labelFunctions));

    if (hasWeaponAtlas) {
      const loader = 'utils.loadResourcesWithFileCheckRecovery(df.res.rosterPaths, function(){}, function(err, results) {';
      const paths = `df.res.rosterPaths.concat(${JSON.stringify([weaponPlist, weaponTexture])})`;
      const method = '  createLabelBMFontWithParseCommandTag: function';
      const weaponMethod = [
        '  createChineseWeaponName: function(imageKey, position) {',
        '    var sprite = this.createSprite(df.GameSprite, imageKey, position);',
        '    var resource = df.img[imageKey];',
        `    var plist = ${JSON.stringify(weaponPlist)};`,
        `    var texture = ${JSON.stringify(weaponTexture)};`,
        '    if (!sprite || !resource || !cc.loader.getRes(plist) || !cc.loader.getRes(texture)) return sprite;',
        '    var cache = cc.spriteFrameCache;',
        '    var frameName = "zh-" + resource.frameName;',
        '    var frame = cache.getSpriteFrame(frameName);',
        '    if (!frame) {',
        '      cache.addSpriteFrames(plist, texture);',
        '      frame = cache.getSpriteFrame(frameName);',
        '    }',
        '    if (frame) sprite.setSpriteFrame(frame);',
        '    return sprite;',
        '  },',
        '',
      ].join('\r\n');
      const functions = replaceRequired(read(labelFunctions).toString(), loader,
        loader.replace('df.res.rosterPaths', paths), labelFunctions);
      replace(labelFunctions, replaceRequired(functions, method, `${weaponMethod}\r\n${method}`, labelFunctions));

      const roster = 'js/View/HomeScene/HomeRosterLayer.js';
      const rosterLoad = 'execLoadResources(df.res.rosterPaths,function(){';
      const rosterSource = read(roster).toString();
      if (!rosterSource.includes(rosterLoad)) throw new Error(`Patch location not found in ${roster}`);
      replace(roster, replaceRequired(rosterSource.split(rosterLoad).join(`execLoadResources(${paths},function(){`),
        'localSprite.createSprite(df.GameSprite, data.info.image.rosterWeaponNameImageKey,',
        'localSprite.createChineseWeaponName(data.info.image.rosterWeaponNameImageKey,', roster));

      const unit = 'js/View/HomeScene/HomeUnitLayer.js';
      replace(unit, replaceRequired(read(unit).toString(),
        'consoleSprite.createSprite(df.GameSprite, info.image.rosterWeaponNameImageKey,',
        'consoleSprite.createChineseWeaponName(info.image.rosterWeaponNameImageKey,', unit));
    }

    const messages = 'js/View/Common/GameLayer.js';
    const messageSource = read(messages).toString().replace(/function\(speakerName, text, imageKey, position(?:, useColor)?\) \{/g,
      signature => `${signature}\n    if (window.seikenZhText) text = window.seikenZhText(text);`);
    replace(messages, messageSource);

    const affair = 'js/Controller/AffairScene/AffairScenarioController.js';
    const decodedDialogue = 'this.homeScenarioLayer.createTextWithoutFrame(speakerNameOrKey, decodeText(text), windowAdminNumber);';
    replace(affair, replaceRequired(read(affair).toString(), decodedDialogue,
      `var decoded = decodeText(text);\n    this.homeScenarioLayer.createTextWithoutFrame(speakerNameOrKey, window.seikenZhText ? window.seikenZhText(decoded) : decoded, windowAdminNumber);`, affair));

    const home = 'js/Controller/HomeScene/HomeScenarioController.js';
    const decodedHomeDialogue = 'this.homeScenarioLayer.createText(unitKey, decodeText(text), faceKey, voiceKey);';
    const decodedHomeReward = 'return this.executeDirectRewardDialogCommand(decodeText(dialogMessage));';
    const homeSource = replaceRequired(read(home).toString(), decodedHomeDialogue,
      `var decoded = decodeText(text);\n    this.homeScenarioLayer.createText(unitKey, window.seikenZhText ? window.seikenZhText(decoded) : decoded, faceKey, voiceKey);`, home);
    replace(home, replaceRequired(homeSource, decodedHomeReward,
      `var decoded = decodeText(dialogMessage);\n    return this.executeDirectRewardDialogCommand(window.seikenZhText ? window.seikenZhText(decoded) : decoded);`, home));

    const html = 'index.html';
    replace(html, replaceRequired(read(html).toString(), '<title>政剣マニフェスティア</title>',
      '<title>政剑宣言 · 简体中文</title>', html));

    const main = translateLiterals(read('main.js').toString(), interfaceStrings['main.js'], 'main.js');
    const launchHook = `const isolated = process.env.SEIKEN_ZH_ISOLATED_SAVE;\nif (isolated) {\n  fs.mkdirSync(isolated, { recursive: true });\n  app.setPath('userData', isolated);\n}\n`;
    const anchor = "const store = require('electron-store');";
    if (!main.includes(anchor)) throw new Error('Cannot locate the save profile initializer.');
    replace('main.js', main.replace(anchor, launchHook + anchor));

    const displayText = Object.values(machineText).concat(Object.values(reviewed),
      Object.values(scenarios).flatMap(entries => Object.values(entries).flat()));
    const characters = [...new Set([...displayText.join('')]
      .map(character => character.codePointAt(0)).filter(id => id > 127 && id <= 65535))].sort((a, b) => a - b);
    for (const size of [14, 18, 24, '38-navy', '40-special']) {
      const name = `fonts-mgenplus2p-${size}`;
      const fontPath = `res/fontbm/${name}`;
      const result = addGlyphs(read(`${fontPath}.fnt`).toString(), read(`${fontPath}.png`), characters, fontWork, name);
      replace(`${fontPath}.fnt`, result.fnt);
      replace(`${fontPath}.png`, result.png);
    }
    for (const [file, contents] of additions) reserve(file, contents.length);
    for (const range of ranges) reserve(range.file, range.size);
  } finally {
    fs.closeSync(fd);
  }
  fs.writeFileSync(destination, makeHeader(tree), { flag: 'wx' });
  await pipe(fs.createReadStream(source, { start: originalDataOffset }), fs.createWriteStream(destination, { flags: 'a' }));
  for (const contents of additions.values()) fs.appendFileSync(destination, contents);
  for (const { start, size } of ranges) {
    await pipe(fs.createReadStream(artwork, { start, end: start + size - 1 }),
      fs.createWriteStream(destination, { flags: 'a' }));
  }
}

async function prepare(gamePath, cachePath) {
  const current = path.join(gamePath, archivePath);
  const actualHash = await digest(current);
  let original = current;
  let artwork;
  let artworkMode = 'built-in overlays';
  if (actualHash !== originalHash) {
    if (actualHash !== artworkManifest.sourceSha256) {
      throw new Error(`Unsupported app.asar SHA-256: ${actualHash}. Use the Steam Windows 1.2.1 build (7941201) or the matching downloaded patch.`);
    }
    original = `${current}.seiken-zh.original`;
    if (!fs.existsSync(original) || await digest(original) !== originalHash) {
      throw new Error('The downloaded patch’s original app.asar backup is missing or invalid.');
    }
    artwork = current;
    artworkMode = 'matching downloaded patch in Steam';
  }
  const localArtwork = path.join(__dirname, 'artwork', `downloaded-art-${artworkManifest.artworkSha256.slice(0, 16)}.asar`);
  if (fs.existsSync(localArtwork)) {
    if (await digest(localArtwork) !== artworkManifest.artworkSha256) throw new Error(`Invalid local artwork: ${localArtwork}`);
    artwork = localArtwork;
    artworkMode = 'project artwork';
  }
  const key = crypto.createHash('sha256').update(gamePath.toLowerCase()).update(originalHash)
    .update(artwork ? artworkManifest.artworkSha256 : 'built-in');
  for (const file of scriptFiles) key.update(fs.readFileSync(path.join(__dirname, file)));
  const target = path.join(cachePath, key.digest('hex').slice(0, 20));
  const result = { path: target, artworkMode };
  if (fs.existsSync(path.join(target, 'ready'))) return result;

  fs.mkdirSync(cachePath, { recursive: true });
  const work = fs.mkdtempSync(path.join(cachePath, 'building-'));
  try {
    const game = path.join(work, 'game');
    const fonts = path.join(work, 'fonts');
    fs.mkdirSync(fonts);
    copyRuntime(gamePath, game);
    await buildArchive(original, path.join(game, archivePath), fonts, artwork);
    fs.writeFileSync(path.join(game, 'ready'), originalHash);
    try {
      fs.renameSync(game, target);
    } catch (error) {
      if (!fs.existsSync(path.join(target, 'ready'))) throw error;
    }
    return result;
  } finally {
    if (fs.existsSync(work)) {
      // The bundled Electron uses Node 12, which predates fs.rmSync.
      fs.rmdirSync(work, { recursive: true });
    }
  }
}

const [, , gamePath, cachePath, resultPath] = process.argv;
prepare(gamePath, cachePath).then(result => {
  fs.writeFileSync(resultPath, JSON.stringify(result));
}).catch(error => {
  fs.writeFileSync(resultPath, JSON.stringify({ error: error.message }));
  process.exitCode = 1;
});
