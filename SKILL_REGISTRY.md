# Skill Metadata Registry

Generated from workspace skills inventory + system skills inventory. Purpose: give the main agent a single lookup table to match task descriptions to the correct skill, identify conflicts/overlaps, and route efficiently — cutting discovery overhead flagged in the self-improvement reports.

## Legend
- **Tier**: core (system-installed, always available) | workspace (personal workspace skills) | project (7zi project skills)
- **Conflict**: skills that overlap and may compete for the same task
- **Model note**: any model preference/fallback hint

| Skill | Tier | Description | Triggers / use when | Conflict with | Model note |
|-------|------|-------------|---------------------|---------------|------------|
| clawhub | core | Search, install, update, publish agent skills from clawhub.com | Skill discovery, sync to specific version, publish new skill | skill-creator | — |
| gog | core | Google Workspace CLI (Gmail, Calendar, Drive, Contacts, Sheets, Docs) | Gmail/Calendar/Drive/Sheets/Docs access | email (workspace) | — |
| healthcheck | core | Host security hardening & risk-tolerance config; OpenClaw cron scheduling | Security audits, firewall/SSH/update hardening, periodic checks | auto-optimize, proactive-decision | — |
| node-connect | core | Diagnose node connection/pairing failures (Android/iOS/macOS) | QR/setup fail, bootstrap token invalid, gateway.bind, Tailscale | — | — |
| session-logs | core | Search/analyze session logs with jq | Review older/parent conversations | — | — |
| skill-creator | core | Create/edit/improve/audit AgentSkills (SKILL.md, scripts/, references/) | Author new skill, tidy/restructure skill, validate against spec | clawhub (publish path overlaps) | — |
| tmux | core | Remote-control tmux sessions (keystrokes + pane scrape) | Interactive CLIs, TTY-required tools | — | — |
| video-frames | core | Extract frames/short clips from videos using ffmpeg | Video frame extraction | shipin-zimu-tiqu (video-related overlap) | — |
| weather | core | Current weather + forecasts via wttr.in/Open-Meteo | Weather queries (NOT historical/severe alerts) | — | — |
| auto-optimize | workspace | Auto system perf optimization: cache eviction, disk thresholds, log cleanup | Disk space warnings, slow response, periodic maintenance, log cleanup | healthcheck, proactive-decision | — |
| clawmail | workspace | 7zi email: Gmail send/receive + AI auto-reply, summaries | Send/receive email, auto-reply, email summary | gog (email overlap), sequenzy-email-marketing | — |
| evomap | workspace | Evomap Gateway: node registration, heartbeat, Gene/Capsule publish, task claiming via GEP-A2A | Agent-world interoperability, Evomap Hub communication | — | — |
| multi-model-switcher | workspace | Multi-model switching, smart model selection, cost optimization | Task-type model selection, model comparison, cost control | — | Model routing layer |
| notification-center | workspace | Unified multi-channel notifications (Email/Telegram/Webhook/DingTalk/Feishu/WeCom) | Template management, frequency control, user preferences | clawmail (email overlap) | — |
| proactive-decision | workspace | Proactive decision: situation analysis, suggestions, problem prediction | System monitoring/alerting, auto-optimization decisions, predictive prevention | healthcheck, auto-optimize | — |
| academic-figures | project | Publication-ready scientific figures (42 chart types, 9 themes, 600dpi) | Paper/submission figures, data-to-charts, batch re-render | aesthete-agent (visual overlap) | — |
| aesthete-agent | project | Color palette, frontend aesthetics, UI color schemes (WCAG, 119-palette lib) | UI/HTML color, SVG slides, chart colors, poster design | academic-figures (chart overlap) | — |
| botkelp | project | Scaffold production Next.js app from verified CI-green components via remote MCP | New app/SaaS/dashboard/store/CRUD from scratch | — | — |
| conto-hermes | project | Check payments/stablecoin transfers/paid API calls against spending policy | Payment approval, policy enforcement, admin SDK | — | — |
| email | project | Gmail integration (gog wrapper): send/list/get | Quick Gmail ops | gog, clawmail | — |
| open-edge-network | project | Verifiable machine clearinghouse: Screen/Attest/Prove, Execution Passports, sandbox | Pre-execution firewall, spend caps, human approval gate, OSINT | — | — |
| sequenzy-email-marketing | project | Operate Sequenzy email marketing: campaigns, sequences, templates, lists | Campaign lifecycle, A/B tests, subscriber mgmt, delivery stats | clawmail, notification-center | — |
| shipin-zimu-tiqu | project | Video subtitle extraction via Qwen (removes filler words, custom style) | Short-video rewrite, meeting notes, course breakdown, live recap | video-frames (video overlap) | — |

## Routing heuristics (task → skill)
- **Skill management** (create/install/publish/audit) → skill-creator; clawhub for install/publish/sync
- **Security / hardening / monitoring** → healthcheck; auto-optimize for resource cleanup
- **Email** → gog for full Google Workspace; clawmail for 7zi/Gmail auto-reply; sequenzy-email-marketing for campaigns
- **Notifications** → notification-center for multi-channel; clawmail/sequenzy for email-specific
- **Video** → video-frames for frame extraction; shipin-zimu-tiqu for subtitle transcription
- **Charts / figures** → academic-figures; aesthete-agent for chart colors
- **Colors / UI aesthetics** → aesthete-agent
- **Next.js scaffolding** → botkelp
- **Payments / policy** → conto-hermes
- **Model selection / cost** → multi-model-switcher
- **Agent-world / ACP** → evomap
- **Pre-execution safety / spend caps** → open-edge-network

## Known conflicts to resolve
1. healthcheck vs auto-optimize vs proactive-decision — all touch system health/perf; add priority metadata to SKILL.md
2. gog vs email vs clawmail vs sequenzy-email-marketing — email domain overlap; route by channel (Gmail API vs 7zi vs marketing campaign)
3. aesthete-agent vs academic-figures — both produce visuals; route by purpose (UI/brand vs publication data)
4. video-frames vs shipin-zimu-tiqu — both video; route by output (frames vs subtitles)
5. clawhub vs skill-creator — both manage skills; route by action (install/publish = clawhub; author/audit = skill-creator)

## Open action items
- Add priority + conflict metadata to each SKILL.md in workspace/skills/
- Build keyword→skill mapping index for subagent task dispatch
- Periodically re-sync this registry as new skills are installed via clawhub
