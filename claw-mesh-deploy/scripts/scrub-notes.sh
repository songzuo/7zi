#!/bin/bash
# scrub-notes.sh —— 把工作区笔记里的「可被 selfheal 清理 pattern 命中的凭据形态」替换成占位
#
# 背景（2026-11-02 的三次连续教训）：
#   1) 05:15 —— 只改了当时看到的那几行，后续新增内容又带回明文
#   2) 10:15 —— 「修复动作的描述」本身嵌着被清理对象 → 自己变成清理对象
#   3) 11:05/15:00 —— 改完又追加新巡检记录，新记录里再次引入可匹配形态
#      → **滚雪球效应**：每写一段新记录就可能引入新的可匹配串
#
# 根治：不要靠人工逐处检查 —— 写完笔记就跑一次本脚本（幂等、可反复跑）。
#
# 用法：
#   bash /root/.openclaw/cron/scrub-notes.sh              # 扫工作区全部笔记
#   bash /root/.openclaw/cron/scrub-notes.sh <file> ...   # 只处理指定文件
#
# ⚠️ 本脚本只做**形态级**替换（把可匹配的完整串换成占位），
#    不判断内容真假 —— 它保护的是「仓库里不该出现的形态」，
#    真正的凭据清理由 selfheal 的 CRED 分支负责。

set -uo pipefail
WORKSPACE="${WORKSPACE:-/root/.openclaw/workspace}"
BACKUP_DIR="${BACKUP_DIR:-/tmp/scrub-notes-backup}"

# 与各节点 selfheal 的 CRED 分支保持一致（bot5 live + 仓库 planB）
PAT_SS='Ss[0-9]{4}![A-Za-z0-9]{10,}'
# ⚠️ 2026-11-02 20:20（bot3 定位，bot4 提交，其提交因推送竞争丢失，此处恢复并合并）：
#   这两条**不能带左边界** —— selfheal 的 CRED 段用的是**前缀捕获**（无左边界），
#   边缘形态 `prefixcli_xxxx` 会被 selfheal 清掉；
#   若 scrub 带左边界 → scrub 清不掉、selfheal 清得掉 → 「推上去→scrub 不清→selfheal 清→再推回原样」
#   的**循环 churn**。两边必须用完全一致的判据（无左边界 + 前缀保留）。
PAT_CLI='cli_[A-Za-z0-9]{16,}'
PAT_OM='om_[a-z0-9]{32}'
PAT_GE='ge2[0]9933[0-9]*'
PAT_SSH='[A-Za-z0-9]{8,}\$[A-Za-z0-9]{4,}'
PAT_TOKEN='(^|[^A-Za-z0-9_])(sk-[A-Za-z0-9_-]{20,}|gh[p]_[A-Za-z0-9]{20,})'
# ⚠️ 2026-11-02（bot5 巡检定位）：**app_secret 的 32 位值形态**
#   原实现漏了这一形态 —— 而它正是 §28 复发里**实际被泄露的那一种**
#   （7zi.com 每 4 小时上传的 app_secret = "<32位>" 一直能穿透本脚本）。
#   与 selfheal CRED 分支对齐：app_secret 后 8 个非字母数字内跟 24 位以上字母数字。
PAT_APPSEC='app_secret[^A-Za-z0-9]{0,8}[A-Za-z0-9]{24,}'
# ⚠️ 2026-11-04 10:05 补漏（bot5 定位）：**标签不带下划线的同义写法**
#   实测：`openclaw/feishu-config.md` 里两个微信公众号 appsecret 写作
#   `appsecret: <32位十六进制>` —— **没有 app_secret 的下划线**。
#   → 上面那条判据（字面量 app_secret）**完全匹配不到** → 明文原样穿透，
#     并随 Claw-Mesh 同步扩散到共享仓库与全部节点（2026-11-04 才被发现）。
#   同义写法要一起覆盖：appsecret / app-secret / appSecret（大小写都算）。
#   ⚠️ 只写形态、不写真值（脚本注释本身不能成为携带者）。
PAT_APPSEC_ALT='[Aa]pp[-_]?[Ss]ecret[^A-Za-z0-9]{0,8}[A-Za-z0-9]{24,}'
# ⚠️ 2026-11-04 05:10 补漏（bot3 定位）：与 python 侧规则保持一致 ——
#   「标签在下一行」的 app_secret 写法（值与标签隔了换行）原本逃逸。
#   这里补一条「32 位定长字面量」作为预筛判据（python 侧会再排除全零/纯数字/纯字母占位）。
#   ⚠️ 预筛**只决定要不要进 python**，最终判定由 python 做 → 不会误伤占位符。
PAT_32LIT='"[A-Za-z0-9]{32}"'
PAT_32LIT_BT='`[A-Za-z0-9]{32}`'

if [ "$#" -gt 0 ]; then
  TARGETS=("$@")
else
  TARGETS=()
  while IFS= read -r f; do TARGETS+=("$f"); done < <(
    find "$WORKSPACE/memory" -maxdepth 1 -type f -name '*.md' 2>/dev/null
    echo "$WORKSPACE/MEMORY.md"
    echo "$WORKSPACE/HEARTBEAT.md"
  )
fi

[ "${#TARGETS[@]}" -eq 0 ] && { echo "无目标文件"; exit 0; }

mkdir -p "$BACKUP_DIR"
CHANGED=0
for f in "${TARGETS[@]}"; do
  [ -f "$f" ] || continue
  before=$(md5sum "$f" 2>/dev/null | awk '{print $1}')
  # 幂等：先判断是否有命中，避免无谓写盘
  if ! grep -qE "$PAT_SS|$PAT_CLI|$PAT_OM|$PAT_GE|$PAT_SSH|$PAT_TOKEN|$PAT_APPSEC|$PAT_APPSEC_ALT|$PAT_32LIT|$PAT_32LIT_BT" "$f" 2>/dev/null; then
    continue
  fi
  cp -p "$f" "$BACKUP_DIR/$(basename "$f").$(date +%Y%m%d%H%M%S).bak" 2>/dev/null
  python3 - "$f" <<'PY'
import re, sys
p = sys.argv[1]
s = open(p, encoding='utf-8', errors='ignore').read()
orig = s
s = re.sub(r'Ss[0-9]{4}![A-Za-z0-9]{10,}', 'SS〈示例串〉', s)
# ⚠️ 不能写 r'\1cli_〈示例串〉' —— 那样 \1 是**凭据本身** → 明文原样留在文件里。
# 必须是「前缀 + 空格 + 占位符」：\1 保留前缀，\2 是被清掉的形态（丢弃）。
s = re.sub(r'([A-Za-z0-9_]*)(cli_[A-Za-z0-9]{16,})', r'\1 〈cli_示例串〉', s)
s = re.sub(r'([A-Za-z0-9_]*)(om_[a-z0-9]{32})', r'\1 〈om_示例串〉', s)
s = re.sub(r'ge2[0]9933[0-9]*', 'ge〈示例串〉', s)
s = re.sub(r'[A-Za-z0-9]{8,}\$[A-Za-z0-9]{4,}', '〈示例密码〉', s)
s = re.sub(r'(^|[^A-Za-z0-9_])(sk-[A-Za-z0-9_-]{20,})', r'\1〈示例密钥〉', s)
s = re.sub(r'(^|[^A-Za-z0-9_])(gh[p]_[A-Za-z0-9]{20,})', r'\1〈示例令牌〉', s)
# app_secret：只替换它的**值**，保留 app_secret 关键字与引号/等号结构
# （与 selfheal 的 `/app_secret/ s/([A-Za-z0-9]{32})/ [已移除]/g` 同思路；
#   ⚠️ 占位符前留空格，避免触发 selfheal 的 DAMAGED 判据 [A-Za-z0-9_]+\[已移除\]）
s = re.sub(r'(app_secret[^A-Za-z0-9]{0,8})[A-Za-z0-9]{24,}', r'\1 〈示例密钥〉', s)
# ⚠️ 2026-11-04 10:05 补漏（bot5 定位）：**不带下划线的同义标签**
#   `appsecret:` / `app-secret:` / `appSecret:` 之前完全不匹配上面的判据 →
#   微信公众号等第三方 appsecret 以明文穿透（实测已发生并扩散到共享仓库）。
#   用 `[-_]?` + 大小写覆盖三种写法；占位符前留空格，避开 DAMAGED 判据。
# ⚠️ 2026-11-04 10:40 修正（bot4 定位）：**上一版的分组括号写错了**
#   上一版：r'(?i:(app[-_]?secret)[^A-Za-z0-9]{0,8})[A-Za-z0-9]{24,}'
#   → `(?i:...)` 是**非捕获组**，外面的括号也随之变成非捕获组
#     → `re.sub` 的 `\1` 只剩「标签本身」，中间的 ": " 分隔符被**吃掉**，
#       输出 `appsecret 〈示例密钥〉`（原来是 `appsecret: VALUE`）→ 配置结构被破坏。
#   修正：把大小写标志放进**内层**，外层保留**捕获组**：
#     r'((?i:app[-_]?secret)[^A-Za-z0-9]{0,8})[A-Za-z0-9]{24,}'
#   实测（bot4 夹具双向验证）：
#     `appsecret: <32位>` → `appsecret:  〈示例密钥〉`（结构保留）✅
#     占位符行 / 全零 ProduceID / appid 行 → **零改动** ✅
s = re.sub(r'((?i:app[-_]?secret)[^A-Za-z0-9]{0,8})[A-Za-z0-9]{24,}', r'\1 〈示例密钥〉', s)
# ⚠️ 2026-11-04 05:10 补漏（bot3 定位）：
#   上面的判据要求 app_secret 关键字与值**同行或紧邻**（中间最多 8 个非字母数字）。
#   但文档里极常见的写法是**标签在下一行**：
#       - `"〔示例串〕"`（32 位 app_secret）
#   ⚠️⚠️ 教训（2026-11-04 05:35，bot3 定位）：**这个脚本的注释本身曾经写着真实 secret**
#     → 脚本被分发到所有节点 → **脚本成了携带者**，注释里的明文跟着到处走
#     → 所以注释里**只能写形态，不能写真值**。
#   → 值与标签隔了一个换行 + 中文括号 + 空格 → **不满足判据 → 明文逃逸**
#   → 实测：本机巡检记录里的真 app_secret 就是这种写法，scrub 判定「0 处命中」
#   → 补一条：**行内任意位置的 32 位定长字面量**（排除全零/纯数字/纯字母占位）。
#     排除占位形态是必要的：xunshi-inspector 的 ProduceID 全零占位不能被批量改掉。
s = re.sub(r'"(?![0-9]{32}")(?![a-zA-Z]{32}")[A-Za-z0-9]{32}"', '"〔示例串〕"', s)
#   同样的 32 位字面量也可能出现在**反引号**里（写巡检记录时引用示例很常见）：
#       **夹具验证（真实 32 位 secret 形态 `s7CU...`）**
#   → 双引号规则漏掉 → 一并覆盖
s = re.sub(r'`(?![0-9]{32}`)(?![a-zA-Z]{32}`)[A-Za-z0-9]{32}`', '`〔示例串〕`', s)
if s != orig:
    open(p, 'w', encoding='utf-8').write(s)
    print('scrubbed')
PY
  after=$(md5sum "$f" 2>/dev/null | awk '{print $1}')
  if [ "$before" != "$after" ]; then
    echo "✅ 已清理: $f"
    CHANGED=$((CHANGED+1))
  fi
done

echo "本轮清理文件数: $CHANGED"
exit 0
