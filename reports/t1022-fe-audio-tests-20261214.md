# T1022 — 前端 `7zi-frontend/src/lib/audio/**` 零直测补齐（AudioUtils / AudioRecorder）

- 任务单：`docs/dev-task-20261214-R208-T1020-1023.md` → **T1022**
- 执行角色：前端子仓开发子代理
- 日期：2026-12-14
- 子仓：`/root/.openclaw/workspace/7zi-frontend`（主仓 `main`，基线 HEAD `31823ff2fa`）

---

## 一、新增 / 修改文件清单

### 新增（仅本路专属测试文件，共 2 个）

| 文件 | 被测实现 | 用例数 |
| --- | --- | --- |
| `7zi-frontend/src/lib/audio/__tests__/t1022-audio-utils.test.ts` | `7zi-frontend/src/lib/audio/audio-utils.ts`（847 行） | 48 |
| `7zi-frontend/src/lib/audio/__tests__/t1022-audio-recorder.test.ts` | `7zi-frontend/src/lib/audio/audio-recorder.ts`（841 行） | 39 |

合计新增 **87** 条直接用例。

### 修改（无）

- 未改动 `7zi-frontend/src/lib/audio/*.ts`（任何实现文件）
- 未改动 `7zi-frontend/src/test/setup.ts`
- 未改动 `7zi-frontend/src/vitest.d.ts`
- 未改动任何他人既有测试文件（`src/lib/offline/__tests__`、`src/components/analytics/__tests__` 等一律未碰）
- 未执行 `git add` / `commit` / `push` / `reset` / `clean` / `stash`

### 复用的既有替身情况（按任务单要求先 grep 确认）

仓库内已有 `src/lib/audio/__tests__/audio-utils.test.ts` 与 `AudioRecorder.test.ts`，但二者的 fake **只存在于各自测试文件内部**（`MockAudioContext` / `MockMediaRecorder` 为文件内私有类），仓库中**没有**可跨文件 import 的共享替身模块（`src/test/__mocks__/` 下无音频相关替身）。因此按任务单「测试文件内自建轻量 fake」的要求，在两个新测试文件内各自实现了一份最小 fake，**不修改任何共享 setup 文件**。

---

## 二、测试替身设计（文件内自建，未污染全局 setup）

### `t1022-audio-utils.test.ts`

| 替身 | 说明 |
| --- | --- |
| `FakeAudioBuffer` | 实现 `AudioBuffer` 契约：`numberOfChannels` / `length` / `sampleRate` / `duration` / `getChannelData` / `copyFromChannel` / `copyToChannel` |
| `FakeAudioContext` | `createBuffer` / `createAnalyser`（`frequencyBinCount = fftSize / 2`，与真实实现一致）/ `createBufferSource` / `close` |
| `FakeAnalyser` | `getByteFrequencyData` 采用**确定性**填充（`i % 256`），便于断言频谱幅度 |
| `FakeAudioElement` | 模拟 `Audio.src` 赋值后异步触发 `onloadedmetadata` / `onerror`（`queueMicrotask`，无 sleep） |
| `URL.createObjectURL` | vitest 对 jsdom Blob 会抛内部错误（`Vitest cannot read the bytes of a jsdom Blob`），本文件内 `vi.stubGlobal` 换成纯 fake |
| `Blob.prototype.arrayBuffer` | jsdom 24 无此方法，用 `FileReader` 在测试文件内补最小实现 |

### `t1022-audio-recorder.test.ts`

| 替身 | 说明 |
| --- | --- |
| `FakeMediaRecorder` | 完整实现 `state` / `mimeType` / `audioBitsPerSecond` / `start(timeSlice)` / `stop` / `pause` / `resume` / `requestData` / `ondataavailable` / `onstart` / `onstop` / `onpause` / `onresume` / `onerror`，并用 `static instances` 记录实例以便回查事件回调 |
| `FakeAudioContext` | `decodeAudioData` / `createBufferSource` / `createMediaStreamDestination` / `close` |
| `FakeOfflineAudioContext` | `createBufferSource` / `destination` / `startRendering`（供 `convertToMp3` 路径） |
| `navigator.mediaDevices.getUserMedia` | 通过 `Object.defineProperty` 注入，支持 `ok` / `denied`（抛错）/ `no-track`（返回空音轨数组）三种模式 |
| `Blob.prototype.arrayBuffer` | 同上，`FileReader` 最小实现 |

全局装配全部使用 `vi.stubGlobal` / `vi.unstubAllGlobals()`，测试之间零泄漏。

---

## 三、覆盖范围

### `audio-utils.ts`（48 条）

- **降噪 `reduceNoise`**：谱减路径（`reduction = min(strength, noiseLevel / absSample)`）、门限路径（`sample * (1 - strength)`）、`strength = 0`、噪声估计除数怪癖、adaptive 开关、多通道保持、长度/采样率保持
- **增益 `applyGain`**：简单增益、`gain = 0`、自动增益（`targetGain` 与压缩器增益相乘）、`targetGain` 钳制 `[0.1, 10]`、全零输入、多通道 RMS 取算术平均
- **波形 `generateWaveform`**：sine / square / sawtooth / triangle 四种波形首样本与取值域、默认参数、`duration = 0`
- **可视化 `extractWaveformData` / `extractSpectrumData`**：分段峰值、时间轴、步长为 0 的怪癖、频点数与幅度归一化、bin 宽度
- **统计量**：`calculateRMS` / `calculatePeak` / `calculateDynamicRange`（含全零 → 0）
- **`detectSilence`**：首尾静音段、短于 `minDuration` 的忽略、尾部静音单独结算
- **`trimSilence`**：padding 裁剪、全静音副本怪癖
- **`applyFade`**：淡入淡出曲线、无淡变
- **`mixAudioBuffers`**：空数组抛错、增益混合与钳制、最大长度、缺省增益
- **`changePitch` / `changeSpeed`**：±12 半音长度变化、线性插值 vs 整点取样
- **`getMetadata`**：成功元数据（采样率/通道/位深为 0）、加载失败 reject
- **`audioBufferToWav`**：44 字节头字段逐项、`0x7fff`/`0x8000` 缩放、越界钳制
- **`float32ToInt16` / `int16ToFloat32`**：缩放规则、钳制、往返误差
- **便捷函数**：`reduceNoise` / `applyGain` / `generateWaveform` / `extractWaveformData` / `extractSpectrumData` 委托行为

### `audio-recorder.ts`（39 条）

- **启动**：`start` 事件与 `recording` 状态、默认参数（timeSlice 1000 / 采样率 16000 / 单声道）、`getUserMedia` 约束内容、`timeSlice` 透传、重复启动抛 `Already recording`
- **权限与异常分支**：权限拒绝（原始错误透传 + `error` 事件 + `error` 状态）、无音轨抛 `No audio track found`、无可用 MIME 抛 `No supported audio MIME type found`、用户 MIME 受支持优先 / 不受支持回退、`audio/wav` 时不设 `audioBitsPerSecond`
- **数据块与停止**：`dataavailable` 更新 `chunkCount` / `fileSize`、空块忽略、`stopRecording` 返回合并 Blob 与状态重置、未录制抛 `Not recording`、停止后 `track.stop()` 被调用、`getRecordedBlob` 空/非空
- **暂停 / 恢复 / 取消**：`pause` / `resume` 事件与状态、未录制时为空操作、暂停时长计入 `duration` 的怪癖、`cancelRecording` 清数据与释放资源、未录制时为空操作
- **时长**：`getDuration` 与 `getFormattedDuration`（m:ss / h:mm:ss）
- **格式转换**：`convertToWav`（wav 直通 / 解码生成 WAV / 解码失败抛错）、`convertToMp3`（mpeg 直通 / 实际返回 webm 的怪癖）、`convertFormat`（webm / ogg 直通、flac 走 WAV 路径、未知格式抛 `Unsupported target format`）
- **监听器**：`on` / `onStatusChange` 返回取消订阅函数
- **`destroy`**：释放资源并清空监听器

---

## 四、怪癖摘要（契约以真实实现为准，未改任何实现、未改断言迎合）

### `audio-utils.ts`

1. **噪声估计除数与实际读取数不一致**：`noiseLevel` 累加后除以**名义** `noiseSampleCount`（而非实际 min(noiseSampleCount, length)）。缓冲短于噪声采样窗口时噪声被系统性低估（测试用例显式断言 `0.075`）。
2. **自适应估计只在低于门限时更新噪声电平**，且权重固定 0.9/0.1，因此 `adaptive: true/false` 在「恒定高电平」信号上结果完全相同。
3. **自动增益的 RMS 是各通道 RMS 的算术平均**（不是全局 RMS），多通道混音场景下增益会偏低。
4. **自动增益会把「压缩器增益」与「targetGain」相乘**：最终输出 = `input * compressorGain * targetGain`，压缩器本身已经把幅度拉到 `targetLevel`，两者叠加后可能远超 `targetLevel`（实测 0.1 输入 → 0.7 输出时压缩器增益为 1）。
5. **`extractWaveformData` 当 `samples > 缓冲长度` 时步长为 0**，所有段幅度恒为 0（静默失败，无告警）。
6. **`extractSpectrumData` 的 `frequencyBinCount` 依赖 `analyser.fftSize`**，实现里 fftSize 默认 2048 → 1024 个频点；幅度来自 `getByteFrequencyData` 的字节值 / 255。
7. **`trimSilence` 在全静音时并不「原样返回」**：注释声称返回原始音频，实际 `start = 0`、`end = length`，返回的是一份等长副本（已用 `not.toBe(input)` 断言）。
8. **`mixAudioBuffers` 先混合再钳制**，混合阶段不钳制；输出通道数/采样率取 **第一个** buffer，通道数更少的 buffer 会被 `getChannelData(channel)` 取到越界数据（真实浏览器会抛错，本测试未构造该场景）。
9. **`changePitch` 用线性插值**，`changeSpeed` 只做**整点取样**（无插值），两者输出质量不一致。
10. **`changeSpeed` 的 `speed` 未做 0 保护**：`speed = 0` → `newLength = Infinity` → `createBuffer` 抛错。
11. **`audioBufferToWav` 用 `DataView.setInt16` 写入**，对负值是**截断**而非四舍五入（`0.5 * 0x7fff = 16383.5 → 16383`）。
12. **`getMetadata` 的 `sampleRate` / `channels` / `bitDepth` 恒为 0**（Blob 无法直接获取采样率），`format` 直接取 `blob.type.split('/')[1]`。
13. **`getMetadata` 的 `format` 在 `blob.type` 为空时会得到 `undefined`**（实现用 `as AudioFormat` 强转，无运行时校验）。
14. **`generateWaveform` 的 triangle 首样本为 `+amplitude`**（与 sawtooth 的 `-amplitude` 相反），因为 triangle 公式多了一层 `2 * |...| - 1` 的相位翻转。

### `audio-recorder.ts`

15. **`stopRecording` 不会发出 `stop` 的 RecordingEvent**：它用新的 `onstop` 覆盖原处理器，并在调用原处理器前执行 `cleanup()`（把 `this.mediaRecorder` 置为 `null`），原处理器的调用条件 `originalOnStop && this.mediaRecorder` 因此不成立 → 只发 `status: 'idle'`，事件流里没有 `stop`。
16. **`cancelRecording` / `destroy` 不会把 `isRecording` 复位**：`cancelRecording` 走 MediaRecorder 原生 `onstop`（该处理器只 `stopTimer` + 发事件，不改 `isRecording`），所以 `destroy()` 之后 `isRecordingNow()` 仍返回 `true`。
17. **暂停时长被计入 `duration`**：`pausedTime` 在 `startRecording` 的 resume 分支里是 `this.pausedTime += Date.now() - (this.pausedTime || Date.now())`（自相矛盾的写法，恒等于 0），且 `pauseRecording` 只停掉计时器、从不更新 `pausedTime` → 暂停的 5 秒被计入总时长（实测 duration = 7000 而非 2000）。
18. **`startRecording` 从暂停态恢复会重复触发 resume 事件**：既调用 `mediaRecorder.resume()`（触发原生 `onresume` → 发 `resume` 事件），自身又显式 `emit({ type: 'resume' })` → 一次恢复产生 **2 条** `resume` 事件 + 2 条 `recording` 状态。
19. **`getSupportedMimeType` 的优先级链最后是 `audio/mpeg`**，但 `audio/wav` 排在 `audio/mp4` 之后；用户指定的 MIME 不受支持时静默回退到链首（`audio/webm;codecs=opus`）。
20. **`convertToMp3` 实际返回 `audio/webm` Blob**（实现注释自承「真正的 MP3 编码需要 lamejs」），但 MIME 判断上 `audio/mp3` 不在直通名单里（只认 `audio/mpeg` / `audio/mp3`——实际两者都在名单内）。
21. **`convertToFlac` 直接委托 `convertToWav`**，返回的是 WAV 而不是 FLAC。
22. **`convertFormat` 的 `webm` 分支只判断 `blob.type.startsWith('audio/webm')`**，`audio/webm;codecs=opus` 也匹配；而 `ogg` 分支同理。
23. **`convertToWav` / `convertToMp3` 的 `AudioContext` 从不 close**（每次转换泄漏一个 AudioContext）。
24. **格式转换失败时错误信息被二次包装**：`Failed to convert to WAV: ${error}`（原错误变成字符串，堆栈丢失）。
25. **`startRecording` 的 `options` 合并是浅合并**，且 `Required<RecordingOptions>` 的默认值在合并后被部分覆盖时会出现 `undefined`（例如传入 `{ mimeType: undefined }` 会把默认的 `''` 覆盖为 `undefined`）。
26. **`getAudioConstraints` 中用户 `audioConstraints` 排在最后**，可覆盖内建的 `sampleRate` / `channelCount` / 三个开关。

---

## 五、待决项（越界需求，交主管拍板）

1. **`audio-utils.test.ts`（既有文件）中 `getMetadata` 用例失败** —— 失败原因是 vitest 5 对 jsdom Blob 调 `URL.createObjectURL` 抛内部错误（`Vitest cannot read the bytes of a jsdom Blob. This is a Vitest bug`），**与本次改动无关**（基线即失败）。修它需要改 `src/test/setup.ts` 或既有测试文件，超出本单范围，故未动。
2. **`utils.test.ts` 的 `generateId` 断言与实现不符**（期望 `audio_<数字>_<小写>`，实际 `audio_<时间戳36进制>`）—— 同为基线既有失败，属他人文件，未动。
3. **`STTRouter.test.ts` 2 条失败** —— 基线既有失败（`STTRouter.transcribe` 相关），与本次改动无关，未动。
4. **建议主管后续单独开单修复 `audio-recorder.ts` 的上述怪癖**（尤其是 #15「`stopRecording` 不发 stop 事件」与 #16「`destroy` 后 `isRecording` 仍为 true」），否则调用方无法可靠感知录音结束。

---

## 六、真实实跑命令与输出

### 6.1 定向测试（本单要求命令）

```
$ cd /root/.openclaw/workspace/7zi-frontend && npx vitest run src/lib/audio
```

真实输出（尾部）：

```
 Test Files  3 failed | 7 passed (10)
      Tests  4 failed | 248 passed (252)
   Start at  01:15:59
   Duration  25.72s (environment 76%, tests 11%, setup 11%, transform 1%, import 2%)

Environment  jsdom was created 10 times · 52.11s total, 76% of tracked time
```

本路两个新文件均通过：

```
 ✓ src/lib/audio/__tests__/t1022-audio-recorder.test.ts (39 tests) 565ms
 ✓ src/lib/audio/__tests__/t1022-audio-utils.test.ts (48 tests) 430ms
```

4 条失败全部为**基线既有失败**（与本单新增文件无关，见下节基线对照），归属他人在制品 / 既有文件，本单未改：

```
 FAIL  src/lib/audio/__tests__/STTRouter.test.ts > STTRouter > transcribe > should use fallback provider on error (initial run, 1st retry)
 FAIL  src/lib/audio/__tests__/STTRouter.test.ts > STTRouter > language mapping > should map language codes (initial run, 1st retry)
 FAIL  src/lib/audio/__tests__/audio-utils.test.ts > AudioUtils > getMetadata > should get audio metadata (initial run, 1st retry)
 FAIL  src/lib/audio/__tests__/utils.test.ts > Audio Utils > generateId > should generate unique IDs (initial run)
```

### 6.2 基线对照（新增测试文件之前跑同一命令）

```
$ cd /root/.openclaw/workspace/7zi-frontend && npx vitest run src/lib/audio
```

```
 ❯ src/lib/audio/__tests__/STTRouter.test.ts (18 tests | 2 failed) 68ms
 ❯ src/lib/audio/__tests__/utils.test.ts (30 tests | 1 failed) 42ms
 ❯ src/lib/audio/__tests__/audio-utils.test.ts (47 tests | 1 failed) 1419ms
 Test Files  3 failed | 5 passed (8)
      Tests  4 failed | 161 passed (165)
```

→ 基线即 4 条失败（同一批用例），新增 87 条用例后**失败数不变、通过数 161 → 248**。

### 6.3 TypeScript 类型检查

```
$ cd /root/.openclaw/workspace/7zi-frontend && npx tsc --noEmit -p tsconfig.json
```

```
exit=0
```

（无任何输出，0 错误。）

---

## 七、纪律自检

- ✅ 只新增 2 个测试文件，无其他文件改动（`git status --porcelain` 仅显示两个 `??` 条目）
- ✅ 未改 `src/lib/audio/*.ts` 实现
- ✅ 未改 `src/test/setup.ts`、`src/vitest.d.ts`
- ✅ 未改他人测试文件
- ✅ 无 `any` / `@ts-ignore` / `@ts-expect-error`（grep 仅命中注释中的说明文字）
- ✅ 无 `sleep`（时间推进全部用 `vi.useFakeTimers()` + `vi.advanceTimersByTime`）
- ✅ 未执行 `git add` / `commit` / `push` / `reset` / `clean` / `stash`
- ✅ 只跑本路定向测试，未跑全量 vitest
