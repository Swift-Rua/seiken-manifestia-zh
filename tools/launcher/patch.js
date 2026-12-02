'use strict';

const fs = process.versions.electron ? require('original-fs') : require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { pipeline } = require('stream');
const { promisify } = require('util');

const pipe = promisify(pipeline);
const originalHash = '11919957c3dddb0a3c6c6378252c3728a5e8f18dcb68a3e5bad1704c92f8a3e9';
const project = path.resolve(__dirname, '..', '..');
const localization = path.join(project, 'localization');
const generatedArt = require('../../localization/generated-art.json');
const homeRecruitmentArt = path.join('generated-art', 'home-recruitment.png');
const scriptFiles = [
  ...['patch.js', 'draw-glyphs.ps1', 'renderer.js'].map(file => path.join(__dirname, file)),
  ...['scenarios.json', 'interface.json', 'machine-text.json', 'glossary.json', 'texture-text.json', 'artwork.json',
    'generated-art.json', homeRecruitmentArt, ...Object.values(generatedArt).flat().map(sprite => path.join('generated-art', sprite.file))]
    .map(file => path.join(localization, file)),
];
const archivePath = path.join('resources', 'app.asar');
const installRecord = 'seiken-zh-project.json';
const interfaceStrings = require('../../localization/interface.json');
const scenarios = require('../../localization/scenarios.json');
const machineText = require('../../localization/machine-text.json');
const glossary = require('../../localization/glossary.json');
const textureText = require('../../localization/texture-text.json');
const artworkManifest = require('../../localization/artwork.json');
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
  if (fs.readSync(fd, prefix, 0, prefix.length, 0) !== prefix.length) throw new Error('Invalid ASAR header');
  const dataOffset = 8 + prefix.readUInt32LE(4);
  const size = prefix.readUInt32LE(12);
  if (size < 2 || size > 16 * 1024 * 1024 || size + 16 > dataOffset || dataOffset > fs.fstatSync(fd).size) {
    throw new Error('Invalid ASAR header size');
  }
  const json = Buffer.alloc(size);
  if (fs.readSync(fd, json, 0, size, 16) !== size) throw new Error('Truncated ASAR header');
  return { tree: JSON.parse(json.toString()), dataOffset };
}

function installedBuild(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const { tree, dataOffset } = archiveIndex(fd);
    const item = tree.files[installRecord];
    if (!item || item.unpacked) return null;
    const size = fs.fstatSync(fd).size;
    const offset = Number(item.offset);
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(item.size) || item.size < 1 ||
        item.size > 16 * 1024 * 1024 || offset + dataOffset + item.size > size) return null;
    const contents = Buffer.alloc(item.size);
    if (fs.readSync(fd, contents, 0, item.size, dataOffset + offset) !== item.size) return null;
    const record = JSON.parse(contents.toString());
    if (record.base !== originalHash || typeof record.index !== 'string' ||
        !/^[a-f0-9]{64}$/.test(record.revision) ||
        (record.artwork !== null && !/^[a-f0-9]{64}$/.test(record.artwork)) ||
        !Number.isSafeInteger(record.size) || record.size < 1 || record.size > offset) return null;
    return { ...record, dataOffset };
  } catch (error) {
    if (!(error instanceof SyntaxError) && !/ASAR header/.test(error.message)) throw error;
    return null;
  } finally {
    fs.closeSync(fd);
  }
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

function generatedTextures() {
  return Object.fromEntries(Object.entries(generatedArt).map(([atlas, sprites]) => [atlas, sprites.map(({ file, frame }) => {
    const data = fs.readFileSync(path.join(localization, 'generated-art', file));
    const [, , width, height] = frame;
    if (data.length < 24 || data.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
        data.readUInt32BE(16) !== width || data.readUInt32BE(20) !== height) {
      throw new Error(`The localized PNG does not match its sprite frame: ${file}`);
    }
    return { frame, source: `data:image/png;base64,${data.toString('base64')}` };
  })]));
}

function patchLocalization(read, replace, fontWork, artwork) {
  const hasWeaponAtlas = artwork && artworkManifest.files.includes(weaponPlist) &&
    artworkManifest.files.includes(weaponTexture);
  for (const [file, entries] of Object.entries(interfaceStrings)) {
    if (file === 'main.js') continue;
    replace(file, translateLiterals(read(file).toString(), entries, file));
  }

  const scoutTexture = 'res/texture/seiken-zh-home-recruitment.png';
  replace(scoutTexture, fs.readFileSync(path.join(localization, homeRecruitmentArt)));
  const homeMenu = 'js/View/HomeScene/HomeCallMenuLayer.js';
  const menuText = 'stringSprite.scale = 1 / circleScale;';
  replace(homeMenu, replaceRequired(read(homeMenu).toString(), menuText, `${menuText}
    if (stringImageKey === 'hmIfUtilScout') {
      cc.textureCache.addImage(${JSON.stringify(scoutTexture)}, function (texture) {
        if (!(texture instanceof cc.Texture2D) || !cc.sys.isObjectValid(stringSprite)) return;
        stringSprite.setSpriteFrame(new cc.SpriteFrame(texture, cc.rect(0, 0, 114, 92), false, cc.p(0, 0), cc.size(114, 92)));
      });
    }`, homeMenu));

  const scenarioFile = 'js/Constants/master/scenarioInfo.js';
  replace(scenarioFile, translateScenarios(read(scenarioFile).toString()));

  const reviewed = Object.assign({}, glossary, ...Object.values(interfaceStrings));
  const renderer = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
  const rendererData = { TRANSLATIONS: machineText, GLOSSARY: reviewed, TEXTURES: activeTextureMarks(artwork),
    SPRITES: generatedTextures() };
  replace('seiken-zh.js', renderer.replace(/__SEIKEN_(TRANSLATIONS|GLOSSARY|TEXTURES|SPRITES)__/g,
    (_, name) => JSON.stringify(rendererData[name])));

  const rendererHooks = [
    ['loadfile.js', '"js/Game.js",', '"seiken-zh.js",\r\n\t"js/Game.js",'],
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

  const boot = 'js/cocos2d-html5/CCBoot.js';
  const loadBody = /(                if \(!_urlRegExp\.test\(url\)\) \{\r?\n                    cc\.loader\.cache\[url\] = img;[\s\S]*?                    delete _queue\[url\];\r?\n                \})\r?\n            };\r?\n\r?\n            var self = this;/;
  const bootSource = read(boot).toString();
  const bootLineEnding = bootSource.includes('\r\n') ? '\r\n' : '\n';
  if (!loadBody.test(bootSource)) throw new Error(`Patch location not found in ${boot}`);
  replace(boot, bootSource.replace(loadBody, (_, original) => [
    '                var finish = function (localized) {',
    '                    img = localized;',
    ...original.split(/\r?\n/).map(line => `    ${line}`),
    '                };',
    '                if (window.seikenZhTexture) window.seikenZhTexture(url, img, finish);',
    '                else finish(img);',
    '            };',
    '',
    '            var self = this;',
  ].join(bootLineEnding)));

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

  replace('main.js', translateLiterals(read('main.js').toString(), interfaceStrings['main.js'], 'main.js'));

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
}

async function buildArchive(source, destination, fontWork, artwork, previous, revision, displayOnly) {
  const ranges = artworkRanges(artwork);
  const fd = fs.openSync(source, 'r');
  let originalDataOffset;
  let originalDataSize;
  let tree;
  const additions = new Map();
  try {
    if (previous) {
      tree = JSON.parse(previous.index);
      originalDataOffset = previous.dataOffset;
      originalDataSize = previous.size;
    } else {
      ({ tree, dataOffset: originalDataOffset } = archiveIndex(fd));
      originalDataSize = fs.fstatSync(fd).size - originalDataOffset;
    }
    const originalIndex = JSON.stringify(tree);
    let nextOffset = originalDataSize;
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

    if (displayOnly) require('./display.js')(read, replace, replaceRequired);
    else patchLocalization(read, replace, fontWork, artwork);
    // Keep the index of the base data already in this archive so future updates can use the same bytes.
    replace(installRecord, JSON.stringify({ base: originalHash, revision, artwork: artwork ? artworkManifest.artworkSha256 : null,
      index: originalIndex, size: originalDataSize }));
    for (const [file, contents] of additions) reserve(file, contents.length);
    for (const range of ranges) reserve(range.file, range.size);
  } finally {
    fs.closeSync(fd);
  }
  fs.writeFileSync(destination, makeHeader(tree), { flag: 'wx' });
  await pipe(fs.createReadStream(source, { start: originalDataOffset, end: originalDataOffset + originalDataSize - 1 }),
    fs.createWriteStream(destination, { flags: 'a' }));
  for (const contents of additions.values()) fs.appendFileSync(destination, contents);
  for (const { start, size } of ranges) {
    await pipe(fs.createReadStream(artwork, { start, end: start + size - 1 }),
      fs.createWriteStream(destination, { flags: 'a' }));
  }
}

async function prepare(gamePath, work, displayOnly) {
  const current = path.join(gamePath, archivePath);
  const previous = installedBuild(current);
  const currentHash = previous ? null : await digest(current);
  const downloaded = currentHash === artworkManifest.sourceSha256;
  if (currentHash !== originalHash && !downloaded && !previous) {
    throw new Error(`Unsupported app.asar SHA-256: ${currentHash}. Use the Steam Windows 1.2.1 build (7941201).`);
  }
  let original = current;
  let artwork;
  let artworkMode = displayOnly ? null : 'built-in overlays';
  if (downloaded) {
    if (displayOnly) throw new Error('Use Steam to restore the original game files before installing the display patch.');
    original = `${current}.seiken-zh.original`;
    if (!fs.existsSync(original)) {
      throw new Error('Use Steam to restore the original game files before installing this patch.');
    }
    artwork = current;
    artworkMode = 'matching downloaded patch in Steam';
  }
  if (!displayOnly && previous && previous.artwork === artworkManifest.artworkSha256) {
    artwork = current;
    artworkMode = 'installed artwork';
  }
  const localArtwork = path.join(project, 'artwork', `downloaded-art-${artworkManifest.artworkSha256.slice(0, 16)}.asar`);
  if (!displayOnly && fs.existsSync(localArtwork)) {
    if (await digest(localArtwork) !== artworkManifest.artworkSha256) throw new Error(`Invalid local artwork: ${localArtwork}`);
    artwork = localArtwork;
    artworkMode = 'project artwork';
  }
  const key = crypto.createHash('sha256').update(originalHash);
  if (displayOnly) {
    key.update('display').update(fs.readFileSync(__filename))
      .update(fs.readFileSync(path.join(__dirname, 'display.js')));
  } else {
    key.update(artwork ? artworkManifest.artworkSha256 : 'built-in');
    for (const file of scriptFiles) key.update(fs.readFileSync(file));
  }
  const revision = key.digest('hex');
  if (previous && previous.revision === revision) return { changed: false, artworkMode };

  const observedHash = currentHash || await digest(current);
  const fonts = path.join(work, 'fonts');
  const staged = path.join(work, 'app.asar');
  if (!displayOnly) fs.mkdirSync(fonts);
  await buildArchive(original, staged, fonts, artwork, previous, revision, displayOnly);
  return { changed: true, currentHash: observedHash, installedHash: await digest(staged), artworkMode };
}

const [, , gamePath, work, resultPath, mode] = process.argv;
prepare(gamePath, work, mode === 'display').then(result => {
  fs.writeFileSync(resultPath, JSON.stringify(result));
}).catch(error => {
  fs.writeFileSync(resultPath, JSON.stringify({ error: error.message }));
  process.exitCode = 1;
});
