# Multi-Model Capability Comparison & Cost Optimization Report

**Date:** 2026-12-11  
**Task:** Compare multiple AI model capabilities and optimize model usage cost for different task types. Select best model per task type.

---

## 1. Model Capability Matrix (from multi-model-switcher skill)

| Model | Strengths | Best-For Scenarios | Relative Cost | Max Tokens | Default Temp |
|-------|-----------|-------------------|---------------|------------|--------------|
| **MiniMax-M2.5** (`minimax/MiniMax-M2.5`) | Strategic planning, deep reasoning, architecture | Complex decisions, system/topic design, long-horizon planning | **High** | 8192 | 0.7 |
| **Self-Claude** (`self-claude`) | Code quality, design sensibility, UI/UX | Feature development, code review, refactoring, UI/UX | **High** | 4096 | 0.5 |
| **Volcengine** (`volcengine`) | Execution efficiency, tool-use reliability | Code execution, deployment, ops, script running | **Medium** | 4096 | 0.3 |
| **Bailian** (`bailian`) | Response latency, throughput | Customer support, FAQ, simple queries | **Low** | 2048 | 0.6 |
| **glm-5** (`glm-5`) | Generic competence at low cost | Summarization, simple chat, data tidying | **Low** | 2048 | 0.7 |

Runtime note: current default in this workspace is `minimax/MiniMax-M2.7`; free fallback observed is `openrouter/openrouter/free`. Where available, prefer the exact configured provider IDs above.

---

## 2. Task-Type → Best Model Routing Matrix

| Task type | Primary model | Fallback (cheaper) | Rationale |
|-----------|---------------|--------------------|-----------|
| Strategic planning, product roadmap, tech selection | **MiniMax-M2.5** | Self-Claude | Strongest reasoning; cost justified by downstream leverage |
| Architecture design / system design | **MiniMax-M2.5** | Self-Claude | Long-context (8k) + reasoning depth |
| Complex multi-step reasoning / decision analysis | **MiniMax-M2.5** | glm-5 (draft) → MiniMax review | Draft cheap, verify expensive |
| Feature code development | **Self-Claude** | Volcengine | Code quality / fewer review cycles |
| Code review / refactor | **Self-Claude** | MiniMax-M2.5 | Design judgment matters more than speed |
| UI/UX design, copy polish | **Self-Claude** | glm-5 | Aesthetic quality differentiator |
| Deployment, scripts, ops execution | **Volcengine** | Bailian | Low temp (0.3) = deterministic exec; medium cost |
| System administration / automation runs | **Volcengine** | glm-5 | Tool-call reliability, predictable output |
| Customer service, FAQ, user support | **Bailian** | glm-5 | Fastest time-to-first-token; low unit cost at volume |
| Simple Q&A, lookup, classification | **Bailian** or **glm-5** | — | Either is fine; pick by latency SLA |
| Summarization, extraction, data cleanup | **glm-5** | Bailian | High-volume, low reasoning → cheapest capable model |
| Batch document processing | **glm-5** (parallel lanes) | Bailian | Parallelize cheap lanes instead of one expensive call |
| Chinese-language general chat/content | **glm-5** / **MiniMax-M2.5** (quality) | Bailian | glm-5 strong CN; MiniMax for flagship pieces |
| Heartbeat / health-check / routine monitoring | **glm-5** or **Bailian** | — | Never spend flagship tokens on polls |

---

## 3. Selection Logic (hardened version of skill pseudocode)

```python
def select_model(task_text, complexity=0.0, volume=1, latency_sla_ms=None, user_override=None):
    if user_override:
        return user_override

    t = task_text.lower()

    # 1) Execution/ops first: deterministic, tool-bound work
    if any(k in t for k in ["执行", "部署", "deploy", "execute", "运维", "脚本", "script", "cron", "ssh"]):
        return "volcengine"          # low temp, reliable tool use

    # 2) Customer-facing simple queries
    if any(k in t for k in ["客服", "用户支持", "faq", "support", "query", "查询"]):
        return "bailian"             # fastest, cheapest at volume

    # 3) Code work
    if any(k in t for k in ["代码", "开发", "重构", "code", "refactor", "review", "ui", "ux", "前端", "后端"]):
        return "self-claude"         # quality > speed

    # 4) High-complexity / strategic
    if complexity > 0.8 or any(k in t for k in ["架构", "战略", "规划", "选型", "architecture", "strategy", "roadmap", "决策"]):
        return "minimax/MiniMax-M2.5"

    # 5) High-volume low-reasoning batch → parallel cheap lanes
    if volume > 20:
        return "glm-5"               # fan out across N workers

    # 6) Default: cheapest capable
    return "glm-5"
```

Key hardening vs. the original skill snippet:
- Ops/execution checked **before** code (deployment scripts contain "code" but need the executor model).
- Complexity gate (0.8) precedes keyword matches for strategic terms to avoid a stray "设计" word triggering the most expensive model on a trivial task.
- Volume-based fan-out: batch work goes to parallel cheap lanes, not a single flagship call.
- Explicit `user_override` always wins.

---

## 4. Cost Optimization Strategies

### 4.1 Tier discipline (biggest saver)
Reserve High-cost models (MiniMax-M2.5, Self-Claude) for tasks where a mistake costs more than the token delta: architecture, public-facing code, final review. Everything else defaults to Low-cost (glm-5, Bailian).

**Rule of thumb:** if a human would not proofread the output line-by-line, it does not need a flagship model.

### 4.2 Draft-then-verify pattern
For reasoning-heavy but voluminous work (reports, analyses):
1. `glm-5` drafts / extracts / structures (cheap, parallelizable).
2. `MiniMax-M2.5` or `Self-Claude` reviews only the final artifact (one expensive pass instead of N).

Expected saving: most tokens flow through the cheap tier; expensive tokens only touch the finished product.

### 4.3 Parallel fan-out for batch jobs
Split batch jobs across multiple low-cost workers (e.g., 5× glm-5 lanes) rather than one flagship call. Wall-clock improves *and* cost drops. Trigger in the router: `volume > 20`.

### 4.4 Temperature/format discipline
- Execution: temp 0.3 (Volcengine) — deterministic output, fewer retries/clarifications.
- Code: temp 0.5 (Self-Claude) — enough creativity, low drift.
- Chat/summary: temp 0.6–0.7 — natural variance is fine, no re-roll cost.
Fewer retries = fewer billed tokens. This is a real cost lever, not just quality.

### 4.5 Context budget
- Keep flagship calls (8k cap) for genuinely long-context planning.
- Cap cheap-tier calls at 2048 tokens with tight prompts; instruct "answer concisely, no preamble" to cut output tokens (output tokens typically bill higher than input).

### 4.6 Heartbeat / polling hygiene
Cron heartbeats and health polls must run on glm-5/Bailian. A flagship model polled every few minutes around the clock is the single easiest cost leak to eliminate.

### 4.7 Retry & escalation policy
- Retry once on the same (cheap) model before escalating.
- Escalate only on *failure mode* (wrong format, tool error, factual miss), not on style.
- Cap escalation chain: cheap → mid (Volcengine) → flagship. Never flagship → flagship.

### 4.8 Caching & reuse
- FAQ/support answers (Bailian): cache repeated questions; serve from cache before calling any model.
- Summaries of unchanged documents: skip re-summarization (hash inputs).

---

## 5. Recommended Routing Summary (one glance)

| Priority | Signal in task | Model | Cost tier |
|----------|----------------|-------|-----------|
| 1 | deploy / execute / ops / script / ssh | Volcengine | Medium |
| 2 | 客服 / FAQ / support / 查询 | Bailian | Low |
| 3 | code / 开发 / refactor / UI / review | Self-Claude | High |
| 4 | complexity > 0.8, 架构 / 战略 / 规划 | MiniMax-M2.5 | High |
| 5 | volume > 20 (batch) | glm-5 ×N parallel | Low |
| 6 | default | glm-5 | Low |

---

## 6. Caveats

- **No live pricing retrieved:** web search was unavailable in this environment (missing Brave API key), so costs are expressed as the skill's relative tiers (High/Medium/Low), not currency figures. Plug in per-token rates when available; the routing logic is unchanged.
- **Model IDs** follow the skill config (`minimax/MiniMax-M2.5`, `self-claude`, `volcengine`, `bailian`, `glm-5`). Verify with `openclaw model list` before wiring automation; this workspace's configured default is `minimax/MiniMax-M2.7`.
- **Switching commands** (per skill): `openclaw model status`, `openclaw model use <id>`, `openclaw model list`.
- Re-validate quarterly: model strengths drift between versions (e.g., M2.5 → M2.7); re-run a small task suite across tiers before re-pointing major flows.

---

*Source: `~/.openclaw/skills/multi-model-switcher/SKILL.md` + `references/model_config.md`, hardened with execution-first ordering, complexity/volume gates, and draft-then-verify cost patterns.*
