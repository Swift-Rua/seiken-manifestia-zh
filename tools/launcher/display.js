'use strict';

module.exports = function patchDisplay(read, replace, replaceRequired) {
  // Preserve the script order while letting Chromium discover all scripts up front.
  const loadfile = read('loadfile.js').toString();
  const list = /^var loadfiles = \[([\s\S]*?)^\];/m.exec(loadfile);
  const scripts = list && Array.from(list[1].matchAll(/^\s*"([\w./-]+\.js)"\s*,?\s*$/gm), match => match[1]);
  if (!scripts || scripts.length !== 667 || scripts[scripts.length - 1] !== 'js/Game.js') {
    throw new Error('Unexpected game script list.');
  }
  const html = 'index.html';
  const page = read(html).toString();
  const loader = [
    '    <script>',
    '        document.write(\'<script src="loadfile.js"><\\/script>\');',
    '    </script>',
  ];
  const lineEnding = page.includes('\r\n') ? '\r\n' : '\n';
  replace(html, replaceRequired(page, loader.join(lineEnding),
    scripts.map(file => '    <script defer src="' + file + '"></script>').join(lineEnding), html));

  const main = 'main.js';
  const windowCode = read(main).toString();
  const mainBreak = windowCode.includes('\r\n') ? '\r\n' : '\n';
  const windowSize = [
    '  const workArea = require(\'electron\').screen.getPrimaryDisplay().workAreaSize;',
    '  const aspect = 1140 / 640;',
    '  const width = Math.max(1, Math.floor(Math.min(1600, workArea.width - 32, (workArea.height - 80) * aspect)));',
    '  const mainWindow = new BrowserWindow({',
    '    useContentSize: true,',
    '    width,',
    '    height: Math.max(1, Math.round(width / aspect)),',
  ];
  replace(main, replaceRequired(windowCode,
    ['  const mainWindow = new BrowserWindow({', '    width: 1080,', '    height: 664,'].join(mainBreak),
    windowSize.join(mainBreak), main));

  const view = 'js/cocos2d-html5/cocos2d/core/platform/CCEGLView.js';
  const viewCode = read(view).toString();
  const viewBreak = viewCode.includes('\r\n') ? '\r\n' : '\n';
  const oldRatio = [
    '        var devicePixelRatio = view._devicePixelRatio = 1;',
    '        if (view.isRetinaEnabled())',
    '            devicePixelRatio = view._devicePixelRatio = Math.min(2, window.devicePixelRatio || 1);',
  ];
  const newRatio = [
    '        var devicePixelRatio = 1;',
    '        if (view.isRetinaEnabled()) {',
    '            var nativeRatio = window.devicePixelRatio || 1;',
    '            devicePixelRatio = Math.min(2, nativeRatio);',
    '            if (cc._renderType === cc.game.RENDER_TYPE_WEBGL) {',
    '                var gl = cc._renderContext;',
    "                var debug = gl.getExtension('WEBGL_debug_renderer_info');",
    "                var renderer = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : '';",
    '                var maxBuffer = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);',
    '                // Use the same ratio during window resizing so existing text and input stay aligned.',
    '                if (renderer && !/swiftshader|software|llvmpipe|basic render|warp/i.test(renderer)) {',
    '                    var hdRatio = Math.max(nativeRatio, 1.25);',
    '                    devicePixelRatio = window.screen.width * window.screen.height * hdRatio * hdRatio <= 4000000',
    '                        ? hdRatio : nativeRatio;',
    '                }',
    '                if (maxBuffer > 0) devicePixelRatio = Math.min(devicePixelRatio, maxBuffer / Math.max(1, w, h));',
    '            }',
    '        }',
    '        view._devicePixelRatio = devicePixelRatio;',
  ];
  replace(view, replaceRequired(viewCode, oldRatio.join(viewBreak), newRatio.join(viewBreak), view));

  // Keep the normal transitions in play. Only the two title-screen fades are shortened.
  const controller = 'js/Controller/Common/SceneController.js';
  const fade = 'cc.TransitionFade.create(GC.SCENE_TRANSITION_TIME, scene, cc.color(255, 255, 255));';
  const controllerCode = read(controller).toString();
  if (controllerCode.split(fade).length !== 3) throw new Error('Unexpected title fade locations.');
  replace(controller, controllerCode.split(fade).join(
    "cc.TransitionFade.create(this._className === 'TitleSceneController' ? 0.18 : GC.SCENE_TRANSITION_TIME, scene, cc.color(255, 255, 255));"));

  // Master tables are rebuilt from the shipped JSON on each startup, so they need no disk copy.
  const database = 'js/DataManager/controller/DataBaseController.js';
  const databaseCode = read(database).toString();
  const databaseBreak = databaseCode.includes('\r\n') ? '\r\n' : '\n';
  const loadTable = '\tload(tableName, opensocialId) {';
  const memoryTables = replaceRequired(databaseCode, loadTable, [
    loadTable,
    "\t\tif (opensocialId == null && tableName.startsWith('m_')) {",
    '\t\t\tdf.DB.table[tableName] = new this.datastore({ inMemoryOnly: true });',
    '\t\t\treturn;',
    '\t\t}',
  ].join(databaseBreak), database);
  // NeDB already starts the disk-backed tables through the existing autoload option.
  replace(database, replaceRequired(memoryTables,
    databaseBreak + '\t\tdf.DB.table[tableName].loadDatabase();' + databaseBreak,
    databaseBreak, database));

  const title = 'js/View/TitleScene/TitleBaseLayer.js';
  const titleCode = read(title).toString();
  const titleBreak = titleCode.includes('\r\n') ? '\r\n' : '\n';
  const timer = [
    '    var advanceProgress = function() {',
    '      this.updateProgressTimer(1);',
    '    };',
    '    this.schedule(advanceProgress, 1.0/60, cc.REPEAT_FOREVER, 0.01);',
  ];
  const titleTimer = replaceRequired(titleCode, [
    '    this.schedule( function(){',
    '      this.updateProgressTimer(1);',
    '    }, 1.0/60, cc.REPEAT_FOREVER, 0.01 );',
  ].join(titleBreak), timer.join(titleBreak), title);
  replace(title, replaceRequired(titleTimer, '        isLoadingFinish = true;', [
    '        isLoadingFinish = true;',
    '        that.unschedule(advanceProgress);',
    '        that.updateProgressTimer(100);',
  ].join(titleBreak), title));
};
