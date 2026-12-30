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
 *   ③ detectStaleAnchors(entries)（R349-C）
 *      判定「逐项锚点豁免」清单（ALLOWLIST 型）里哪些条目已经**腐化**：
 *        - file-missing    : 条目指向的文件已不存在；
 *        - not-scanned    : 文件还在，但已不在守卫扫描范围内（搬家/改名）；
 *        - anchor-missing : 文件还在，但**锚点文本已找不到**（代码改了，豁免失配）；
 *        - anchor-unused  : 锚点文本还在，但已**没有任何命中行**使用它
 *                           （锚点只残留在注释/字符串里 → 豁免名存实亡）。
 *      锚点型豁免的腐化有**两个方向**，后果不同：
 *        - 锚点消失 → 豁免**静默失效**（约束力被稀释，无人察觉）；
 *        - 代码里的解析写法改了、锚点没同步 → 豁免**失配**，本该豁免的命中
 *          变成未豁免命中 → **误伤**（守卫突然变红，且红得莫名其妙）。
 *      因此锚点失配必须机器可见，否则「白名单腐化」永远是静默的。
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
  // ---- R349-C：锚点型豁免（ALLOWLIST）专用 ----
  ANCHOR_MISSING: 'anchor-missing',
  ANCHOR_UNUSED: 'anchor-unused',
  // ---- R350-C：登记项（env-catalog）腐化专用 ----
  NO_CONSUMER: 'no-consumer',
  MISFILED_LEGACY: 'misfiled-legacy',
};

/** 腐化原因的中文说明（报告用）。 */
export const STALE_REASON_TEXT = {
  [STALE_REASON.FILE_MISSING]: '文件已不存在',
  [STALE_REASON.NOT_SCANNED]: '文件已不在扫描范围内',
  [STALE_REASON.NO_HITS]: '文件内已无任何真实命中',
  [STALE_REASON.ANCHOR_MISSING]: '锚点文本在目标文件里已找不到（豁免静默失效）',
  [STALE_REASON.ANCHOR_UNUSED]: '锚点文本仍在，但已无任何命中行使用它（豁免名存实亡）',
  [STALE_REASON.NO_CONSUMER]: '登记项已无人消费（源码/编排/工具链均无引用）',
  [STALE_REASON.MISFILED_LEGACY]: '登记在 LEGACY_ONLY（保留项），但已被源码直接消费 —— 归类失真',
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
 * 判定「逐项锚点豁免」清单（ALLOWLIST 型）里哪些条目已腐化。
 *
 * 与 detectStaleExemptions（整文件路径级清单）的区别：
 *   锚点型豁免是 **(file, anchor) 双键**：只有当「文件里某一行真实命中且该行
 *   包含锚点文本」时，豁免才真正生效。因此腐化判定必须落到**锚点**层面：
 *
 *     - file-missing    : 目标文件已不存在；
 *     - not-scanned    : 文件还在但已不在守卫扫描范围内（搬家/改名）；
 *     - anchor-missing : 文件还在，但锚点文本**在整份文件里都找不到**
 *                        （代码改了、锚点没同步）→ 豁免**静默失效**；
 *     - anchor-unused  : 锚点文本还在（可能只残留在注释/字符串里），
 *                        但**没有任何命中行**包含它 → 豁免名存实亡。
 *
 * 判定顺序：先到先得（与 detectStaleExemptions 一致），保证每条只归因一个原因。
 *
 * @param {Array<{file:string, anchor?:string, exists?:boolean, scanned?:boolean,
 *                anchorFound?:boolean, anchorHits?:number}>} entries
 *        anchorFound  = 锚点文本是否在文件里出现过（调用方用 includes 判定）；
 *        anchorHits   = 「包含锚点文本的命中行」数量（0 表示锚点未参与任何真实命中）。
 * @returns {{stale: Array<{file:string, anchor?:string, reason:string, anchorHits:number}>,
 *            active: Array<{file:string, anchor?:string, anchorHits:number}>}}
 */
export function detectStaleAnchors(entries) {
  const stale = [];
  const active = [];
  for (const entry of entries ?? []) {
    const file = entry.file;
    const anchor = entry.anchor;
    const anchorHits = Number.isFinite(entry.anchorHits) ? entry.anchorHits : 0;
    const record = { file, anchor, anchorHits };
    if (entry.exists === false) {
      stale.push({ ...record, reason: STALE_REASON.FILE_MISSING });
      continue;
    }
    if (entry.scanned === false) {
      stale.push({ ...record, reason: STALE_REASON.NOT_SCANNED });
      continue;
    }
    if (entry.anchorFound === false) {
      stale.push({ ...record, reason: STALE_REASON.ANCHOR_MISSING });
      continue;
    }
    if (anchorHits === 0) {
      stale.push({ ...record, reason: STALE_REASON.ANCHOR_UNUSED });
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
 * 判定「环境变量登记项」里哪些条目已经**腐化**（R350-C）。
 *
 * 背景：
 *   `scripts/env-catalog.mjs` 是环境变量的单一事实来源，分两块：
 *     - `GROUPS`      —— 本仓源码直接读取的变量；
 *     - `LEGACY_ONLY` —— 保留项：不被 `src/` 直接读取，但被部署编排层消费。
 *   两块登记项都会随代码演进而**腐化**：
 *     - no-consumer   ：登记了，但源码 / 编排 / 工具链**都没有任何消费点**
 *                      → 孤儿登记项，示例文件里却还在生成，误导配置者；
 *     - misfiled-legacy：登记在 `LEGACY_ONLY`（声称「非 src/ 直接读取」），
 *                      但源码里**确实直接消费**了它 → 归类失真
 *                      （例：EMAIL_ALERTING_ENABLED 已在 vendor 源码里解构读取）。
 *
 * 本函数是**纯函数**（不做 IO），消费信息由调用方注入，便于单测。
 *
 * @param {Array<{name:string, source:'GROUPS'|'LEGACY_ONLY', group?:string,
 *                sourceFiles?:string[], deployFiles?:string[], toolingFiles?:string[]}>} entries
 * @returns {{stale: Array<{name:string, source:string, group?:string, reason:string,
 *            consumers:string[]}>, active: Array<{name:string, source:string, group?:string,
 *            consumers:string[]}>}}
 */
export function detectStaleCatalogEntries(entries) {
  const stale = [];
  const active = [];

  for (const entry of entries ?? []) {
    const name = entry.name;
    const source = entry.source;
    const sourceFiles = entry.sourceFiles ?? [];
    const deployFiles = entry.deployFiles ?? [];
    const toolingFiles = entry.toolingFiles ?? [];
    const consumers = [...sourceFiles, ...deployFiles, ...toolingFiles];
    const record = { name, source, group: entry.group, consumers };

    const direct = sourceFiles.length > 0;
    const orchestrated = deployFiles.length > 0;
    const tooled = toolingFiles.length > 0;

    if (!direct && !orchestrated && !tooled) {
      stale.push({ ...record, reason: STALE_REASON.NO_CONSUMER });
      continue;
    }
    if (source === 'LEGACY_ONLY' && direct) {
      stale.push({ ...record, reason: STALE_REASON.MISFILED_LEGACY });
      continue;
    }
    active.push(record);
  }

  return { stale, active };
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
    const anchor = s.anchor ? `  anchor=${JSON.stringify(s.anchor)}` : '';
    const label = s.name ? `${s.name} (${s.source}${s.group ? ` · ${s.group}` : ''})` : s.file;
    const consumers = Array.isArray(s.consumers) && s.consumers.length > 0
      ? `  ← ${[...new Set(s.consumers)].slice(0, 3).join(', ')}`
      : '';
    lines.push(`  - ${label}${anchor}  [${s.reason}] ${text}${consumers}`);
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
