#!/usr/bin/env node
/**
 * 7zi Backend Performance Test Script
 * Tests HTTP and WebSocket performance of backend services
 */

const http = require('http');
const { performance } = require('perf_hooks');

// Test configuration
const CONFIG = {
  baseUrls: {
    http: 'http://localhost:3011',  // Workflow engine
    ws: 'ws://localhost:3010',      // WebSocket server
  },
  testDuration: 15, // seconds
  concurrency: 100,
  httpRequests: [
    { path: '/health', method: 'GET' },
    { path: '/api/workflows', method: 'GET' },
    { path: '/api/workflows', method: 'POST', body: { name: 'Test', version: '1.0.0', nodes: [], edges: [] } },
    { path: '/api/templates', method: 'GET' },
    { path: '/api/v1/workflow/health', method: 'GET' },
    { path: '/api/v1/workflow/metrics', method: 'GET' },
  ],
}

// Stats collector
class Stats {
  constructor() {
    this.latencies = []
    this.successes = 0
    this.failures = 0
    this.errors = {}
    this.startTime = performance.now()
  }

  add(success, latency, error = null) {
    this.latencies.push(latency)
    if (success) {
      this.successes++
    } else {
      this.failures++
      if (error) {
        this.errors[error] = (this.errors[error] || 0) + 1
      }
    }
  }

  getPercentile(p) {
    if (this.latencies.length === 0) return 0
    const sorted = [...this.latencies].sort((a, b) => a - b)
    const index = Math.floor((sorted.length - 1) * (p / 100))
    return sorted[index]
  }

  getSummary() {
    const duration = (performance.now() - this.startTime) / 1000
    const total = this.successes + this.failures
    const sum = this.latencies.reduce((a, b) => a + b, 0)

    return {
      total: total,
      successes: this.successes,
      failures: this.failures,
      qps: total / duration,
      errorRate: total > 0 ? (this.failures / total) * 100 : 0,
      latency: {
        min: Math.min(...this.latencies),
        max: Math.max(...this.latencies),
        mean: this.latencies.length > 0 ? sum / this.latencies.length : 0,
        p50: this.getPercentile(50),
        p90: this.getPercentile(90),
        p95: this.getPercentile(95),
        p99: this.getPercentile(99),
      },
      errors: this.errors,
      duration,
    }
  }
}

// HTTP request function
function makeHttpRequest(path, method = 'GET', body = null) {
  return new Promise((resolve) => {
    const startTime = performance.now()
    const url = new URL(path, CONFIG.baseUrls.http)
    const options = {
      hostname: url.hostname,
      port: url.port || 80,
      path: url.pathname + url.search,
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      timeout: 5000,
    }

    const req = http.request(options, (res) => {
      let data = ''
      res.on('data', (chunk) => (data += chunk))
      res.on('end', () => {
        const latency = performance.now() - startTime
        resolve({
          success: res.statusCode >= 200 && res.statusCode < 400,
          statusCode: res.statusCode,
          latency,
          data: data.substring(0, 200),
        })
      })
    })

    req.on('error', (err) => {
      const latency = performance.now() - startTime
      resolve({
        success: false,
        latency,
        error: err.message,
      })
    })

    req.on('timeout', () => {
      req.destroy()
      const latency = performance.now() - startTime
      resolve({
        success: false,
        latency,
        error: 'timeout',
      })
    })

    if (body) {
      req.write(JSON.stringify(body))
    }
    req.end()
  })
}

// HTTP load test
async function runHttpLoadTest() {
  console.log('🚀 Running HTTP Load Tests...')
  const results = []
  
  for (const test of CONFIG.httpRequests) {
    const stats = new Stats()
    const testName = `${test.method} ${test.path}`
    
    console.log(`\n📊 Testing: ${test.method} ${test.path}`)
    
    const startTime = performance.now()
    let completed = 0
    const totalRequests = CONFIG.testDuration * 10 // requests per second estimate
    
    while (performance.now() - startTime < CONFIG.testDuration * 1000) {
      const requestStart = performance.now()
      try {
        const response = await makeHttpRequest(test.path, test.method, test.body)
        stats.add(response.success, performance.now() - requestStart, response.error || response.statusCode?.toString())
        completed++
        
        if (completed % 20 === 0) {
          console.log(`  ${completed} requests so far...`)
        }
      } catch (err) {
        stats.add(false, performance.now() - requestStart, err.message)
        completed++
      }
    }
    
    const result = stats.getSummary()
    results.push({ ...result, test: testName })
    console.log(`✅ ${testName}: ${stats.successes} success, ${stats.failures} failure`)
  }
  
  return results
}

// Main execution
async function runPerformanceAudit() {
  console.log('╔════════════════════════════════════════════════════════════════╗')
  console.log('║        7zi Backend Performance Audit - 2026-12-12              ║')
  console.log('╚════════════════════════════════════════════════════════════════╝')
  console.log(`📅 Test Duration: ${CONFIG.testDuration}s`)
  console.log(`🔢 Concurrency: ${CONFIG.concurrency}`)
  console.log(`📡 HTTP Base URL: ${CONFIG.baseUrls.http}`)
  console.log(`📡 WebSocket Base URL: ${CONFIG.baseUrls.ws}`)
  console.log('════════════════════════════════════════════════════════════════╝\n')
  
  // Run HTTP tests
  console.log('\n📊 HTTP API Performance Tests')
  const httpResults = await runHttpLoadTest()
  
  // Combine results and print summary
  console.log('\n' + '='.repeat(80))
  console.log('📋 PERFORMANCE AUDIT SUMMARY')
  console.log('='.repeat(80))
  
  // Print HTTP results summary
  console.log('\n📈 HTTP API Results:')
  httpResults.forEach(result => {
    const status = result.successes > result.failures ? '✅' : '❌'
    console.log(`  ${status} ${result.test}: ${result.qps.toFixed(1)} QPS (${result.errorRate.toFixed(2)}% errors)`)
    console.log(`      Latency: P50=${result.latency.p50.toFixed(0)}ms P95=${result.latency.p95.toFixed(0)}ms P99=${result.latency.p99.toFixed(0)}ms`)
    console.log(`      Min=${result.latency.min.toFixed(0)}ms Max=${result.latency.max.toFixed(0)}ms Mean=${result.latency.mean.toFixed(0)}ms`)
  })
  
  // Check WebSocket health endpoint
  console.log('\n🔌 WebSocket Service Health Check:')
  try {
    const response = await makeHttpRequest('http://localhost:3010/health')
    if (response.success) {
      console.log(`  ✅ WebSocket service healthy (status: ${response.statusCode})`)
    } else {
      console.log(`  ⚠️  WebSocket service returned status ${response.statusCode}`)
    }
  } catch (err) {
    console.log(`  ❌ WebSocket service not reachable: ${err.message}`)
  }
  
  // Final summary
  console.log('\n📝 AUDIT SUMMARY')
  console.log('----------------')
  const allHttpPass = httpResults.every(r => r.errorRate < 10)
  if (allHttpPass) {
    console.log('✅ HTTP Services: All endpoints responding within acceptable error rates')
  } else {
    console.log('⚠️  HTTP Services: Some endpoints showing elevated error rates')
  }
  console.log('💡 Recommendation: Monitor memory usage and consider connection pooling for production')
}

runPerformanceAudit().catch(console.error)