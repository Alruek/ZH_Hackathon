# 刘看山素材来源与 AI 创作说明

用于「知见地图」知乎黑客松参赛作品。下列「官方原始素材」小节中的两张图片直接取自知乎黑客松 S3 官方赛事站点，保留原始文件内容，未重绘、去底或修改角色形象。另两张用于观点卷宗的姿态变体为 AI 辅助创作，单独记录于后文，不属于官方原始图片。

## 来源与使用说明

- 官方赛事页：https://hackathon-s3.event.zhihu.com/
- 页面「AI × 陪伴与交互」说明开放知乎官方 IP 刘看山人设与素材，开发者可结合社区内容生态将 IP 融入作品创作。
- 页面「技术支持 / 刘看山 IP 素材」说明参赛者可根据作品需要使用，并提供三视图素材包：https://hackathon-s3.event.zhihu.com/assets/kanshan-three-views.zip
- 官方原始素材使用的是同一官方页面实际展示的透明角色图，不是把三视图合成图裁切后冒充独立素材。
- 版权与 IP 归属知乎；此来源记录说明黑客松作品的素材出处，不将其宣称为通用开源许可或转授商用权。
- 取得日期：2026-12-04。

## 官方原始素材

| 本地文件 | 原始 URL | 尺寸 | 格式与透明性 | 建议用途 |
|---|---|---|---|---|
| `dist/assets/liu-kanshan-official.png` | https://hackathon-s3.event.zhihu.com/assets/liu-kanshan.png | 403 × 560 | 原始 RGBA PNG，alpha 范围 0—255 | 常驻探索助手、介绍区或分析完成状态；建议保持完整身体，以 96—144px 宽显示 |
| `dist/assets/liu-kanshan-guide-official.png` | https://hackathon-s3.event.zhihu.com/assets/kanshan-support-guide.png | 512 × 512 | 原始 RGBA PNG，alpha 范围 0—255 | 阅读指南或分析过程提示；巫师造型持杖，避免放在密集正文旁抢占空间 |

均已实际查看：第一张为背包、深蓝外套的刘看山全身形象，第二张为紫色巫师袍与法杖造型。图像没有背景颜色，不需要 CSS 去底。前端应提供简洁的 `alt="知乎官方 IP 刘看山"` 或在纯装饰位置使用空 alt，并在适当位置保留官方素材来源。

## AI 辅助创作的姿态变体

| 本地文件 | 尺寸 | 格式与透明性 | 形象与来源 |
|---|---|---|---|
| `dist/assets/liu-kanshan-reader-ai.png` | 1179 × 1334 | RGBA PNG，alpha 范围 0—255 | 米色针织衫、盘腿坐姿、捧书阅读；以官方背包形象为身份参考，通过内置 image_gen 生成 |
| `dist/assets/liu-kanshan-observer-ai.png` | 1197 × 1315 | RGBA PNG，alpha 范围 0—255 | 深青色短斗篷、蹲姿、手持望远镜观察；以官方背包形象为身份参考，通过内置 image_gen 生成 |

两张变体于 2026-12-06 生成，已实际查看并检查透明通道，保留生成的 alpha；没有对官方原始文件进行覆盖、重绘或去底。两份前端目录分别保存相同图片。完整最终提示词、身份参考、生成方式与文件信息保存在 [AI 创作清单](dist/assets/liu-kanshan-ai-manifest.json)。

这两张图片是基于刘看山官方身份的 AI 辅助创作，不是知乎发布的官方原图。角色身份及 IP 归属知乎，仅在本知乎黑客松参赛项目及赛事允许范围内使用；本记录不构成通用开源许可或商用授权。

## 第三方交互引擎

- Matter.js 0.20.0：主页二维刚体物理引擎，来源为项目固定的 npm 依赖 `matter-js`；构建时复制浏览器版本，MIT 许可全文保留于 `dist/vendor/MATTER-LICENSE.txt`。
- Three.js：观点空间的三维渲染引擎，MIT 许可全文保留于 `dist/vendor/THREE-LICENSE.txt`。

引擎许可不改变上述知乎官方角色素材的版权与活动使用范围。
