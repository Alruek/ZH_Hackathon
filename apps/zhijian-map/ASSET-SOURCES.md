# 刘看山官方素材来源

用于「知见地图」知乎黑客松参赛作品。以下素材均直接取自知乎黑客松 S3 官方赛事站点，保留原始文件内容，未重绘、去底或修改角色形象。

## 来源与使用说明

- 官方赛事页：https://hackathon-s3.event.zhihu.com/
- 页面「AI × 陪伴与交互」说明开放知乎官方 IP 刘看山人设与素材，开发者可结合社区内容生态将 IP 融入作品创作。
- 页面「技术支持 / 刘看山 IP 素材」说明参赛者可根据作品需要使用，并提供三视图素材包：https://hackathon-s3.event.zhihu.com/assets/kanshan-three-views.zip
- 本项目使用的是同一官方页面实际展示的透明角色图，不是把三视图合成图裁切后冒充独立素材。
- 版权与 IP 归属知乎；此来源记录说明黑客松作品的素材出处，不将其宣称为通用开源许可或转授商用权。
- 取得日期：2026-12-04。

## 文件

| 本地文件 | 原始 URL | 尺寸 | 格式与透明性 | 建议用途 |
|---|---|---|---|---|
| `dist/assets/liu-kanshan-official.png` | https://hackathon-s3.event.zhihu.com/assets/liu-kanshan.png | 403 × 560 | 原始 RGBA PNG，alpha 范围 0—255 | 常驻探索助手、介绍区或分析完成状态；建议保持完整身体，以 96—144px 宽显示 |
| `dist/assets/liu-kanshan-guide-official.png` | https://hackathon-s3.event.zhihu.com/assets/kanshan-support-guide.png | 512 × 512 | 原始 RGBA PNG，alpha 范围 0—255 | 阅读指南或分析过程提示；巫师造型持杖，避免放在密集正文旁抢占空间 |

均已实际查看：第一张为背包、深蓝外套的刘看山全身形象，第二张为紫色巫师袍与法杖造型。图像没有背景颜色，不需要 CSS 去底。前端应提供简洁的 `alt="知乎官方 IP 刘看山"` 或在纯装饰位置使用空 alt，并在适当位置保留官方素材来源。

## 第三方交互引擎

- Matter.js 0.20.0：主页二维刚体物理引擎，来源为项目固定的 npm 依赖 `matter-js`；构建时复制浏览器版本，MIT 许可全文保留于 `dist/vendor/MATTER-LICENSE.txt`。
- Three.js：观点空间的三维渲染引擎，MIT 许可全文保留于 `dist/vendor/THREE-LICENSE.txt`。

引擎许可不改变上述知乎官方角色素材的版权与活动使用范围。
