# 小猪QQ · Piggy QQ

用随需求提供的 `piggy_v2.obj` 和 `piggy_v2.mtl` 制作的 3D 触屏玩具。应用使用 React、TypeScript、Vite 和 Three.js，交互、模型解码和声音合成都在浏览器内完成。

## 本地运行

使用 Node.js 22.18 或更新的版本。

```sh
npm ci
npm run dev
```

打开终端显示的地址。iPad 和电脑处于同一局域网时，在 iPad Safari 打开终端列出的 Network 地址。

```sh
npm test
npm run build
npm run preview
```

`dist/` 是静态部署目录。将目录内的全部文件上传至任意静态网站托管即可。站点使用相对路径，可部署在子目录。站点运行时从同一站点加载脚本、样式和 GLB，可离线内网部署。模型需要经 HTTP(S) 加载。

本次托管使用 Hatchable，将 `dist/` 的内容放入项目的 `public/` 后部署。项目可见性为私有，项目所有者和协作者可以访问。

## 交互

- 轻戳耳朵、脸部、鼻尖或身体，触发局部凹陷、位置对应的表情和音效，以及活力变化。
- 按住脸颊可压出凹陷。拖动一侧或同时拖动左右脸颊可拉伸或挤压，松手后弹性恢复。
- 轻扫额头或身体可增加 5 点活力。活力为 0 时小猪休息，抚摸或使用「摸摸」可唤醒它。
- 「摸摸」最多恢复 20 点活力。拖动空白区域可旋转。底部还提供回正、主题、全屏和重置。
- 键盘用户聚焦互动区后，可用空格轻戳、回车抚摸、左右方向键旋转。音效开关与音量、主题保存在当前浏览器。

## 模型与实现

`public/models/piggy.glb` 保留 OBJ 的 23 个命名分件。原始 238,400 个三角面优化到 23,750 个，GLB 压缩到 189,808 字节。网页将 MTL 配色映射到带少量清漆和柔光的 PBR 材质。腮红用贴合头部的顶点色过渡呈现，内耳位置和笑线深度经过浏览器渲染调整。

如需从原始压缩包重建模型，解压并保持 OBJ 和 MTL 同目录。使用 Blender 4.3 和 Meshopt：

```sh
blender -b -t 2 --python scripts/optimize.py -- /path/to/piggy_v2.obj /tmp/piggy.glb
npx --yes @gltf-transform/cli@4.5.1 meshopt /tmp/piggy.glb public/models/piggy.glb --level medium
```

- `src/piggy.ts` 负责 Raycaster 命中、Pointer Capture、手势、镜头、表情、灯光和活力事件。
- `src/soft.ts` 负责局部距离权重、可叠加的独立触点弹簧，以及形变后的法线更新。五官与头部使用相同的局部位移场。
- `src/audio.ts` 通过 Web Audio 合成短哼声、鼻音、软胶声、弹跳、唤醒音和呼噜声。有效手势内解锁音频。
- `src/effects.ts` 复用粒子及浮动数值节点。渲染根据帧耗时调整像素密度。

## 测试结果

| 验证 | 结果 |
| --- | --- |
| TypeScript 与 Vite 生产构建 | 通过 |
| Node 自动测试 | 校验实际 GLB 的分件、坐标和三角面数。独立左右触点、远处顶点不受影响、阻尼回弹及法线有限性均通过 |
| WebGL 2 Chromium 桌面 | 通过实际渲染、鼻尖轻戳扣 8 HP、浮动数值、HP 归零与唤醒、旋转与回正、重置、五种主题、音效开关和音量控件、教学及全屏控件。另验证点击与抚摸均调度 Web Audio，额头轻扫恢复 5 HP |
| Chromium iPad 尺寸模拟 | 820 × 1180 竖屏和 1180 × 820 横屏。通过双触点独立捕获、不对称拖动、向内挤压、长按、释放与取消。页面无视口溢出 |
| Hatchable | v2 私有站点。桌面与模拟 iPad 流程在部署地址复测通过，线上模型文件经 SHA-256 核对 |

## 已知限制

iPad 真机上的 Safari 手势、音色、续航、长时间连续运行和 60 FPS 表现尚未进行设备验收。Chrome 触屏模拟验证了事件路径和布局。音效为 Web Audio 合成，当前没有真实小猪录音。浏览器拒绝原生全屏或不支持时，按钮会进入尽可能占满网页视口的专注模式，系统工具栏是否仍可见由浏览器决定。网站需要 WebGL 2。
