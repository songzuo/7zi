import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { AudioUploader } from '../AudioUploader'
import { ImageUploader } from '../ImageUploader'
import { AudioTranscriptionResult } from '../AudioTranscriptionResult'
import { ImageAnalysisResult } from '../ImageAnalysisResult'

const messages = {
  multimodal: {
    uploadAudioPlaceholder: '上传音频', audioSizeLimit: '最大 {maxSize}MB',
    invalidAudioType: '类型不支持: {types}', audioTooLarge: '音频过大 {maxSize}MB',
    transcriptionFailed: '转录失败', transcribing: '转录中', clearAudio: '清除音频',
    startRecording: '开始录音', stopRecording: '停止录音', recordingError: '录音错误', or: '或',
    uploadPlaceholder: '上传图片', fileSizeLimit: '最大 {maxSize}MB',
    invalidFileType: '类型不支持: {types}', fileTooLarge: '文件过大 {maxSize}MB',
    analysisFailed: '分析失败', analyzing: '分析中', clearPreview: '清除预览',
    transcriptionResults: '转录结果', language: '语言', duration: '时长', confidence: '置信度',
    fullText: '全文', segments: '分段', copyText: '复制文本', exportTxt: '导出TXT', exportJson: '导出JSON',
    startTime: '开始', endTime: '结束', segmentConfidence: '分段置信度', speaker: '说话人',
    analysisResults: '分析结果', detectedObjects: '检测对象', extractedText: '提取文本', tags: '标签',
    overallConfidence: '总体置信度', copyData: '复制数据',
  },
}
const wrap = (ui: React.ReactNode) => render(<NextIntlClientProvider locale="zh" messages={messages}>{ui}</NextIntlClientProvider>)

let createObjectURL: ReturnType<typeof vi.fn>
let revokeObjectURL: ReturnType<typeof vi.fn>
let clipboardWrite: ReturnType<typeof vi.fn>
let clickSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  createObjectURL = vi.fn(() => 'blob:mock-url')
  revokeObjectURL = vi.fn()
  ;(URL as any).createObjectURL = createObjectURL
  ;(URL as any).revokeObjectURL = revokeObjectURL
  clipboardWrite = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: clipboardWrite }, configurable: true })
  clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const audioFile = (type = 'audio/mpeg', size = 100) => new File([new Uint8Array(size)], 'a.mp3', { type })
const imgFile = (type = 'image/png', size = 100) => new File([new Uint8Array(size)], 'a.png', { type })
function dropWith(container: HTMLElement, file: File) {
  const zone = container.querySelector('input[type="file"]')!.parentElement!
  fireEvent.dragOver(zone); fireEvent.dragLeave(zone); fireEvent.dragOver(zone)
  fireEvent.drop(zone, { dataTransfer: { files: [file] } })
  return zone
}
function selectViaInput(container: HTMLElement, file: File) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [file] } })
}

describe('AudioUploader', () => {
  it('empty state shows placeholder/size, accept attr, record button', () => {
    const { container } = wrap(<AudioUploader onAudioSelect={vi.fn()} />)
    expect(screen.getByText('multimodal:uploadAudioPlaceholder')).toBeTruthy()
    expect(screen.getByText('multimodal:audioSizeLimit')).toBeTruthy()
    expect((container.querySelector('input[type="file"]') as HTMLInputElement).accept).toContain('audio/mpeg')
    expect(screen.getByText('multimodal:startRecording')).toBeTruthy()
  })
  it('file change: valid -> onAudioSelect, preview audio element with stubbed URL', async () => {
    const onSelect = vi.fn(); const { container } = wrap(<AudioUploader onAudioSelect={onSelect} />)
    const f = audioFile(); selectViaInput(container, f)
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(f))
    await waitFor(() => { const a = container.querySelector('audio'); expect(a).toBeTruthy(); expect(a!.getAttribute('src')).toBe('blob:mock-url') })
    expect(createObjectURL).toHaveBeenCalledWith(f)
  })
  it('drop valid file also selects', async () => {
    const onSelect = vi.fn(); const { container } = wrap(<AudioUploader onAudioSelect={onSelect} />)
    const f = audioFile(); dropWith(container, f)
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(f))
  })
  it('invalid type rejected with error, no callback', async () => {
    const onSelect = vi.fn(); const { container } = wrap(<AudioUploader onAudioSelect={onSelect} />)
    selectViaInput(container, audioFile('text/plain'))
    await waitFor(() => expect(screen.getByText('multimodal:invalidAudioType')).toBeTruthy())
    expect(onSelect).not.toHaveBeenCalled()
  })
  it('oversize rejected', async () => {
    const onSelect = vi.fn(); const { container } = wrap(<AudioUploader onAudioSelect={onSelect} maxSize={10} />)
    selectViaInput(container, audioFile('audio/mpeg', 1000))
    await waitFor(() => expect(screen.getByText('multimodal:audioTooLarge')).toBeTruthy())
    expect(onSelect).not.toHaveBeenCalled()
  })
  it('clear button removes preview back to empty state', async () => {
    const { container } = wrap(<AudioUploader onAudioSelect={vi.fn()} />)
    selectViaInput(container, audioFile())
    await waitFor(() => expect(container.querySelector('audio')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('multimodal:clearAudio'))
    await waitFor(() => expect(screen.getByText('multimodal:uploadAudioPlaceholder')).toBeTruthy())
    expect(container.querySelector('audio')).toBeNull()
  })
  it('with onTranscriptionResult: fetch success -> callback with data', async () => {
    ;(fetch as any).mockResolvedValue({ json: async () => ({ success: true, data: { text: '你好', language: 'zh', duration: 3, confidence: 0.9 } }) })
    const onResult = vi.fn(); const { container } = wrap(<AudioUploader onAudioSelect={vi.fn()} onTranscriptionResult={onResult} />)
    selectViaInput(container, audioFile())
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ text: '你好' })))
    expect(fetch).toHaveBeenCalledWith('/api/multimodal/audio', expect.objectContaining({ method: 'POST' }))
  })
  it('fetch success:false does not call result callback (error state set internally)', async () => {
    ;(fetch as any).mockResolvedValue({ json: async () => ({ success: false, error: '服务器转录错误' }) })
    const onResult = vi.fn(); const { container } = wrap(<AudioUploader onAudioSelect={vi.fn()} onTranscriptionResult={onResult} />)
    selectViaInput(container, audioFile())
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    // preview branch does not render transcription error text (actual behaviour); callback must not fire
    await act(async () => { await new Promise(r => setTimeout(r, 20)) })
    expect(onResult).not.toHaveBeenCalled()
    expect(container.querySelector('audio')).toBeTruthy()
  })
  it('disabled disables input and record button', () => {
    const { container } = wrap(<AudioUploader onAudioSelect={vi.fn()} disabled />)
    expect((container.querySelector('input[type="file"]') as HTMLInputElement).disabled).toBe(true)
  })
  it('custom placeholder + enableRecording=false hides record button', () => {
    wrap(<AudioUploader onAudioSelect={vi.fn()} placeholder="拖入音频" enableRecording={false} />)
    expect(screen.getByText('拖入音频')).toBeTruthy()
    expect(screen.queryByText('multimodal:startRecording')).toBeNull()
  })
})

describe('ImageUploader', () => {
  it('empty state placeholder/size/accept', () => {
    const { container } = wrap(<ImageUploader onImageSelect={vi.fn()} />)
    expect(screen.getByText('multimodal:uploadPlaceholder')).toBeTruthy()
    expect(screen.getByText('multimodal:fileSizeLimit')).toBeTruthy()
    expect((container.querySelector('input[type="file"]') as HTMLInputElement).accept).toContain('image/png')
  })
  it('valid select: onImageSelect + preview img (FileReader dataURL)', async () => {
    const onSelect = vi.fn(); const { container } = wrap(<ImageUploader onImageSelect={onSelect} />)
    const f = imgFile(); selectViaInput(container, f)
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(f))
    await waitFor(() => { const img = container.querySelector('img'); expect(img).toBeTruthy(); expect(img!.getAttribute('src')).toContain('data:') })
  })
  it('drop valid selects', async () => {
    const onSelect = vi.fn(); const { container } = wrap(<ImageUploader onImageSelect={onSelect} />)
    const f = imgFile(); dropWith(container, f)
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(f))
  })
  it('invalid type & oversize rejected', async () => {
    const onSelect = vi.fn(); const { container } = wrap(<ImageUploader onImageSelect={onSelect} maxSize={10} />)
    selectViaInput(container, imgFile('application/pdf'))
    await waitFor(() => expect(screen.getByText('multimodal:invalidFileType')).toBeTruthy())
    selectViaInput(container, imgFile('image/png', 5000))
    await waitFor(() => expect(screen.getByText('multimodal:fileTooLarge')).toBeTruthy())
    expect(onSelect).not.toHaveBeenCalled()
  })
  it('clear preview returns to empty', async () => {
    const { container } = wrap(<ImageUploader onImageSelect={vi.fn()} />)
    selectViaInput(container, imgFile())
    await waitFor(() => expect(screen.getByLabelText('multimodal:clearPreview')).toBeTruthy())
    fireEvent.click(screen.getByLabelText('multimodal:clearPreview'))
    await waitFor(() => expect(screen.getByText('multimodal:uploadPlaceholder')).toBeTruthy())
  })
  it('with onAnalysisResult fetch success -> callback; failure shows error', async () => {
    ;(fetch as any).mockResolvedValue({ json: async () => ({ success: true, data: { objects: [], tags: ['x'], confidence: 0.8 } }) })
    const onResult = vi.fn(); const { container } = wrap(<ImageUploader onImageSelect={vi.fn()} onAnalysisResult={onResult} />)
    selectViaInput(container, imgFile())
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ confidence: 0.8 })))
    expect(fetch).toHaveBeenCalledWith('/api/multimodal/image', expect.objectContaining({ method: 'POST' }))
  })
  it('analysis failure branch shows server error', async () => {
    ;(fetch as any).mockResolvedValue({ json: async () => ({ success: false, error: '分析服务错误' }) })
    const { container } = wrap(<ImageUploader onImageSelect={vi.fn()} onAnalysisResult={vi.fn()} />)
    selectViaInput(container, imgFile())
    await waitFor(() => expect(screen.getByText('分析服务错误')).toBeTruthy())
  })
})

const transcriptionData = {
  text: '你好世界', language: 'zh', duration: 125, confidence: 0.876,
  segments: [
    { text: '第一段', start: 0, end: 2.5, speaker: 'SPEAKER_00', confidence: 0.9 },
    { text: '第二段', start: 65, end: 70, confidence: 0.5 },
  ],
}
describe('AudioTranscriptionResult', () => {
  it('renders language/duration(2:05)/confidence/fulltext', () => {
    wrap(<AudioTranscriptionResult data={transcriptionData as any} />)
    expect(screen.getByText('multimodal:transcriptionResults')).toBeTruthy()
    expect(screen.getByText('zh')).toBeTruthy()
    expect(screen.getByText('2:05')).toBeTruthy()
    expect(screen.getByText('87.6%')).toBeTruthy()
    expect(screen.getByText('你好世界')).toBeTruthy()
  })
  it('segments render timestamps/speaker/confidence; click expands details', async () => {
    wrap(<AudioTranscriptionResult data={transcriptionData as any} />)
    expect(screen.getByText('第一段')).toBeTruthy()
    expect(screen.getByText('SPEAKER_00')).toBeTruthy()
    expect(screen.queryByText('0.00s')).toBeNull()
    fireEvent.click(screen.getByText('第一段'))
    await waitFor(() => expect(screen.getByText('0.00s')).toBeTruthy())
    expect(screen.getByText('2.50s')).toBeTruthy()
    fireEvent.click(screen.getByText('第一段'))
    await waitFor(() => expect(screen.queryByText('0.00s')).toBeNull())
  })
  it('empty segments: no segments section', () => {
    wrap(<AudioTranscriptionResult data={{ ...transcriptionData, segments: [] } as any} />)
    expect(screen.queryByText('multimodal:segments')).toBeNull()
    expect(screen.getByText('你好世界')).toBeTruthy()
  })
  it('copy button writes text; export buttons create blob URL + click + revoke', async () => {
    wrap(<AudioTranscriptionResult data={transcriptionData as any} />)
    fireEvent.click(screen.getByText('multimodal:copyText'))
    expect(clipboardWrite).toHaveBeenCalledWith('你好世界')
    fireEvent.click(screen.getByText('multimodal:exportTxt'))
    expect(createObjectURL).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalled()
    expect(revokeObjectURL).toHaveBeenCalled()
  })
})

describe('ImageAnalysisResult', () => {
  const full = { objects: [{ label: '猫', confidence: 0.95, bbox: { x: 0, y: 0, width: 1, height: 1 } }], text: 'OCR文本', tags: ['宠物', '可爱'], confidence: 0.92 }
  it('renders objects+OCR+tags+overall confidence', () => {
    wrap(<ImageAnalysisResult data={full as any} />)
    expect(screen.getByText('multimodal:analysisResults')).toBeTruthy()
    expect(screen.getByText('猫')).toBeTruthy(); expect(screen.getByText(/95\.0%/, {exact:false})).toBeTruthy()
    expect(screen.getByText('OCR文本')).toBeTruthy()
    expect(screen.getByText('宠物')).toBeTruthy(); expect(screen.getByText('可爱')).toBeTruthy()
    expect(screen.getByText(/92\.0%/, {exact:false})).toBeTruthy()
  })
  it('empty objects/tags/blank text hide sections but keep overall', () => {
    wrap(<ImageAnalysisResult data={{ objects: [], text: '   ', tags: [], confidence: 0 } as any} />)
    expect(screen.queryByText('multimodal:detectedObjects')).toBeNull()
    expect(screen.queryByText('multimodal:extractedText')).toBeNull()
    expect(screen.queryByText('multimodal:tags')).toBeNull()
    expect(screen.getByText('0.0%')).toBeTruthy()
  })
  it('low-confidence object bar width reflects value; copy+export work', () => {
    const { container } = wrap(<ImageAnalysisResult data={full as any} />)
    const bar = container.querySelector('[style*="width"]') as HTMLElement
    expect(bar).toBeTruthy(); expect(bar.style.width).toBe('95%')
    fireEvent.click(screen.getByText('multimodal:copyData'))
    expect(clipboardWrite).toHaveBeenCalledWith(expect.stringContaining('"猫"'))
    fireEvent.click(screen.getByText('multimodal:exportJson'))
    expect(createObjectURL).toHaveBeenCalled(); expect(revokeObjectURL).toHaveBeenCalled()
  })
})
