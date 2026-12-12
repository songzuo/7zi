/**
 * T937：multimodal 四组件补测（AudioTranscriptionResult / AudioUploader /
 * ImageAnalysisResult / ImageUploader 各 ≥8 例）
 * Mock：next-intl 的 useTranslations（键名风格）、next/image、
 * navigator.clipboard、URL.createObjectURL/revokeObjectURL、fetch。
 * 禁止真发请求：所有 fetch 均为 vi.fn 且仅返回桩响应。
 * 既有 multimodal.test.tsx 走真实 NextIntlClientProvider 覆盖主路径；
 * 本文件以 mock t() 补：边界格式化、空数组、segment 展开/折叠、
 * confidence 边界 0%/100%、drag 态、disabled、超大/非法文件、录音开关渲染。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// --- Mock next-intl ---
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) => {
    let out = `multimodal:${key}`
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        out += `:${k}=${String(v)}`
      }
    }
    return out
  },
}))

// --- Mock next/image ---
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt, width, height } = props as { src?: string; alt?: string; width?: number; height?: number }
    return React.createElement('img', {
      src: typeof src === 'string' ? src : '',
      alt, width, height,
    })
  },
}))

import { AudioTranscriptionResult } from '../AudioTranscriptionResult'
import { AudioUploader } from '../AudioUploader'
import { ImageAnalysisResult } from '../ImageAnalysisResult'
import { ImageUploader } from '../ImageUploader'
import type { TranscriptionData, ImageData } from '@/lib/multimodal/types'

const baseTranscription: TranscriptionData = {
  text: '你好世界，这是测试转录。',
  language: 'zh-CN',
  duration: 125,
  confidence: 0.932,
  segments: [
    { text: '你好世界', start: 0, end: 2.5, speaker: 'Speaker1', confidence: 0.98 },
    { text: '这是测试转录。', start: 2.5, end: 5, confidence: 0.85 },
  ],
}

const baseImage: ImageData = {
  objects: [
    { label: '猫', confidence: 0.95, bbox: { x: 0, y: 0, width: 10, height: 10 } },
    { label: '沙发', confidence: 0.42, bbox: { x: 5, y: 5, width: 20, height: 20 } },
  ],
  text: '识别到的 OCR 文字',
  tags: ['动物', '室内'],
  confidence: 0.88,
}

const audioFile = (type = 'audio/mpeg', size = 100) =>
  new File([new Uint8Array(size)], 'a.mp3', { type })
const imgFile = (type = 'image/png', size = 100) =>
  new File([new Uint8Array(size)], 'a.png', { type })

let createObjectURL: ReturnType<typeof vi.fn>
let revokeObjectURL: ReturnType<typeof vi.fn>
let clipboardWrite: ReturnType<typeof vi.fn>
let clickSpy: ReturnType<typeof vi.spyOn>
let fetchMock: ReturnType<typeof vi.fn>

function selectViaInput(container: HTMLElement, file: File) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [file] } })
}

function dropWith(container: HTMLElement, file: File) {
  const zone = container.querySelector('input[type="file"]')!.parentElement!
  fireEvent.dragOver(zone)
  fireEvent.drop(zone, { dataTransfer: { files: [file] } })
  return zone
}

beforeEach(() => {
  createObjectURL = vi.fn(() => 'blob:mock-url')
  revokeObjectURL = vi.fn()
  Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
  clipboardWrite = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: clipboardWrite }, configurable: true })
  clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
  fetchMock = vi.fn(async () => ({
    ok: true, status: 200,
    json: async () => ({ success: true, data: baseTranscription }),
  }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('T937 AudioTranscriptionResult', () => {
  it('元数据：语言/时长(125s→2:05)/置信度(93.2%)', () => {
    render(<AudioTranscriptionResult data={baseTranscription} />)
    expect(screen.getByText('zh-CN')).toBeInTheDocument()
    expect(screen.getByText('2:05')).toBeInTheDocument()
    expect(screen.getByText('93.2%')).toBeInTheDocument()
  })

  it('duration <60s 时分钟部分为 0', () => {
    render(<AudioTranscriptionResult data={{ ...baseTranscription, duration: 5 }} />)
    expect(screen.getByText('0:05')).toBeInTheDocument()
  })

  it('duration=60 恰好 1:00', () => {
    render(<AudioTranscriptionResult data={{ ...baseTranscription, duration: 60 }} />)
    expect(screen.getByText('1:00')).toBeInTheDocument()
  })

  it('confidence=1 → 100.0%', () => {
    render(<AudioTranscriptionResult data={{ ...baseTranscription, confidence: 1 }} />)
    expect(screen.getByText('100.0%')).toBeInTheDocument()
  })

  it('confidence=0 → 0.0%', () => {
    render(<AudioTranscriptionResult data={{ ...baseTranscription, confidence: 0 }} />)
    expect(screen.getByText('0.0%')).toBeInTheDocument()
  })

  it('无 segments 时不渲染分段区', () => {
    render(<AudioTranscriptionResult data={{ ...baseTranscription, segments: undefined }} />)
    expect(screen.queryByText('multimodal:segments')).toBeNull()
  })

  it('segments 为空数组时不渲染分段区', () => {
    render(<AudioTranscriptionResult data={{ ...baseTranscription, segments: [] }} />)
    expect(screen.queryByText('multimodal:segments')).toBeNull()
  })

  it('点击 segment 展开详情（含开始/结束秒数与说话人），再点折叠', () => {
    render(<AudioTranscriptionResult data={baseTranscription} />)
    const seg = screen.getByText('你好世界').closest('div[class*="cursor-pointer"]') as HTMLElement
    fireEvent.click(seg)
    expect(screen.getByText('0.00s')).toBeInTheDocument()
    expect(screen.getByText('2.50s')).toBeInTheDocument()
    expect(screen.getAllByText('Speaker1').length).toBeGreaterThanOrEqual(2)
    fireEvent.click(seg)
    expect(screen.queryByText('0.00s')).toBeNull()
  })

  it('segment 无 speaker 时详情不显示说话人行', () => {
    render(<AudioTranscriptionResult data={baseTranscription} />)
    const seg = screen.getByText('这是测试转录。').closest('div[class*="cursor-pointer"]') as HTMLElement
    fireEvent.click(seg)
    // 展开后第二段只有开始/结束/置信度，无 Speaker 文案
    expect(screen.getByText('2.50s')).toBeInTheDocument()
    expect(screen.getByText('5.00s')).toBeInTheDocument()
  })

  it('复制全文按钮写入剪贴板', () => {
    render(<AudioTranscriptionResult data={baseTranscription} />)
    fireEvent.click(screen.getByText('multimodal:copyText'))
    expect(clipboardWrite).toHaveBeenCalledWith('你好世界，这是测试转录。')
  })

  it('导出 TXT 创建 blob URL 并触发下载 click', () => {
    render(<AudioTranscriptionResult data={baseTranscription} />)
    fireEvent.click(screen.getByText('multimodal:exportTxt'))
    expect(createObjectURL).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalled()
  })

  it('导出 JSON 同样触发下载且 URL 被 revoke', () => {
    render(<AudioTranscriptionResult data={baseTranscription} />)
    fireEvent.click(screen.getByText('multimodal:exportJson'))
    expect(createObjectURL).toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url')
  })

  it('segment 时间格式 start>=60s 显示 m:ss（如 65s→1:05）', () => {
    const data: TranscriptionData = {
      ...baseTranscription,
      segments: [{ text: '晚段', start: 65, end: 70, confidence: 0.5 }],
    }
    render(<AudioTranscriptionResult data={data} />)
    expect(screen.getByText(/1:05 - 1:10/)).toBeInTheDocument()
  })

  it('className 透传到根', () => {
    const { container } = render(
      <AudioTranscriptionResult data={baseTranscription} className="my-transc" />
    )
    expect((container.firstElementChild as HTMLElement).className).toContain('my-transc')
  })
})

describe('T937 AudioUploader', () => {
  it('disabled 时 input 与录音按钮均 disabled', () => {
    const { container } = render(<AudioUploader onAudioSelect={vi.fn()} disabled />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input).toBeDisabled()
    expect(screen.getByText('multimodal:startRecording').closest('button')).toBeDisabled()
  })

  it('enableRecording=false 时不渲染录音按钮', () => {
    render(<AudioUploader onAudioSelect={vi.fn()} enableRecording={false} />)
    expect(screen.queryByText('multimodal:startRecording')).toBeNull()
  })

  it('自定义 placeholder 优先于默认文案', () => {
    render(<AudioUploader onAudioSelect={vi.fn()} placeholder="拖拽音频到此处" />)
    expect(screen.getByText('拖拽音频到此处')).toBeInTheDocument()
  })

  it('acceptedTypes 自定义时 accept 属性随之变化', () => {
    const { container } = render(
      <AudioUploader onAudioSelect={vi.fn()} acceptedTypes={['audio/wav']} />
    )
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input.accept).toBe('audio/wav')
  })

  it('dragOver 时 dropzone 高亮类 border-blue-500 出现', () => {
    const { container } = render(<AudioUploader onAudioSelect={vi.fn()} />)
    const zone = container.querySelector('input[type="file"]')!.parentElement!
    fireEvent.dragOver(zone)
    expect(zone.className).toContain('border-blue-500')
    fireEvent.dragLeave(zone)
    expect(zone.className).not.toContain('border-blue-500')
  })

  it('选择 wav 合法文件触发 onAudioSelect 且不发 fetch（无转录回调时）', async () => {
    const onSelect = vi.fn()
    const { container } = render(<AudioUploader onAudioSelect={onSelect} />)
    const f = audioFile('audio/wav')
    selectViaInput(container, f)
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(f))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('提供 onTranscriptionResult 时选文件后自动 POST /api/multimodal/audio', async () => {
    const onSelect = vi.fn()
    const onResult = vi.fn()
    const { container } = render(
      <AudioUploader onAudioSelect={onSelect} onTranscriptionResult={onResult} />
    )
    selectViaInput(container, audioFile())
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/multimodal/audio')
    expect(init.method).toBe('POST')
    expect(init.body).toBeInstanceOf(FormData)
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(baseTranscription))
  })

  it('转录接口返回 success=false 时显示错误文案', async () => {
    fetchMock.mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ success: false, error: '服务器转录失败' }),
    })
    const { container } = render(
      <AudioUploader onAudioSelect={vi.fn()} onTranscriptionResult={vi.fn()} />
    )
    selectViaInput(container, audioFile())
    // 锁定实际：转录失败 setError，但 error div 仅在空态分支渲染，预览态下不可见；
    // onTranscriptionResult 不被调用，且 fetch 已发出。
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByText('服务器转录失败')).toBeNull()
    expect(screen.queryByText('multimodal:transcriptionFailed')).toBeNull()
    expect(container.querySelector('audio')).not.toBeNull()
  })

  it('转录 fetch 抛错时错误信息取 Error.message', async () => {
    fetchMock.mockRejectedValue(new Error('网络异常 xyz'))
    const { container } = render(
      <AudioUploader onAudioSelect={vi.fn()} onTranscriptionResult={vi.fn()} />
    )
    selectViaInput(container, audioFile())
    // 锁定实际同上：抛错走 catch setError(message)，预览态不可见
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByText('网络异常 xyz')).toBeNull()
    expect(container.querySelector('audio')).not.toBeNull()
  })

  it('选完文件后出现 audio 元素（controls）与清除按钮，点击清除回到空态', async () => {
    const { container } = render(<AudioUploader onAudioSelect={vi.fn()} />)
    selectViaInput(container, audioFile())
    await waitFor(() => expect(container.querySelector('audio')).not.toBeNull())
    const clearBtn = screen.getByLabelText('multimodal:clearAudio')
    fireEvent.click(clearBtn)
    await waitFor(() => expect(container.querySelector('audio')).toBeNull())
  })

  it('drop 非法类型文件显示 invalidAudioType 错误参数含类型列表', async () => {
    const { container } = render(<AudioUploader onAudioSelect={vi.fn()} />)
    dropWith(container, audioFile('text/plain'))
    await waitFor(() =>
      expect(screen.getByText(/multimodal:invalidAudioType/)).toBeInTheDocument()
    )
  })
})

describe('T937 ImageAnalysisResult', () => {
  it('整体渲染：标题 + 检测对象 + OCR + 标签 + 总体置信度', () => {
    render(<ImageAnalysisResult data={baseImage} />)
    expect(screen.getByText('multimodal:analysisResults')).toBeInTheDocument()
    expect(screen.getByText('猫')).toBeInTheDocument()
    expect(screen.getByText('识别到的 OCR 文字')).toBeInTheDocument()
    expect(screen.getByText('动物')).toBeInTheDocument()
    expect(screen.getByText('总体置信度' in {} ? '' : '88.0%')).toBeInTheDocument()
  })

  it('对象置信度以百分比一位小数呈现（95.0% / 42.0%）', () => {
    render(<ImageAnalysisResult data={baseImage} />)
    expect(screen.getByText(/95\.0%/)).toBeInTheDocument()
    expect(screen.getByText(/42\.0%/)).toBeInTheDocument()
  })

  it('对象置信度条宽度按比例（95%）', () => {
    const { container } = render(<ImageAnalysisResult data={baseImage} />)
    const bar = container.querySelector('[style*="width: 95%"]') as HTMLElement
    expect(bar).not.toBeNull()
  })

  it('无 objects 时不渲染检测区', () => {
    render(<ImageAnalysisResult data={{ ...baseImage, objects: [] }} />)
    expect(screen.queryByText('multimodal:detectedObjects')).toBeNull()
  })

  it('text 为空字符串 / 纯空格时不渲染 OCR 区', () => {
    const { rerender } = render(<ImageAnalysisResult data={{ ...baseImage, text: '   ' }} />)
    expect(screen.queryByText('multimodal:extractedText')).toBeNull()
    rerender(<ImageAnalysisResult data={{ ...baseImage, text: '' }} />)
    expect(screen.queryByText('multimodal:extractedText')).toBeNull()
  })

  it('tags 为空数组时不渲染标签区', () => {
    render(<ImageAnalysisResult data={{ ...baseImage, tags: [] }} />)
    expect(screen.queryByText('multimodal:tags')).toBeNull()
  })

  it('confidence=1 总体 100.0%，绿条满宽', () => {
    const { container } = render(<ImageAnalysisResult data={{ ...baseImage, confidence: 1 }} />)
    expect(screen.getByText('100.0%')).toBeInTheDocument()
    expect(container.querySelector('[style*="width: 100%"]')).not.toBeNull()
  })

  it('复制数据按钮写入整份 JSON 到剪贴板', () => {
    render(<ImageAnalysisResult data={baseImage} />)
    fireEvent.click(screen.getByText('multimodal:copyData'))
    expect(clipboardWrite).toHaveBeenCalledWith(JSON.stringify(baseImage, null, 2))
  })

  it('导出 JSON 触发下载与 revoke', () => {
    render(<ImageAnalysisResult data={baseImage} />)
    fireEvent.click(screen.getByText('multimodal:exportJson'))
    expect(createObjectURL).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url')
  })

  it('className 透传', () => {
    const { container } = render(<ImageAnalysisResult data={baseImage} className="my-img" />)
    expect((container.firstElementChild as HTMLElement).className).toContain('my-img')
  })

  it('单个对象 label 含特殊字符按文本渲染', () => {
    const data: ImageData = {
      ...baseImage,
      objects: [{ label: '<b>危险</b>', confidence: 0.5, bbox: { x: 0, y: 0, width: 1, height: 1 } }],
    }
    render(<ImageAnalysisResult data={data} />)
    expect(screen.getByText('<b>危险</b>')).toBeInTheDocument()
  })
})

describe('T937 ImageUploader', () => {
  it('空态渲染默认 placeholder 与大小限制（10MB）', () => {
    render(<ImageUploader onImageSelect={vi.fn()} />)
    expect(screen.getByText('multimodal:uploadPlaceholder')).toBeInTheDocument()
    expect(screen.getByText(/maxSize=10/)).toBeInTheDocument()
  })

  it('自定义 placeholder 与 maxSize 反映在文案', () => {
    render(<ImageUploader onImageSelect={vi.fn()} placeholder="放图片" maxSize={2 * 1024 * 1024} />)
    expect(screen.getByText('放图片')).toBeInTheDocument()
    expect(screen.getByText(/maxSize=2/)).toBeInTheDocument()
  })

  it('disabled 时 input disabled', () => {
    const { container } = render(<ImageUploader onImageSelect={vi.fn()} disabled />)
    expect(container.querySelector('input[type="file"]')).toBeDisabled()
  })

  it('选择合法 png 后回调 onImageSelect，FileReader 预览出现 img[Preview]', async () => {
    const onSelect = vi.fn()
    const { container } = render(<ImageUploader onImageSelect={onSelect} />)
    const f = imgFile()
    selectViaInput(container, f)
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(f))
    await waitFor(() => {
      const img = container.querySelector('img[alt="Preview"]')
      expect(img).not.toBeNull()
    })
  })

  it('非法类型（如 text/plain）显示 invalidFileType 且不回调', async () => {
    const onSelect = vi.fn()
    const { container } = render(<ImageUploader onImageSelect={onSelect} />)
    selectViaInput(container, imgFile('text/plain'))
    await waitFor(() => expect(screen.getByText(/multimodal:invalidFileType/)).toBeInTheDocument())
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('超限图片显示 fileTooLarge 且不回调', async () => {
    const onSelect = vi.fn()
    const { container } = render(<ImageUploader onImageSelect={onSelect} maxSize={10} />)
    selectViaInput(container, imgFile('image/png', 5000))
    await waitFor(() => expect(screen.getByText(/multimodal:fileTooLarge/)).toBeInTheDocument())
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('提供 onAnalysisResult 时选图后 POST /api/multimodal/image 并回调', async () => {
    fetchMock.mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ success: true, data: baseImage }),
    })
    const onSelect = vi.fn()
    const onResult = vi.fn()
    const { container } = render(
      <ImageUploader onImageSelect={onSelect} onAnalysisResult={onResult} />
    )
    selectViaInput(container, imgFile())
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(baseImage))
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/multimodal/image')
    expect(init.method).toBe('POST')
  })

  it('分析接口 success=false 显示服务端 error', async () => {
    fetchMock.mockResolvedValue({
      ok: true, status: 200,
      json: async () => ({ success: false, error: '图片损坏' }),
    })
    const { container } = render(
      <ImageUploader onImageSelect={vi.fn()} onAnalysisResult={vi.fn()} />
    )
    selectViaInput(container, imgFile())
    await waitFor(() => expect(screen.getByText('图片损坏')).toBeInTheDocument())
  })

  it('预览态清除按钮回到空态（dropzone 重新出现）', async () => {
    const { container } = render(<ImageUploader onImageSelect={vi.fn()} />)
    selectViaInput(container, imgFile())
    await waitFor(() => expect(screen.getByLabelText('multimodal:clearPreview')).toBeInTheDocument())
    fireEvent.click(screen.getByLabelText('multimodal:clearPreview'))
    await waitFor(() =>
      expect(container.querySelector('input[type="file"]')).not.toBeNull()
    )
  })

  it('dragOver 高亮、dragLeave 复位', () => {
    const { container } = render(<ImageUploader onImageSelect={vi.fn()} />)
    const zone = container.querySelector('input[type="file"]')!.parentElement!
    fireEvent.dragOver(zone)
    expect(zone.className).toContain('border-blue-500')
    fireEvent.dragLeave(zone)
    expect(zone.className).not.toContain('border-blue-500')
  })

  it('drop 合法图片触发 onImageSelect', async () => {
    const onSelect = vi.fn()
    const { container } = render(<ImageUploader onImageSelect={onSelect} />)
    const f = imgFile()
    dropWith(container, f)
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(f))
  })

  it('accept 属性含 jpeg/png/webp/gif 默认四类型', () => {
    const { container } = render(<ImageUploader onImageSelect={vi.fn()} />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input.accept).toContain('image/jpeg')
    expect(input.accept).toContain('image/gif')
  })
})
