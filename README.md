# 《政剑宣言》简体中文补丁

当前版本为 0.5，适用 Steam Windows 1.2.1（Build 7941201）。

## 安装和更新

1. 打开 Steam，确认游戏已安装并关闭。
2. 双击项目根目录的 `启动汉化.cmd`。安装器会查找 Steam 库，如果没找到，按提示输入游戏安装目录。
3. 安装器更新 Steam 游戏目录内的 `resources/app.asar`，随后通过 Steam 启动游戏，继续读取原有存档。

更新时再次双击入口即可。只安装或更新时可运行 `启动汉化.cmd -InstallOnly`。需要恢复日文原版时，在 Steam 的游戏属性中验证已安装文件的完整性。

## 原版高清显示

关闭游戏后，双击 `启动高清.cmd` 可安装高清显示补丁并通过 Steam 启动日文原版。加 `-InstallOnly` 可只安装。需要指定 Steam 游戏目录时可加 `-GamePath`。

补丁按屏幕工作区放大默认窗口，硬件 WebGL 在适合的屏幕上启用 1.25 倍超采样。启动脚本按原顺序预加载，游戏自带的资料表在内存中初始化，并在资源加载完成后直接启用标题画面的开始按钮。字体和图集的清晰度仍受原版素材分辨率限制。

高清入口和汉化入口共用同一个 Steam 游戏档案，再次运行任一入口即可切换。恢复 Steam 原版文件可使用 Steam 完整性验证。

## 单文件安装器

有 `SEIKEN-MANIFESTIA-zh-CN-Setup.exe` 时，关闭游戏后可直接双击安装。安装器使用现有 Steam 游戏、译文和项目内的贴图。已经装入游戏的同版外部贴图也会继续使用。

维护时可以运行 `tools\installer\build.ps1` 生成当前安装器，默认输出到 Windows 的「下载」目录。安装器与项目入口一样支持 `-InstallOnly` 和 `-GamePath`。

## 项目目录

- `localization/` 保存译文、贴图配置和经过验证的 ImageGen 成品。
- `tools/launcher/` 保存安装脚本，`tools/installer/` 保存单文件安装器的构建工具，`tools/` 保存翻译、贴图扫描和素材导入工具。
- `artwork/` 保存本机导入的下载版贴图库。
- `history/` 保存本机的贴图生成稿、参考图和对比记录。

## 本地贴图导入

安装器优先读取 `artwork/` 内与 `localization/artwork.json` 对应的贴图库，更新时也可沿用游戏里已经安装的同版贴图。只有 Steam 原版时，安装器会使用项目内的贴图覆盖规则和自制贴图。

导入素材或变更 `localization/texture-text.json` 的绘制区域后，可在项目根目录重新提取贴图。导入工具需要 Python 3.12、Pillow，以及原版和目标汉化版的两个 ASAR 文件。

```powershell
py -3.12 tools\import-art.py "X:\path\original.asar" "X:\path\localized.asar"
```

## 更新记录

- **0.5** 用 ImageGen 按原版风格补齐特别战斗的三种挑战按钮、「内阁参战」页签和任命券入口，共五张贴图。
- **0.4** 接入下载版界面、战斗结算和武器铭牌等贴图，并在其余位置保留项目原有补绘。贴图里的部分术语沿用下载版用词。
- **0.3** 人工翻译帮助条目，统一 161 个政灵译名，补译运行时解码的对白，复扫旋转图集并补绘主界面入口。

目前对白、角色词条、活动和 OCR 贴图仍可能有漏译或机器译稿。序章在首次进入时播放，已有存档可能直接进入主界面。

离线译稿使用 [NLLB-200](https://huggingface.co/mydubber-org/nllb-200-distilled-600M-ct2-int8) 和 Helsinki-NLP 的 OPUS-MT，经 [Sams200](https://huggingface.co/Sams200/opus-mt-ja-en) 与 [Zoowr](https://huggingface.co/Zoowr/opus-mt-en-zh-ct2-int8) 转换为 CTranslate2。图中文字识别使用 [RapidOCR](https://github.com/RapidAI/RapidOCR)，启动器使用 Windows 的微软雅黑生成中文字形。
