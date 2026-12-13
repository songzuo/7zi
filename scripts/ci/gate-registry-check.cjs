#!/usr/bin/env node
/**
 * CI Gate Registry Check Script
 *
 * Scans all continue-on-error occurrences in GitHub workflow files
 * and validates that each has a corresponding entry in the CI-GATE-REGISTRY.json.
 * Exits with non-zero code if any occurrence is not found in the registry.
 *
 * Matching strategy: (workflow filename + line number) - the registry is manually maintained
 * and must be updated whenever a new continue-on-error is added to a workflow.
 */

const fs = require('fs')
const path = require('path')

const WORKSPACE_ROOT = path.join(__dirname, '..', '..')
const REGISTRY_JSON = path.join(WORKSPACE_ROOT, 'CI-GATE-REGISTRY.json')
const ROOT_WORKFLOWS = path.join(WORKSPACE_ROOT, '.github', 'workflows')
const FRONTEND_WORKFLOWS = path.join(WORKSPACE_ROOT, '7zi-frontend', '.github', 'workflows')

// Load registry
function loadRegistry() {
  const content = fs.readFileSync(REGISTRY_JSON, 'utf-8')
  return JSON.parse(content)
}

// Find all continue-on-error lines in a workflow file (by line number)
function findLines(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8')
  const lines = content.split('\n')
  const found = []

  for (let i = 0; i < lines.length; i++) {
    // 跳过注释行：workflow 里大量注释在解释「为什么此处用 continue-on-error」，
    // 其文本含 `continue-on-error: true` 但并非真实门禁步骤。
    // 若不排除，校验器会把注释行算成未登记门禁，产生假告警。
    if (lines[i].trim().startsWith('#')) continue

    if (lines[i].includes('continue-on-error: true')) {
      const lineNum = i + 1

      // Get surrounding context for reporting purposes
      // Look backwards for the closest "- name:" (step name)
      let stepName = 'unknown step'
      for (let j = i - 1; j >= Math.max(0, i - 5); j--) {
        const m = lines[j].match(/^\s*-\s*name:\s*(.+)/)
        if (m) {
          stepName = m[1].trim()
          break
        }
      }

      found.push({
        line: lineNum,
        stepName: stepName,
      })
    }
  }

  return found
}

// Main check function
function main() {
  console.log('=== CI Gate Registry Check ===')
  console.log('')

  const registry = loadRegistry()
  console.log(`Registry loaded from: ${path.basename(REGISTRY_JSON)}`)

  const allOccurrences = []

  // Scan root workflows
  if (fs.existsSync(ROOT_WORKFLOWS)) {
    const files = fs
      .readdirSync(ROOT_WORKFLOWS)
      .filter(f => f.endsWith('.yml') || f.endsWith('.yaml'))

    for (const file of files) {
      const filePath = path.join(ROOT_WORKFLOWS, file)
      const lines = findLines(filePath)
      if (lines.length > 0) {
        console.log(`${file}: ${lines.length} continue-on-error occurrences`)
        for (const l of lines) {
          allOccurrences.push({ workflow: file, line: l.line, stepName: l.stepName })
        }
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
      const lines = findLines(filePath)
      if (lines.length > 0) {
        const key = `7zi-frontend/${file}`
        console.log(`${key}: ${lines.length} continue-on-error occurrences`)
        for (const l of lines) {
          allOccurrences.push({ workflow: key, line: l.line, stepName: l.stepName })
        }
      }
    }
  }

  console.log('')
  console.log(`Total continue-on-error lines found: ${allOccurrences.length}`)
  console.log('')

  // Validate against registry by (workflow filename + line number)
  let allFound = true
  const missing = []
  const found = []

  for (const occ of allOccurrences) {
    const workflowKey = occ.workflow
    if (!(workflowKey in registry)) {
      console.log(`❌ ${workflowKey}:${occ.line} - (${occ.stepName})`)
      console.log(`   NOTE: No registry entries for this workflow file`)
      allFound = false
      missing.push(occ)
      continue
    }

    const workflowEntries = registry[workflowKey] || []
    const matched = workflowEntries.some(entry => String(entry.line) === String(occ.line))

    if (matched) {
      found.push(occ)
      console.log(`✅ ${workflowKey}:${occ.line} - (${occ.stepName})`)
    } else {
      allFound = false
      missing.push(occ)
      console.log(`❌ ${workflowKey}:${occ.line} - (${occ.stepName})`)
      console.log(`   Registry has ${workflowEntries.length} entries for this workflow:`)
      workflowEntries.forEach(e => {
        console.log(`      - Line ${e.line}: ${e.job} / ${e.step}`)
      })
    }
  }

  console.log('')
  console.log('=== Summary ===')
  console.log(`Total continue-on-error occurrences: ${allOccurrences.length}`)
  console.log(`Registered: ${found.length}`)
  console.log(`Unregistered: ${missing.length}`)

  if (!allFound) {
    console.log('')
    console.log(
      'ERROR: The following continue-on-error occurrences are NOT in CI-GATE-REGISTRY.json.'
    )
    console.log('Please add entries for them before committing.')
    console.log('')
    missing.forEach(m => {
      console.log(`  - ${m.workflow}:line ${m.line} (${m.stepName})`)
    })
    process.exit(1)
  }

  console.log('')
  console.log('✅ All continue-on-error occurrences are properly registered.')
  process.exit(0)
}

main()
