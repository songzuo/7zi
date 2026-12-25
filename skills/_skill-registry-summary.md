# Skill Registry Quick Reference

**2-second lookup** for task → skill mapping. Keep near session state.

| If your task is about... | Use this skill first... |
|--------------------------|-------------------------|
| Scientific figures/charts | `academic-figures` |
| UI color palette / WCAG contrast | `aesthete-agent` |
| Scaffold Next.js app | `botkelp` |
| Payment policy check | `conto-hermes` |
| Simple Gmail send/list/get | `email` |
| Spend caps / sandbox / OSINT | `open-edge-network` |
| Email marketing (campaigns/sequences) | `sequenzy-email-marketing` |
| Video → clean transcript | `shipin-zimu-tiqu` |
| Google Workspace (Gmail/Calendar/Drive) | `gog` |
| Security hardening / SSH / firewall audit | `healthcheck` |
| Author/improve/audit a skill | `skill-creator` |
| Install/sync/publish a skill (clawhub) | `clawhub` |

**Conflicts to avoid (declare intent):**  
- auto-optimize vs healthcheck vs proactive-decision → scope explicitly  
- email vs sequenzy-email-marketing → use specific one  
- clawhub vs skill-creator → install vs author

**Use `grep -i "<keyword>" /root/.openclaw/workspace/skills/_skill-registry-summary.md`** for quick search from CLI.