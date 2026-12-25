# Skill Metadata Registry

Auto-generated registry for fast skill selection.  
Maps task keywords → recommended skill(s), with conflict notes and per-skill costs.

## Workspace Skills

| Skill | Trigger keywords | Best for | Avoid when | Cost/Risk |
|-------|-----------------|----------|------------|-----------|
| academic-figures | chart, figure, plot, heatmap, forest, KM survival, ROC, PRISMA, venn, publication, TIFF, 600dpi | Data → publication-quality scientific figures | Business dashboards, slide decoration, text-only tasks | Local, low cost; Python dependency |
| aesthete-agent | color palette, UI色调, WCAG, color-blind, visualizer, frontend aesthetics, OKLCH | Color scheme generation & UI aesthetic validation | Pure text layout, translation, copywriting | Offline stdlib; low cost |
| botkelp | Next.js app, SaaS MVP, dashboard, storefront, CRUD, Supabase, Stripe | Scaffolding new Next.js apps with wired components | Rewriting existing codebases | Remote MCP; paid component purchase |
| conto-hermes | payment, transfer, stablecoin, spending policy, API call | Checking payments against buyer policy before spending | Tasks without payment intent; no CONTO_SDK_KEY | External API; requires curl/jq/python3 |
| email | Gmail, send email, read inbox, 邮件 | Gmail send/list/get via gog CLI | Non-Gmail providers; rich email marketing (use Sequenzy) | Requires gog + account config |
| open-edge-network | attestation, execution passport, spend cap, firewall, sandbox, OSINT, certificate | Trust/verification for sub-agents & cron jobs; spend caps | General-purpose scripting; no CAELARA_KEY | 3 free calls, then $5+ pay-as-you-go |
| sequenzy-email-marketing | campaign, sequence, subscriber, A/B test, transactional email, deliverability | Full email marketing lifecycle via Sequenzy | Simple one-off Gmail sends (use email skill) | Requires sequenzy login / API key |
| shipin-zimu-tiqu | 视频转文字, 字幕提取, 会议纪要, 课程拆解, 直播复盘, 采访整理, 短视频二创 | Video/audio → clean transcript via Qwen model | Non-video content; no GUAIKEI_API_TOKEN | External API token required |

## System Skills (/usr/lib/node_modules/openclaw/skills/)

| Skill | Trigger keywords | Best for | Avoid when |
|-------|-----------------|----------|------------|
| clawhub | skill search, install, update, publish, clawhub CLI | Managing OpenClaw skills lifecycle | Runtime task execution |
| gog | Gmail, Calendar, Drive, Sheets, Docs, Contacts | Google Workspace operations | Non-Google services |
| healthcheck | security audit, firewall, SSH, updates, risk posture, version status | Host hardening & risk-tolerance config | App-level feature work |
| node-connect | QR setup, pairing, Android/iOS/macOS companion, Tailscale, gateway.bind | Device pairing & connection troubleshooting | General networking |
| session-logs | search session logs, jq, history analysis | Analyzing own session transcripts | Real-time task execution |
| skill-creator | create skill, audit skill, tidy skill, SKILL.md, restructure | Authoring/improving AgentSkills | Using existing skills |
| tmux | remote-control tmux, send keystrokes, scrape pane | Interactive CLI session control | Batch/non-interactive commands |
| video-frames | extract frames, clips, ffmpeg | Video frame/clip extraction | Full video transcription (use shipin-zimu-tiqu) |
| weather | current weather, forecast, temperature | Weather lookup via wttr.in/Open-Meteo | Historical/severe-weather analysis |

## Known Conflicts & Overlaps

- **auto-optimize / healthcheck / proactive-decision**: All touch system health & performance. Prefer `healthcheck` for security/hardening audits, `auto-optimize` for cache/disk cleanup, `proactive-decision` for automated optimization decisions. Declare intent explicitly to avoid double-execution.
- **clawhub / skill-creator**: Both manage skills. Use `skill-creator` to author/review a skill's internals; use `clawhub` to install/sync/publish from clawhub.com.
- **email / sequenzy-email-marketing**: Both email-related. Use `email` for simple Gmail send/list/get; use `sequenzy-email-marketing` for campaigns, sequences, subscribers, A/B tests.

## Selection Heuristic (for main agent routing)

1. **Data → figure/chart** → `academic-figures`
2. **Color / UI aesthetics** → `aesthete-agent`
3. **New app scaffold** → `botkelp`
4. **Payment / policy check** → `conto-hermes`
5. **Gmail simple ops** → `email`
6. **Trust / spend-cap / sandbox** → `open-edge-network`
7. **Email marketing lifecycle** → `sequenzy-email-marketing`
8. **Video → transcript** → `shipin-zimu-tiqu`
9. **Google Workspace** → `gog`
10. **Security hardening** → `healthcheck`
11. **Skill authoring** → `skill-creator`
12. **Skill install/sync/publish** → `clawhub`

When two skills match, load the more specific one first (e.g., `sequenzy-email-marketing` over a generic email tool; `aesthete-agent` over generic color advice).