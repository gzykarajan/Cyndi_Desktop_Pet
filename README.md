# Cyndi 桌宠

一套配合 DeepSeek Harness（DSH）使用的 Cyndi 主题 Windows 桌面宠物软件。DSH 启动时，Cyndi 会以透明置顶、不抢焦点的小窗出现在屏幕右下角；她会根据你的会话状态在「安静」「思考」之间切换，在任务完成时播放「搞定」，并用表情动作回应你的招呼、夸奖、鼓励和关心。

基于 **C# WinForms / GDI+** 开发桌面助手，使用 Windows PowerShell 5.1 启动并在 .NET Framework 4.8 上运行；DSH 侧提供一个 **JavaScript（ES Module）Host 插件**，负责启动助手、订阅会话事件并通过命名管道与其通信。运行依赖 **Windows 10/11、Windows PowerShell 5.1、.NET Framework 4.8、DSH 桌面版**（当前适配 DSH `0.4.0-rc.1`）。

<p align="center">
  <img src="image/cover%20image.jpg" alt="Cyndi 桌宠封面" width="360">
</p>

## 已实现的功能

- **透明置顶窗口**：逐像素 alpha 的 layered window，无边框、不占任务栏、不抢焦点；透明区域鼠标穿透。
- **八个动作**：打招呼、开心、打气、思考、害羞、安静待机、比心、搞定。
- **工作状态机**：`安静 ↔ 思考 → 搞定 → 安静`，情绪动作作为一次性叠加层，播完自动回到当前底层状态。
- **DSH 真实事件接入**：读取当前普通会话的 `user/message`、`turn/start`、`tool/call`、`turn/end`，等待用户时由 `agent/paused` / `agent/resumed` 切换安静或思考。
- **互动**：左键点她 → 害羞 + 一句气泡台词；按住拖动可移动，松手落回当前屏幕任务栏上方。
- **托盘菜单**：显示、动作演示、音效开关、隐藏、退出。隐藏后不会被后台事件重新弹出，需要托盘点「显示 Cyndi」或直接命令显示。
- **音效**：打招呼和搞定会分别播放提供的招呼/完成音效；托盘可静音。
- **PNG 帧动画**：角色动画在构建时烘焙为 PNG 帧序列，由桌面助手逐帧播放。

## 场景预览

<p align="center">
  <img src="image/scenario.png" alt="Cyndi 八个动作场景预览" width="100%">
</p>

八个场景：打招呼、开心、打气、思考、害羞、安静待机、比心、搞定。

## DSH 触发规则

运行时状态由 `lib/pet-bridge.js` 计算，只处理顶层的普通会话，忽略 subagent / side 会话。

| 信号 | 动作 |
|---|---|
| 插件启动，助手出现 | 打招呼 + 招呼音效，之后安静待机 |
| 人类发送消息 / `turn/start` | 进入思考；真正在调用工具或生成时保持循环 |
| `turn/end`，原因 `completed`，且本轮有工具调用或持续 ≥ 20 秒 | 搞定 + 完成音效，然后安静 |
| `turn/end` 其他原因（error / aborted / blocked / interrupted 等） | 直接回到安静，不庆祝、不播放完成音效 |
| `agent/paused` | 等待你回复/确认时切回安静；`agent/resumed` 后恢复思考 |
| 纯问候，例如「你好」「早上好呀」「Cyndi，晚上好」 | 打招呼（2 分钟冷却） |
| 离开 ≥ 30 分钟后的首条人类消息 | 如果该消息不是其他社交动作，补一次招呼 |
| 明确的爱意，例如「爱你」「贴贴」「想你了」 | 比心（60 秒冷却） |
| 夸 Cyndi 本身，例如「好可爱」「摸摸头」；或左键点她 | 害羞（45 秒冷却） |
| 明确鼓励 / 表达压力，例如「加油」「好难啊」「又报错了」 | 打气（5 分钟冷却） |
| 欣喜、感谢、夸奖，例如「太好了」「谢谢你」「辛苦啦」 | 开心（45 秒冷却） |
| 明确指令，例如「比个心」「摸摸头」「笑一个」「给我打气」 | 直接执行对应动作 |

触发词是保守规则，不会把「开心场景改一下」「比心这个动作有点慢」「谢谢你，帮我改一下这个 bug」当成社交动作。显式指令和社交词表都在 `lib/pet-bridge.js` 中，可以按自己的说话习惯扩展。

## 使用

1. 将本仓库克隆到一个长期保留的固定目录：

   ```powershell
   git clone https://github.com/gzykarajan/Cyndi_Desktop_Pet.git
   ```

2. 在 DSH 的插件页选择「添加插件」，选中包含 `package.json` 的仓库目录，确认「Cyndi 桌宠」为启用状态。
3. DSH 启动后桌宠自动出现；电脑右下角托盘也有一个 Cyndi 头像图标。
4. 右键托盘图标可以显示/隐藏、静音、退出，也可以用「动作演示」逐个试播八个动作。
5. 如果之前装过并启用了旧的 `@local/desktop-pet`（蓝鲸少女），请保持禁用，避免两个桌宠同时出现。

「动作演示」里选择「思考」会让底层状态停留在思考循环；点「安静待机」或等下一次 DSH 状态事件即可恢复。正常协作时不需要手动点这些演示项。

DSH 以目录链接方式引用本项目，请不要移动或删除这个项目目录；要换位置时先在插件里禁用，再移动后重新添加。启动、错误和已触发的社交/完成动作会写入 `logs/helper.log`（不记录消息正文）。

不启用 DSH 插件也可以单独启动助手，验证窗口和素材：

```powershell
powershell -NoProfile -STA -ExecutionPolicy Bypass -File .\helper\start.ps1 -PetJson .\assets\pet.json
```

此时只能得到安静待机、托盘交互、点击害羞和拖拽，不会有真实的 DSH 协作触发。

## 测试与诊断

触发与状态机单元测试（需要 Node.js）：

```powershell
node --test tests/pet-bridge.test.mjs
```

助手端到端冒烟测试（实际启动透明窗口、走命名管道、验证动作叠加与回到 base、隐藏/显示行为，并输出 `tests/artifacts/*.png`）：

```powershell
pwsh -File tests/helper-smoke.ps1
```

诊断模式（写出 `diag.txt` 和 `canvas.png` 后退出）：

```powershell
powershell -NoProfile -STA -ExecutionPolicy Bypass -File .\helper\start.ps1 -PetJson .\assets\pet.json -Diag .\tests\diag
```

DSH 的运行时诊断：助手命名管道是 `dsh-cyndi-desktop-pet-v1`，支持 `ping`、`status`、`show`、`hide`、`quit`、`base idle|thinking`、`action <id>`、`done`、`greet`、`say <text>`、`capture <path>`。

## 结构与实现

| 路径 | 作用 |
|---|---|
| `index.js` | DSH Host 插件：启动助手、订阅 DSH 会话事件、通过命名管道下发命令、卸载时清理 |
| `lib/pet-bridge.js` | 纯 ESM 的触发规则和状态机，零第三方依赖，可单测 |
| `helper/start.ps1` | 用 Windows PowerShell 的 `Add-Type` 现场编译 `PetApp.cs` 并进入消息循环 |
| `helper/PetApp.cs` | 透明 layered window、帧动画、托盘、点击/拖拽、音效、命名管道 |
| `tools/clips.json` | 场景 ID、中文标签、源 WebM、帧率、是否循环 |
| `tools/pet.template.json` | 画布、气泡、台词、音效路径、托盘菜单文案 |
| `tools/build-frames.ps1` | WebM(VP9-alpha) → 裁切/缩放/透明留白后的 PNG 帧序列，并生成 `assets/pet.json` |
| `tools/build-sounds.ps1` | 原始 MP3/WAV（本地 `sound/`）→ 助手可播放的 PCM WAV；源音效不随仓库发布 |
| `tools/make-icon.py` | 从本地立绘生成托盘 ICO 和插件 icon.png |
| `assets/pet.json` | 生成后的运行时动作清单与配置 |
| `assets/frames/<name>/0001.png…` | 8 个动作共 384 帧，16fps |
| `assets/sounds/greeting.wav`、`done.wav` | 运行时音效 |
| `gif/` | 透明 WebM 源素材；仓库只保留烘焙所需的 8 个 `*_透明24fps.webm` |
| `png/`、`sound/` | 本地候选原图、图标源图和源音效；**两个目录都不提交到仓库** |
| `image/` | README 封面图与场景预览图 |
| `cordis.patch.yml` | DSH bundle 插入行，含可调配置 |
| `logs/helper.log` | 运行时启动/错误日志，由插件自动追加 |

仓库只提交 8 个透明 WebM 源文件；`png/` 和 `sound/` 两个目录只在本地保留，不随仓库发布。运行所需的 PNG 帧、`assets/sounds/` 下的 WAV 音效以及已生成的 `icon.png` / `assets/tray.ico` 都在仓库中，克隆后无需重新烘焙即可添加使用。

## 素材构建

重新烘焙素材需要 FFmpeg 和 Python/Pillow，运行时使用已生成的 PNG 帧和 WAV 音效；原素材保持不变：

```powershell
pwsh -File tools/build-frames.ps1 -Ffmpeg C:\path\to\ffmpeg.exe
pwsh -File tools/build-sounds.ps1 -Ffmpeg C:\path\to\ffmpeg.exe
python tools/make-icon.py   # 需要 Pillow
```

`tools/make-icon.py` 和 `tools/build-sounds.ps1` 分别需要本地保留的 `png/` 和 `sound/` 目录，这两个目录不在仓库中；普通使用不需要重跑这些脚本。

当前帧烘焙参数：从 600×750 的透明 WebM 中裁出统一包围盒 `(158,0) 306×748`，缩放到 132×320，再透明留白到 160×320，抽帧 16fps，生成 48 帧/动作。所有动作共用同一个裁切框，避免切换动作时人物位置跳动。原始 WebM 总计约 3.6MB，PNG 帧序列运行时体积约 21MB。

如果要改显示大小，需要同时调整 `tools/pet.template.json` 的 `canvas` 和 `tools/build-frames.ps1` 里的 `ArtW`、`ArtH`、`PadLeft`（必须满足 `ArtW + 2*PadLeft = canvas.width`、`ArtH = canvas.height`），然后重跑帧烘焙。

## 自定义

- **台词、音效路径、托盘文案**：改 `tools/pet.template.json` 后重跑 `tools/build-frames.ps1` 重建 `assets/pet.json`。
- **动作顺序、标签、帧率、循环方式**：改 `tools/clips.json` 后重跑 `tools/build-frames.ps1`。
- **触发词、冷却、判定规则**：改 `lib/pet-bridge.js`，运行 `node --test tests/pet-bridge.test.mjs`。
- **离开阈值 / 完成时长阈值**：改 `cordis.patch.yml` 的 `awayMinutes`、`doneMinSeconds`。
- **是否自动显示、初始静音**：改 `assets/pet.json` 的 `showOnStart`、`soundEnabled`（生成源在 `tools/pet.template.json`）。

## 环境与边界

- 运行时要求：Windows 10/11、Windows PowerShell 5.1、.NET Framework 4.8、DSH 桌面版。
- DSH 插件只跟踪最近一条人类消息所在的顶层会话；如果你切换到另一个会话并发送消息，桌宠会跟随新会话。
- 离开时间按「距离插件启动或上一条人类消息」估算，不等同于检测用户是否锁屏/切换窗口。
- 「搞定」按「本轮有工具调用或持续至少 20 秒且正常完成」判断，不分析最终回答的语义；简单问答不会触发，也不会播放完成音效。
- 手动隐藏后，后台事件不会重新弹出；助手重启后位置回到主屏右下角、任务栏上方，不记忆上次拖拽位置。
- 音效开关只在当前助手进程内生效，重启恢复默认开启。
- 助手通过 PowerShell 现场编译 C# 启动，个别安全软件可能提示脚本编译行为；源码就在 `helper/PetApp.cs`，可自行审查或加信任。
- 当前实现针对 DSH `0.4.0-rc.1` 的事件名与数据结构；DSH 升级后先跑单元测试和插件启用检查。

## 素材来源

角色图像及由其衍生的 GIF / WebM / PNG 动画素材，来自 **王心凌小红书账号** 的公开图集：

- **作者／账号：** 王心凌（小红书）
- **图集标题：** ㄧ起唱歌、一起大笑的夜晚总是特别珍贵
- **原帖链接：** <https://www.xiaohongshu.com/discovery/item/6a65df9f000000001c00cf18?source=webshare&xhsshare=pc_web&xsec_token=ABYoCmOkoaDY5tI8rIZEGmuognnTuLP1NGAy7epg_JwWs=&xsec_source=pc_share>
- **分享口令：** `wIDfUM9NwaB3QA7`
- **分享文案：** `77 【ㄧ起唱歌、一起大笑的夜晚总是特别珍贵 - 王心凌 | 小红书 - 你的生活兴趣社区】 😆 wIDfUM9NwaB3QA7 😆`

以上角色图像及衍生动画素材的版权归王心凌及相关权利人所有。本项目不主张对这些素材的所有权，也不代表相关权利人作出授权；如需转载、分发或商用，请先自行确认并取得相应授权。代码部分的权利与素材权利相互独立。

`sound/` 源目录只保留在本地，不随仓库发布；运行时 `assets/sounds/` 中已包含转换后的两份 WAV 音效。这两份音效由项目维护者另行提供，本仓库不注明其原始出处，也不对其授予额外使用许可。

## 许可与署名

助手代码和 DSH bundle 做法改编自本机工作区已有的 `desktop-pet` 项目（其 README 声明代码为 MIT）；上游参考与素材权利说明见 `NOTICE.md`。角色图像及动画素材来源见上方「素材来源」，代码许可不覆盖这些素材本身。
