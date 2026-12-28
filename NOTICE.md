# Credits and third-party notices

## Direct code provenance

The WinForms/GDI+ helper (`helper/PetApp.cs`), its PowerShell launcher
(`helper/start.ps1`), the initial DSH Host bundle pattern (`index.js`) and the
initial frame-baking script (`tools/build-frames.ps1`) were adapted from an
earlier local `desktop-pet` bundle in this workspace, whose README declares its
code MIT. That local bundle is the direct third-party code base for Cyndi.

## Related prior-art projects

Cyndi is an independent implementation for DeepSeek Harness. The following
projects are earlier desktop pets in the same ecosystem. They are acknowledged
as prior art; they are not code bases, dependencies, forks or asset sources for
Cyndi:

- [PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet) (code: MIT) —
  an earlier DSH desktop pet implemented in TypeScript/Electron.
- [MerZlin/dsh-pet-indesktop](https://github.com/MerZlin/dsh-pet-indesktop)
  (code: MIT) — a Python/PySide6 desktop port built on
  PC2005-cloud/dsh-pet.

A direct comparison of Cyndi's source with the implementation directories of
both projects (checked 2026-12-28; PC2005-cloud/dsh-pet at `e80878a`,
MerZlin/dsh-pet-indesktop at `4e6f129`) found no copied source files or shared
project-specific identifiers. Neither upstream project contains the C#/WinForms
helper used here. Cyndi's runtime uses a PNG-frame + `pet.json` layout
(inherited from the local bundle and further modified), not the upstream
`manifest.json` or `move_strides.json` runtime files. No animation, font,
prompt or other asset from either project is included in Cyndi.

The code in both upstream projects is MIT-licensed. Assets and third-party
components bundled with those repositories remain subject to those
repositories' own notices.

## Character image assets

The Cyndi character artwork and the GIF/WebM/PNG animation assets derived from
it originate from a public gallery posted by Wang Xinling's Xiaohongshu
account:

- Account: 王心凌 (Xiaohongshu)
- Gallery title: ㄧ起唱歌、一起大笑的夜晚总是特别珍贵
- Post: <https://www.xiaohongshu.com/discovery/item/6a65df9f000000001c00cf18?source=webshare&xhsshare=pc_web&xsec_token=ABYoCmOkoaDY5tI8rIZEGmuognnTuLP1NGAy7epg_JwWs=&xsec_source=pc_share>
- Share code: wIDfUM9NwaB3QA7

Copyright in those images remains with Wang Xinling and the
relevant rights holders. This project does not claim ownership of those assets
or represent that the rights holders have authorised redistribution. Obtain
permission before republishing, redistributing, or using them commercially.
The code's MIT terms do not cover those assets.
