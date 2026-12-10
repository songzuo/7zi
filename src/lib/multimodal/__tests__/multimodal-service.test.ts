// @ts-nocheck - Test file with complex type issues
/**
 * Multimodal Service Tests
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { MultimodalService } from '../multimodal-service'
import type { ImageUploadOptions, AudioTranscriptionOptions } from '../types'

// Mock provider constructors (external boundary: network providers are not
// exercised here; provider behavior is covered in providers-contract.test.ts).
// NOTE: vi.mock factories are hoisted — vi.fn must come from vi.hoisted, and
// the module path must match the import in multimodal-service.ts.
const mocks = vi.hoisted(() => ({
  volcengineInstances: [] as Array<{
    recognizeImage: ReturnType<typeof vi.fn>
    transcribeAudio: ReturnType<typeof vi.fn>
    healthCheck: ReturnType<typeof vi.fn>
  }>,
  bailianInstances: [] as Array<{
    recognizeImage: ReturnType<typeof vi.fn>
    transcribeAudio: ReturnType<typeof vi.fn>
    healthCheck: ReturnType<typeof vi.fn>
  }>,
}))

// NOTE: implementation must be a `function` — the service calls `new Provider(...)`.
vi.mock('../volcengine-provider', () => ({
  VolcengineProvider: vi.fn().mockImplementation(function (this: unknown) {
    const instance = {
      recognizeImage: vi.fn().mockResolvedValue({ success: true, data: {} }),
      transcribeAudio: vi.fn().mockResolvedValue({ success: true, data: {} }),
      healthCheck: vi.fn().mockResolvedValue(true),
    }
    mocks.volcengineInstances.push(instance)
    return instance
  }),
}))

vi.mock('../bailian-provider', () => ({
  BailianProvider: vi.fn().mockImplementation(function (this: unknown) {
    const instance = {
      recognizeImage: vi.fn().mockResolvedValue({ success: true, data: {} }),
      transcribeAudio: vi.fn().mockResolvedValue({ success: true, data: {} }),
      healthCheck: vi.fn().mockResolvedValue(true),
    }
    mocks.bailianInstances.push(instance)
    return instance
  }),
}))

describe('MultimodalService', () => {
  let service: MultimodalService
  const originalEnv = { ...process.env }

  beforeEach(() => {
    // Clear env BEFORE constructing — the service snapshots env in its ctor.
    delete process.env.VOLCENGINE_API_KEY
    delete process.env.BAILIAN_API_KEY
    delete process.env.MULTIMODAL_PREFERRED_PROVIDER
    mocks.volcengineInstances.length = 0
    mocks.bailianInstances.length = 0
    service = new MultimodalService()
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    vi.clearAllMocks()
  })

  describe('Provider Initialization', () => {
    it('should initialize Volcengine provider when API key is present', () => {
      process.env.VOLCENGINE_API_KEY = 'test-key'
      const newService = new MultimodalService()
      const providers = newService.getProviders()
      expect(providers.some(p => p.name === 'volcengine')).toBe(true)
    })

    it('should initialize Bailian provider when API key is present', () => {
      process.env.BAILIAN_API_KEY = 'test-key'
      const newService = new MultimodalService()
      const providers = newService.getProviders()
      expect(providers.some(p => p.name === 'bailian')).toBe(true)
    })

    it('should return empty providers list when no API keys are set', () => {
      const providers = service.getProviders()
      expect(providers).toHaveLength(0)
    })
  })

  describe('Image Processing', () => {
    it('should validate image size', async () => {
      const largeBuffer = Buffer.alloc(11 * 1024 * 1024) // 11MB
      const options: ImageUploadOptions = { maxSize: 10 * 1024 * 1024 }

      // Mock provider
      process.env.VOLCENGINE_API_KEY = 'test-key'
      const newService = new MultimodalService()

      const result = await newService.processImage(largeBuffer, options)
      expect(result.success).toBe(false)
      expect(result.error).toContain('exceeds')
    })

    it('should report failure (not throw) when the named provider is unavailable', async () => {
      // Production contract: processImage/processAudio always resolve with
      // {success:false, error} — the API routes branch on result.success.
      const buffer = Buffer.alloc(1000)
      const result = await service.processImage(buffer, {}, 'nonexistent')
      expect(result.success).toBe(false)
      expect(result.error).toContain("Provider 'nonexistent' not available")
    })
  })

  describe('Audio Processing', () => {
    it('should validate audio size', async () => {
      const largeBuffer = Buffer.alloc(51 * 1024 * 1024) // 51MB
      const options = { maxSize: 50 * 1024 * 1024 } as unknown as AudioTranscriptionOptions

      // Mock provider
      process.env.VOLCENGINE_API_KEY = 'test-key'
      const newService = new MultimodalService()

      const result = await newService.processAudio(largeBuffer, options)
      expect(result.success).toBe(false)
      expect(result.error).toContain('exceeds')
    })

    it('should report failure (not throw) when the named provider is unavailable', async () => {
      const buffer = Buffer.alloc(1000)
      const result = await service.processAudio(buffer, {}, 'nonexistent')
      expect(result.success).toBe(false)
      expect(result.error).toContain("Provider 'nonexistent' not available")
    })
  })

  describe('Health Check', () => {
    it('should return health status for all providers', async () => {
      process.env.VOLCENGINE_API_KEY = 'test-key'
      process.env.BAILIAN_API_KEY = 'test-key'
      const newService = new MultimodalService()

      const health = await newService.healthCheck()
      expect(health).toHaveProperty('volcengine', true)
      expect(health).toHaveProperty('bailian', true)
    })

    it('should return empty object when no providers', async () => {
      const health = await service.healthCheck()
      expect(health).toEqual({})
    })
  })

  describe('Default Provider', () => {
    it('should set default provider from environment', () => {
      process.env.VOLCENGINE_API_KEY = 'test-key'
      process.env.MULTIMODAL_PREFERRED_PROVIDER = 'volcengine'
      const newService = new MultimodalService()

      expect(newService['defaultProvider']).toBe('volcengine')
    })

    it('should set default provider when provider exists', () => {
      process.env.VOLCENGINE_API_KEY = 'test-key'
      const newService = new MultimodalService()
      newService.setDefaultProvider('volcengine')

      expect(newService['defaultProvider']).toBe('volcengine')
    })

    it('should throw error when setting non-existent default provider', () => {
      expect(() => service.setDefaultProvider('nonexistent')).toThrow(
        "Provider 'nonexistent' not available"
      )
    })
  })
})
