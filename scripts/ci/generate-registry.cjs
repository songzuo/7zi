#!/usr/bin/env node
/**
 * Generate CI-GATE-REGISTRY.json from actual workflow files
 */

const fs = require('fs')
const path = require('path')
const yaml = require('js-yaml')

const WORKSPACE_ROOT = path.join(__dirname, '..', '..')
const ROOT_WORKFLOWS = path.join(WORKSPACE_ROOT, '.github', 'workflows')
const FRONTEND_WORKFLOWS = path.join(WORKSPACE_ROOT, '7zi-frontend', '.github', 'workflows')
const OUTPUT_FILE = path.join(WORKSPACE_ROOT, 'CI-GATE-REGISTRY.json')

// Parse a workflow file and extract continue-on-error occurrences
function parseWorkflow(filePath, relPath) {
  const content = fs.readFileSync(filePath, 'utf-8')
  const lines = content.split('\n')
  const occurrences = []

  // ---- 预扫描：建立「行号 -> 所属 job / step」索引 ------------------------
  // 之前用「向上找最近的 name:」这种启发式，job 名几乎恒为 unknown，
  // 且 step 名会被上一个步骤的 name 抢走。改为按缩进层级精确归属：
  //   job  级别：2 空格缩进且形如 `  <key>:`（排除 on:/env:/jobs: 等顶层键）
  //   step 级别：6 空格缩进且形如 `      - name: ...` / `      - uses: ...`
  const isComment = l => l.trim().startsWith('#')
  const indentOf = l => l.length - l.trimStart().length

  let currentJob = 'unknown'
  const jobAt = new Array(lines.length).fill('unknown')
  const stepNameAt = new Array(lines.length).fill('')
  const stepBlockAt = new Array(lines.length).fill(-1)

  // 记录每个 step 的起始行与其 name
  const steps = [] // { start, end, name }
  let curStep = null

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (isComment(line) || line.trim() === '') continue
    const ind = indentOf(line)

    // job 定义：恰好 2 空格缩进，形如 `  name:`（结尾无内容）
    const jobM = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/)
    if (jobM) {
      currentJob = jobM[1]
    }

    // step 定义：6 空格缩进的 `- ` 列表项
    const stepM = line.match(/^ {6}-\s+(name|uses|run|id):\s*(.*)$/)
    if (stepM) {
      if (curStep) {
        curStep.end = i - 1
      }
      const name = stepM[1] === 'name' ? stepM[2].trim() : ''
      curStep = { start: i, end: lines.length - 1, name }
      steps.push(curStep)
    }
  }
  if (curStep) curStep.end = lines.length - 1

  // 把 job 名回填到每一行
  currentJob = 'unknown'
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (isComment(line) || line.trim() === '') continue
    const jobM = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/)
    if (jobM) currentJob = jobM[1]
    jobAt[i] = currentJob
  }

  // 把 step 归属回填：某行落在哪个 step 的 [start,end] 区间内
  for (let i = 0; i < lines.length; i++) {
    for (const s of steps) {
      if (i >= s.start && i <= s.end) {
        stepBlockAt[i] = s.start
        stepNameAt[i] = s.name
        break
      }
    }
  }

  // ---- 逐行提取真实门禁 --------------------------------------------------
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // 跳过注释行：workflow 里大量注释在说明「为什么这里用 continue-on-error」，
    // 例如 `# 所以：continue-on-error，红也只在 Step Summary 里留证，不判红流水线。`
    // 这些行含 `continue-on-error: true` 字样，但不是真实的门禁步骤，
    // 若计入会让台账条目数虚高、门禁清单失真。
    if (isComment(line)) continue

    if (!/continue-on-error:\s*true/.test(line)) continue

    const job = jobAt[i] || 'unknown'
    let stepName = stepNameAt[i] || ''

    // command：优先取本 step 内的 run/uses；取不到再看同一 step 的兄弟行
    let command = ''
    const sStart = stepBlockAt[i]
    if (sStart >= 0) {
      const step = steps.find(s => s.start === sStart)
      if (step) {
        for (let j = step.start; j <= step.end && j < lines.length; j++) {
          const l = lines[j]
          if (isComment(l) || l.trim() === '') continue
          const runM = l.match(/^\s+run:\s*(.*)$/)
          if (runM) {
            const cmd = runM[1].trim()
            if (cmd === '|' || cmd === '|-' || cmd === '|+' || cmd === '>') {
              // block scalar：取第一行非注释的实际命令
              for (let k = j + 1; k < lines.length && k < j + 8; k++) {
                const nl = lines[k].trim()
                if (!nl || nl.startsWith('#')) continue
                // 跳过 shell 前导设置行（set -e / set -uo pipefail 等），
                // 它们只是脚本包装，不是该步骤真正执行的命令。
                if (/^set\s+[-+]/.test(nl)) continue
                command = nl
                break
              }
            } else if (cmd) {
              command = cmd
            }
            if (command) break
            continue
          }
          const usesM = l.match(/^\s+uses:\s*(.*)$/)
          if (usesM) {
            command = usesM[1].trim()
            break
          }
        }
      }
    }

    if (!stepName) {
      const usesM = line.match(/^\s*uses:\s*(.*)$/)
      if (usesM) stepName = usesM[1].trim()
    }

    // Determine category
    let category = 'other'
    const lowerJob = job.toLowerCase()
    const lowerStep = stepName.toLowerCase()
    const lowerCmd = command.toLowerCase()

    // 判定顺序要紧：先认「门禁在测什么」，再认 job 名。
    // 例如 job 名含 test（test-nested-frontend）但步骤其实是 ESLint，
    // 若先按 job 判定会被误归 unit-tests。
    const isSecretTool =
      lowerStep.includes('secret') ||
      lowerCmd.includes('trufflehog') ||
      lowerCmd.includes('gitleaks') ||
      lowerCmd.includes('snyk') ||
      lowerCmd.includes('trivy')
    const isAuditTool =
      lowerCmd.includes('npm audit') ||
      lowerCmd.includes('pnpm audit') ||
      lowerCmd.includes('audit')
    const isLintTool =
      lowerStep.includes('eslint') ||
      lowerStep.includes('lint') ||
      lowerStep.includes('format') ||
      lowerStep.includes('typecheck') ||
      lowerStep.includes('type check') ||
      lowerCmd.includes('eslint') ||
      lowerCmd.includes('format:check') ||
      lowerCmd.includes('typecheck')
    const isPerfTool =
      lowerStep.includes('lighthouse') ||
      lowerStep.includes('lhci') ||
      lowerCmd.includes('lhci') ||
      lowerCmd.includes('lighthouse')
    const isTestTool =
      lowerCmd.includes('playwright') ||
      lowerCmd.includes('vitest') ||
      lowerCmd.includes('test:run') ||
      lowerCmd.includes('test:e2e') ||
      lowerCmd.includes('test:coverage') ||
      /^\s*pnpm\s+run\s+test\b/.test(lowerCmd) ||
      lowerStep.includes('unit test') ||
      lowerStep.includes('e2e') ||
      lowerStep.includes('单元测试') ||
      lowerStep.includes('e2e 测试')

    if (isSecretTool) {
      category = 'secret-scan'
    } else if (isAuditTool) {
      category = 'dependency-scan'
    } else if (isLintTool) {
      category = 'code-quality'
    } else if (isPerfTool) {
      category = lowerStep.includes('budget') ? 'performance-budget' : 'performance-audit'
    } else if (isTestTool) {
      category =
        lowerStep.includes('e2e') ||
        lowerCmd.includes('playwright') ||
        lowerCmd.includes('test:e2e')
          ? 'e2e-tests'
          : 'unit-tests'
    } else if (lowerJob.includes('security') || lowerJob.includes('audit')) {
      category = 'security-audit'
    } else if (lowerJob.includes('performance') || lowerJob.includes('lighthouse')) {
      category = 'performance-audit'
    } else if (lowerJob.includes('lint')) {
      category = 'code-quality'
    } else if (lowerJob.includes('test')) {
      category = lowerJob.includes('e2e') ? 'e2e-tests' : 'unit-tests'
    } else if (lowerJob.includes('code')) {
      category = 'code-scan'
    }

    occurrences.push({
      workflow: relPath,
      line: i + 1,
      job: job,
      step: stepName || '(unnamed step)',
      command: command,
      category: category,
    })
  }

  return occurrences
}

// Main
function main() {
  const registry = {}

  // Scan root workflows
  if (fs.existsSync(ROOT_WORKFLOWS)) {
    const files = fs
      .readdirSync(ROOT_WORKFLOWS)
      .filter(f => f.endsWith('.yml') || f.endsWith('.yaml'))

    for (const file of files) {
      const filePath = path.join(ROOT_WORKFLOWS, file)
      const occs = parseWorkflow(filePath, file)
      if (occs.length > 0) {
        registry[file] = occs
      }
    }
  }

  // Scan 7zi-frontend workflows
  if (fs.existsSync(FRONTEND_WORKFLOWS)) {
    const files = fs
      .readdirSync(FRONTEND_WORKFLOWS)
      .filter(f => f.endsWith('.yml') || f.endsWith('.yaml'))

    for (const file of files) {
      const filePath = path.join(FRONTEND_WORKFLOWS, file)
      const occs = parseWorkflow(filePath, `7zi-frontend/${file}`)
      if (occs.length > 0) {
        registry[`7zi-frontend/${file}`] = occs
      }
    }
  }

  // Write JSON（与仓库 Prettier 风格一致：2 空格缩进 + 末尾换行）
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(registry, null, 2) + '\n')
  console.log(`Written ${OUTPUT_FILE}`)

  // Print summary
  let total = 0
  for (const file in registry) {
    console.log(`${file}: ${registry[file].length} entries`)
    total += registry[file].length
  }
  console.log(`Total: ${total} continue-on-error occurrences`)

  // Validate JSON
  try {
    JSON.parse(fs.readFileSync(OUTPUT_FILE, 'utf-8'))
    console.log('JSON is valid!')
  } catch (e) {
    console.error('Invalid JSON:', e.message)
    process.exit(1)
  }
}

main()
