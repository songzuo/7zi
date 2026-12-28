/**
 * R348-A：守卫「豁免腐化」检测的共享纯函数（零依赖，只用 node 内置能力）。
 *
 * 背景（问题根因）：
 *   质量门禁脚本普遍用「豁免清单」（AUTO_EXEMPT_FILES / FILES）把已知问题挡在门外。
 *   这类清单一旦积压就没人清理 —— 清单条目对应的代码早已修好，条目却还留在那里。
 *   结果是：**守卫表面在跑，实际约束力被空白条目悄悄稀释**，
 *   而「清单是否还与现实一致」没有任何机器检测 —— 只有人记得清理时才看得见。
 *
 * 本模块提供两个可复用的判定口径（纯函数，无 IO，便于单测）：
 *
 *   ① detectStaleExemptions(entries)
 *      判定一份「按整条路径精确匹配」的豁免清单里哪些条目已经**腐化（stale）**：
 *        - file-missing  : 条目指向的文件在仓库里已不存在；
 *        - not-scanned   : 文件还在，但已不在守卫的扫描范围内（搬家/改名）；
 *        - no-hits       : 文件仍在扫描范围内，但**真实代码行**里已无任何命中
 *                          （注释里的字面量不算命中 —— 词法层已剥离注释）。
 *      腐化条目**绝不自动删除**：删清单是破坏性操作，会让守卫突然对历史文件变红。
 *      只做「检测 + 报告 + 给出建议命令」。
 *
 *   ② detectListDrift(declared, discovered)
 *      判定两份口径（手工声明清单 vs 自动发现结果）之间的漂移：
 *        - declaredMissing   : 声明了但自动发现里没有（可能文件已删/已不再用图）；
 *        - discoveredUndeclared: 自动发现了但没声明（仅信息，默认不判红）。
 *
 * 退出码口径（供各守卫脚本自行套用）：
 *   - 腐化**只报告**（默认）→ 不改变既有门禁退出码，保持向后兼容；
 *   - 腐化**判红**（显式开关）→ 退出码非 0，让 CI 能把「豁免腐化」当门禁。
 */

/** 腐化原因常量（字符串字面量，便于报告与单测断言）。 */
export const STALE_REASON = {
  FILE_MISSING: 'file-missing',
  NOT_SCANNED: 'not-scanned',
  NO_HITS: 'no-hits',
};

/** 腐化原因的中文说明（报告用）。 */
export const STALE_REASON_TEXT = {
  [STALE_REASON.FILE_MISSING]: '文件已不存在',
  [STALE_REASON.NOT_SCANNED]: '文件已不在扫描范围内',
  [STALE_REASON.NO_HITS]: '文件内已无任何真实命中',
};

/**
 * 判定豁免清单里哪些条目已腐化。
 *
 * @param {Array<{file:string, exists?:boolean, scanned?:boolean, hits?:number}>} entries
 *        每个条目：file = 清单里的整条相对路径；
 *        exists = 文件在磁盘上是否存在（默认视为存在）；
 *        scanned = 文件是否落在守卫的扫描范围内（默认视为在）；
 *        hits   = 该文件在真实代码行上的命中数（默认 0）。
 * @returns {{stale: Array<{file:string, reason:string, hits:number}>, active: Array<{file:string, hits:number}>}}
 */
export function detectStaleExemptions(entries) {
  const stale = [];
  const active = [];
  for (const entry of entries ?? []) {
    const file = entry.file;
    const hits = Number.isFinite(entry.hits) ? entry.hits : 0;
    const record = { file, hits };
    if (entry.exists === false) {
      stale.push({ ...record, reason: STALE_REASON.FILE_MISSING });
      continue;
    }
    if (entry.scanned === false) {
      stale.push({ ...record, reason: STALE_REASON.NOT_SCANNED });
      continue;
    }
    if (hits === 0) {
      stale.push({ ...record, reason: STALE_REASON.NO_HITS });
      continue;
    }
    active.push(record);
  }
  return { stale, active };
}

/**
 * 判定「声明清单」与「自动发现结果」之间的漂移。
 *
 * @param {string[]} declared 手工声明的清单
 * @param {string[]} discovered 自动发现的结果
 * @returns {{declaredMissing:string[], discoveredUndeclared:string[]}}
 */
export function detectListDrift(declared = [], discovered = []) {
  const discoveredSet = new Set(discovered);
  const declaredSet = new Set(declared);
  return {
    declaredMissing: [...declared].filter((f) => !discoveredSet.has(f)),
    discoveredUndeclared: [...discovered].filter((f) => !declaredSet.has(f)),
  };
}

/**
 * 把腐化条目渲染成报告行。
 *
 * @param {Array<{file:string, reason:string, hits:number}>} stale
 * @param {{title?:string}} [opts]
 * @returns {string[]}
 */
export function formatStaleLines(stale, opts = {}) {
  const title = opts.title ?? '腐化豁免（stale）';
  if (!stale || stale.length === 0) return [`${title}: 0`];
  const lines = [`${title}: ${stale.length}`];
  for (const s of stale) {
    const text = STALE_REASON_TEXT[s.reason] ?? s.reason;
    lines.push(`  - ${s.file}  [${s.reason}] ${text}`);
  }
  return lines;
}

/**
 * 把漂移结果渲染成报告行（默认全为信息，不判红）。
 *
 * @param {{declaredMissing:string[], discoveredUndeclared:string[]}} drift
 * @returns {string[]}
 */
export function formatDriftLines(drift) {
  const lines = [];
  lines.push(`附加清单 vs 自动发现 —— 漂移:`);
  lines.push(`  附加清单中已不在自动发现结果里的条目（${drift.declaredMissing.length}）:`);
  for (const f of drift.declaredMissing) lines.push(`    - ${f}`);
  lines.push(`  自动发现但不在附加清单里的文件（${drift.discoveredUndeclared.length}，仅信息）:`);
  for (const f of drift.discoveredUndeclared) lines.push(`    - ${f}`);
  return lines;
}
