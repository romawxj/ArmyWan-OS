# 多平台能力与约束矩阵

状态：2026-12-30。表内平台规则来自用户提供的**官方来源初步声明**，已在 `integrations/content-platforms/platform-constraints.yaml` 标 `OWNER_PROVIDED_OFFICIAL_SOURCE_CLAIMS_PENDING_STAGING_RECHECK`。本轮未调用任何真实平台 API，**六平台 `staging_verified:false`、账号全部 `NOT_TESTED`、真实发布 0**。下表是复核起点，不是对当前账号资格的确认。

## 1. 复核顺序

1. 优先官方 API/CLI，其次获批准且 scope 精确的 MCP/connector；仅无 API 或未获授权时，才使用 DSH 受控浏览器并明确人工接管点。
2. 在真实账号上验证 OAuth/scope、应用审核状态、接口权限、业务主体资格、媒体可访问性和配额。
3. 用无害 staging 草稿或私密/不公开测试验证完整回执；公开发布另需老板审批与创始人放行。
4. 任何字段未知或与注册表不一致即 `BLOCKED`；不得“尽量发布”或绕过验证码、风控、审核和权限申请。

## 2. 平台矩阵（需 staging 一手复核）

| 平台 | 官方优先通道与核心能力（用户提供，待复核） | 关键限制/权限 | `required_variant_fields` | 当前状态 |
|---|---|---|---|---|
| 微信公众号 `wechat_official_account` | 服务端 `freepublish/submit` 提交已有草稿；订阅最终发布成功事件/审核状态 | `freepublish/submit` 成功不是最终发布成功；要跟 `PUBLISHJOBFINISH`、原创/平台审核；认证主体、access token/授权权限与接口资格待核；需追踪 `article_draft_id`、`publish_job_id` | `title, body, digest, cover_asset_manifest, media_type` | `STAGING_NOT_AUTHORIZED` |
| 小红书 `xiaohongshu` | 官方开放平台 OAuth 授权、scope、授权码换 token、刷新/状态、Web/扫码设备授权 | 公开参考只证明 OAuth/授权类接口，不证明自动发笔记权限；发布 endpoint 需在获批应用 scope 内实测；`device_code` 是服务端秘密，绝不放入浏览器/二维码/日志/仓库 | `media_type, assets, title, caption, tags` | `STAGING_NOT_AUTHORIZED`；无 approved publish endpoint 证据 |
| 抖音 `douyin` | 开放平台已审应用发布视频/图片；获批可查询审核、删除、互动 | 默认已审能力是视频发布管理；话题/@/POI/小程序需对应权限；用户提供限额视频 <4GB/15 分钟、图片 <100MB；品牌 logo/水印风险；应用审核和发布能力待核 | `media_type, assets, title_or_caption, tags` | `STAGING_NOT_AUTHORIZED` |
| YouTube `youtube` | Data API v3 `videos.insert`，resumable upload + OAuth `youtube.upload`/频道资格 | 配额、MIME/大小、频道关系、元数据长度待核；默认隐私可能为 public，staging 必须显式 `private`/`unlisted`，公开须另行审批；`notify_subscribers` 明确声明 | `media_type, asset, title, description, tags, privacy_status, self_declared_made_for_kids, notify_subscribers` | `STAGING_NOT_AUTHORIZED` |
| TikTok `tiktok` | Content Posting API：Direct Post（`video.publish`）与草稿上传（`video.upload`）区分 | Direct Post 需应用审核、`video.publish`、展示隐私/互动设置；未审可能仅私密；媒体 URL 域名归属、每日发布/草稿上限、可用隐私等级和创作者确认待核 | `media_type, asset, caption, privacy_level, interaction_settings, disclosure_flags` | `STAGING_NOT_AUTHORIZED` |
| Instagram `instagram` | 专业账号内容发布：单图/视频/Reels/轮播；media container → `media_publish` | 需专业账号、正确授权与发布权限；Media 必须公网可访问供 Meta 拉取；容器处理状态、Page Publishing Authorization、24h 速率/规格/轮播限制待核；敏感媒体不得用公开抓取 URL | `media_type, asset, caption, container_type` | `STAGING_NOT_AUTHORIZED` |

官方来源 URL 完整列在注册表每项的 `official_sources`。用户提供的信息是辅助证据，不足以把任一平台标成已验证。

## 3. 安全关键行为

- **微信公众号**：不是把账号密码交给服务；使用授权、已有素材/草稿、发布事件、审核/撤回/归档和人工接管。认证主体不满足时要求老板处理账号资格，不绕过。
- **小红书**：扫码授权不能把 `device_code` 暴露到浏览器二维码或日志；公开 OAuth 文档不能推出发布权。
- **YouTube**：创建草稿前显式写 `privacy_status`；默认值、通知订阅者与 made-for-kids 自声明均由任务/审批明确，不继承危险默认。
- **TikTok**：审核前只做平台允许的私密/草稿试验，不把 `video.upload` 说成 Direct Post。
- **Instagram**：如走公网媒体拉取，必须确认公开可访问性与素材授权；敏感素材不能因省事放公共 URL，若平台无私有媒体通道则该路径失败（可人工接管，但需审批）。
- **抖音**：能力权限不仅要应用存在；话题、@、小程序或 POI 需实测对应 scope，风控/审核由人工处理。

## 4. 平台约束如何被代码使用

`integrations/stage-control/control-plane.mjs` 中 `checkLimits()` 已支持 `allowed_media_types, max_length{字段:最大字符}, max_duration_seconds, max_file_bytes, allowed_aspect_ratios, requires_public_fetchable_media, allowed_privacy_statuses, requires_page_publishing_authorization`；这是对未来**已收集并经 staging 验证**约束的执行器，不代表当前 YAML 有实测数值。`evaluatePublishGate` 会因所有平台 `staging_verified:false`、账号未验证而拒绝；针对未知字段和 `integration_assertions` 声明只作显式记录，不猜规则。

## 5. 尚缺证据

每平台至少还需要：官方文档版本/抓取时间、实际获批 scope 与体验账号、无害测试草稿/私密发布回执、限制边界测试、失败与重试/撤回核对、真实任务与审计链。当前缺口数为 6/6 平台、6 个账号均 `NOT_TESTED`，真实调用/发布 0。
