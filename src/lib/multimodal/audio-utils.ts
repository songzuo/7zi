/**
 * Audio Processing Utilities
 * Helper functions for audio manipulation and validation
 */

import type { AudioAnalysis, TranscriptionSegmentLike } from './types'

export interface AudioMetadata {
  duration: number
  format: string
  sampleRate?: number
  channels?: number
  bitrate?: number
}

export interface ValidationResult {
  valid: boolean
  error?: string
  detectedType?: string
}

/**
 * Validate audio file
 */
export async function validateAudio(
  buffer: Buffer,
  maxSize: number = 50 * 1024 * 1024, // 50MB
  allowedTypes: string[] = ['audio/mpeg', 'audio/wav', 'audio/webm', 'audio/ogg', 'audio/mp4']
): Promise<ValidationResult> {
  // Check file size
  if (buffer.length > maxSize) {
    return {
      valid: false,
      error: `Audio size exceeds ${Math.round(maxSize / 1024 / 1024)}MB limit`,
    }
  }

  // Detect audio type (simple check based on magic bytes)
  const detectedType = detectAudioType(buffer)

  if (!detectedType) {
    return {
      valid: false,
      error: 'Unsupported or invalid audio file',
    }
  }

  if (!allowedTypes.includes(detectedType)) {
    return {
      valid: false,
      error: `Unsupported audio type: ${detectedType}. Allowed: ${allowedTypes.join(', ')}`,
    }
  }

  return { valid: true, detectedType }
}

/**
 * Detect audio type from buffer magic bytes.
 * Exported (was private) because callers/tests need the raw sniffing behavior.
 */
export function detectAudioType(buffer: Buffer): string | null {
  if (buffer.length < 4) return null
  const head = buffer.slice(0, 12)
  const magic = head.toString('hex')

  // MP3 frame sync
  if (magic.startsWith('fffb') || magic.startsWith('fff3') || magic.startsWith('fff2')) {
    return 'audio/mpeg'
  }

  // FLAC stream marker
  if (buffer.slice(0, 4).toString('ascii') === 'fLaC') {
    return 'audio/flac'
  }

  // RIFF/WAVE
  if (
    buffer.slice(0, 4).toString('ascii') === 'RIFF' &&
    buffer.slice(8, 12).toString('ascii') === 'WAVE'
  ) {
    return 'audio/wav'
  }

  // WebM / Matroska EBML
  if (magic.startsWith('1a45dfa3')) {
    return 'audio/webm'
  }

  // OGG container
  if (buffer.slice(0, 4).toString('ascii') === 'OggS') {
    return 'audio/ogg'
  }

  // ISO BMFF 'ftyp' box (m4a/mp4/m4b/…): any box size, brand at offset 8
  if (buffer.slice(4, 8).toString('ascii') === 'ftyp' && buffer.length >= 12) {
    return 'audio/mp4'
  }

  return null
}

interface WavInfo {
  /** offset of the first PCM sample byte */
  dataOffset: number
  dataLength: number
  sampleRate: number
  channels: number
  bitsPerSample: number
  audioFormat: number
}

/**
 * Parse the RIFF/fmt/data chunks of a WAV buffer.
 * Handles extra chunks between fmt and data. Returns null for non-WAV input.
 */
function parseWav(buffer: Buffer): WavInfo | null {
  if (
    buffer.length < 44 ||
    buffer.slice(0, 4).toString('ascii') !== 'RIFF' ||
    buffer.slice(8, 12).toString('ascii') !== 'WAVE'
  ) {
    return null
  }

  let offset = 12
  let sampleRate = 0
  let channels = 0
  let bitsPerSample = 0
  let audioFormat = 0
  let dataOffset = -1
  let dataLength = 0

  while (offset + 8 <= buffer.length) {
    const chunkId = buffer.slice(offset, offset + 4).toString('ascii')
    const chunkSize = buffer.readUInt32LE(offset + 4)

    if (chunkId === 'fmt ') {
      audioFormat = buffer.readUInt16LE(offset + 8)
      channels = buffer.readUInt16LE(offset + 10)
      sampleRate = buffer.readUInt32LE(offset + 12)
      bitsPerSample = buffer.readUInt16LE(offset + 22)
    } else if (chunkId === 'data') {
      dataOffset = offset + 8
      dataLength = Math.min(chunkSize, buffer.length - dataOffset)
      break
    }

    // Chunks are word-aligned (pad byte when odd).
    offset += 8 + chunkSize + (chunkSize % 2)
  }

  if (dataOffset < 0 || sampleRate <= 0 || channels <= 0) return null
  return { dataOffset, dataLength, sampleRate, channels, bitsPerSample, audioFormat }
}

/**
 * Get audio metadata. WAV buffers are parsed for real (sampleRate/channels/
 * duration from byteRate); other formats fall back to a bitrate estimate.
 */
export async function getAudioMetadata(buffer: Buffer): Promise<AudioMetadata> {
  const format = detectAudioType(buffer) || 'unknown'
  const wav = format === 'audio/wav' ? parseWav(buffer) : null

  if (wav) {
    const bytesPerFrame = Math.max(1, wav.channels * (wav.bitsPerSample / 8))
    const frames = Math.floor(wav.dataLength / bytesPerFrame)
    return {
      duration: wav.sampleRate > 0 ? frames / wav.sampleRate : 0,
      format,
      sampleRate: wav.sampleRate,
      channels: wav.channels,
      bitrate: wav.sampleRate * wav.channels * wav.bitsPerSample,
    }
  }

  return {
    duration: estimateAudioDuration(buffer, format),
    format,
    sampleRate: 44100, // Default estimate (non-WAV containers are not parsed)
    channels: 2, // Default estimate
  }
}

/**
 * Estimate audio duration (simplified)
 */
function estimateAudioDuration(buffer: Buffer, format: string): number {
  // Very rough estimation - in production use proper library
  const bitrates: Record<string, number> = {
    'audio/mpeg': 128000, // 128 kbps average
    'audio/wav': 1411000, // CD quality
    'audio/webm': 128000,
    'audio/ogg': 128000,
    'audio/mp4': 128000,
  }

  const bitrate = bitrates[format] || 128000
  const sizeInBits = buffer.length * 8
  return sizeInBits / bitrate
}

/**
 * Convert audio to buffer from different sources
 */
export async function audioToBuffer(file: File | Blob | string): Promise<Buffer> {
  if (typeof file === 'string') {
    // Base64 string
    const base64Data = file.replace(/^data:audio\/\w+;base64,/, '')
    return Buffer.from(base64Data, 'base64')
  } else if (file instanceof File || file instanceof Blob) {
    // File or Blob
    const arrayBuffer = await file.arrayBuffer()
    return Buffer.from(arrayBuffer)
  }
  throw new Error('Unsupported audio source')
}

/**
 * Format duration in human-readable format
 */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const secs = Math.floor(seconds % 60)

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`
}

/**
 * Calculate audio file size at given bitrate and duration
 */
export function calculateAudioSize(duration: number, bitrate: number = 128000): number {
  return (duration * bitrate) / 8 // in bytes
}

/**
 * Trim audio buffer (placeholder - requires proper audio library)
 */
export async function trimAudio(
  buffer: Buffer,
  _startTime: number,
  _endTime: number
): Promise<Buffer> {
  // In production, use a library like ffmpeg or node-wav
  // For now, return original buffer
  console.warn('trimAudio not implemented - returning original buffer')
  return buffer
}

/**
 * Local signal analysis of a WAV buffer: normalized peak/RMS (0-1) and
 * coarse speech segments (1s windows whose RMS exceeds a low threshold).
 * Non-WAV input yields zeros rather than throwing.
 */
export async function analyzeAudio(buffer: Buffer): Promise<AudioAnalysis> {
  const wav = parseWav(buffer)
  if (!wav || wav.bitsPerSample !== 16) {
    return { duration: 0, peak: 0, rms: 0, sampleRate: 0, channels: 0, hasSpeech: false, speechSegments: [] }
  }

  const frameBytes = wav.channels * 2
  const frames = Math.floor(wav.dataLength / frameBytes)
  const duration = wav.sampleRate > 0 ? frames / wav.sampleRate : 0

  let peak = 0
  let sumSquares = 0
  const windowFrames = wav.sampleRate // 1-second windows
  const windowRms: number[] = []

  for (let f = 0; f < frames; f++) {
    const base = wav.dataOffset + f * frameBytes
    // Mix to mono for level measurement.
    let mixed = 0
    for (let c = 0; c < wav.channels; c++) {
      mixed += buffer.readInt16LE(base + c * 2)
    }
    const sample = mixed / wav.channels / 32768
    const abs = Math.abs(sample)
    if (abs > peak) peak = abs
    sumSquares += sample * sample

    if (f % windowFrames === windowFrames - 1 || f === frames - 1) {
      const windowStart = Math.floor(f / windowFrames) * windowFrames
      const windowCount = f - windowStart + 1
      let wSum = 0
      for (let w = windowStart; w <= f; w++) {
        const wb = wav.dataOffset + w * frameBytes
        let m = 0
        for (let c = 0; c < wav.channels; c++) m += buffer.readInt16LE(wb + c * 2)
        const s = m / wav.channels / 32768
        wSum += s * s
      }
      windowRms.push(Math.sqrt(wSum / Math.max(1, windowCount)))
    }
  }

  const rms = frames > 0 ? Math.sqrt(sumSquares / frames) : 0
  const speechSegments = windowRms
    .map((r, i) => ({ start: i, end: Math.min(i + 1, duration), loud: r > 0.005 }))
    .filter(w => w.loud)
    .map(w => ({ start: w.start, end: w.end }))

  return {
    duration,
    peak,
    rms,
    sampleRate: wav.sampleRate,
    channels: wav.channels,
    hasSpeech: peak > 0.005,
    speechSegments,
  }
}

/**
 * Build a plain-text transcript from provider segments.
 * Empty input ('' or []) yields ''.
 */
export function generateTranscript(
  input: string | TranscriptionSegmentLike[] | null | undefined
): string {
  if (!input) return ''
  if (typeof input === 'string') return input
  return input
    .map(seg => (seg?.text ?? '').trim())
    .filter(Boolean)
    .join(' ')
}

/**
 * Convert audio to different format (placeholder)
 */
export async function convertAudio(
  buffer: Buffer,
  _targetFormat: 'mp3' | 'wav' | 'webm' | 'ogg'
): Promise<Buffer> {
  // In production, use ffmpeg
  console.warn('convertAudio not implemented - returning original buffer')
  return buffer
}

/**
 * Namespace facade (matches the call style used by callers/tests that
 * expect `AudioUtils.xxx`).
 */
export const AudioUtils = {
  validateAudio,
  detectAudioType,
  getAudioMetadata,
  audioToBuffer,
  formatDuration,
  calculateAudioSize,
  trimAudio,
  convertAudio,
  analyzeAudio,
  generateTranscript,
}
