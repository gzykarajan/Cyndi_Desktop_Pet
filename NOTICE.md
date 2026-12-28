# 致谢与第三方声明

## 参考项目

Cyndi 是面向 DeepSeek Harness（DSH）的独立实现。以下相关桌宠项目为 Cyndi 的设计提供了参考，特此列为参考项目：

- [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)（代码：MIT）——较早的 DSH 桌宠项目，使用 TypeScript / Electron 实现。
- [MerZlin/dsh-pet-indesktop](https://github.com/MerZlin/dsh-pet-indesktop)（代码：MIT）——基于 PC2005-cloud/dsh-pet 的 Python / PySide6 桌面移植版本。

对 Cyndi 与两个项目的实现目录进行直接源码对比（2026-12-28 检查；PC2005-cloud/dsh-pet 的提交为 `e80878a`，MerZlin/dsh-pet-indesktop 的提交为 `4e6f129`），未发现复制的源文件或共用的项目专用标识符。两个上游项目都不包含本项目使用的 C#/WinForms 助手。Cyndi 的运行时使用 PNG 帧序列及 `pet.json` 布局，不使用上游的 `manifest.json` 或 `move_strides.json` 运行时文件。Cyndi 不包含这两个项目的动画、字体、提示词或其他素材，也不是这两个项目中任何一个的 fork。

两个上游项目的代码均采用 MIT 许可证；其仓库中自带的素材及第三方组件仍受各自仓库声明约束。

## 角色图像素材

Cyndi 的角色图像及由其生成的 GIF / WebM / PNG 动画素材来自王心凌小红书账号公开的图集：

- **账号：** 王心凌（小红书）
- **图集标题：** ㄧ起唱歌、一起大笑的夜晚总是特别珍贵
- **原帖链接：** <https://www.xiaohongshu.com/discovery/item/6a65df9f000000001c00cf18?source=webshare&xhsshare=pc_web&xsec_token=ABYoCmOkoaDY5tI8rIZEGmuognnTuLP1NGAy7epg_JwWs=&xsec_source=pc_share>
- **分享口令：** `wIDfUM9NwaB3QA7`

上述图像的版权归王心凌及相关权利人所有。本项目不主张对这些素材的所有权，也不代表相关权利人已授权转载或再分发；如需转载、分发或商用，请先取得相应许可。代码的 MIT 许可不覆盖这些素材。
