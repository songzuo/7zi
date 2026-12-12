# T663 音频路由空 catch 修复报告

任务：T663-audio-empty-catch（审计 B-01）
文件：`src/app/api/multimodal/audio/route.ts`（实文件，非 re-export；改前 git status 该文件干净）

## 复核（修复前 grep）

```
grep -n catch src/app/api/multimodal/audio/route.ts
313/369/377/424/454/502/576/600/626: 业务 catch（已有 logger/响应处理）
319,399,418,442,464,480,501,606,632: } catch (_err) {}  ← 9 处空 catch，与审计一致
```
另 369 处 `catch (_err) { // Logger might not be available... }` 已有注释，非空 catch，未改。

## 判断

9 处空 catch 全部包裹 `logger.info/warn/error/debug` 调用本身（意图：日志失败不得掩盖主错误/中断请求，外层均有返回值或上层 logger）。属故意吞错，但原样无任何痕迹，logger 故障时完全静默。最小修复：保留不中断流程语义，加注释说明理由 + `console.warn` 降级到 stderr（无新依赖，不改变响应）。

## 改动（修复后行号，9 处统一模式）

每处：
```ts
// 前: } catch (_err) {}
// 后:
} catch (_logErr) {
  // Intentional: logging must never mask the primary error/flow; fall back to stderr.
  console.warn('[multimodal/audio] logger unavailable', _logErr instanceof Error ? _logErr.message : String(_logErr))
}
```

| 审计行 | 修复后 catch 行 | 包裹日志 |
|---|---|---|
| 319 | 319 | formatTranscriptionResult 内 logger.error |
| 399 | 402 | Audio validation failed (warn) |
| 418 | 424 | Audio file validated (info) |
| 442 | 451 | Audio content validation failed (warn) |
| 464 | 476 | Failed to get multimodal service (error) |
| 480 | 495 | Starting audio transcription (debug) |
| 501 | 519 | Audio transcription completed (info) |
| 606 | 627 | Failed to get provider health status (error, GET) |
| 632 | 656 | Audio provider listing error (error, GET) |

复核：`grep "catch (_err) {}"` → 0 处；`grep -c "logger unavailable"` → 9。

## 测试

- `npx vitest run src/app/api/multimodal/audio/__tests__/route.test.ts src/app/api/multimodal/audio/route.test.ts`
  - 修复后：2 files failed, **15 failed / 5 passed (20)**
  - 对照（`git stash push -- 该文件` 后复跑，再 pop）：**完全相同 15 failed / 5 passed** → 既有失败，非本次引入（失败多为预期 200/500 实得 400，与空 catch 无关）。实际 unstash 成功，9 处改动完好。
- `npx tsc --noEmit --skipLibCheck`：进程长时间无输出，已按环境习惯终止，未取得针对本文件结论（vitest transform 已成功解析该文件）。
- `npx eslint src/app/api/multimodal/audio/route.ts`：ESLint9/minimatch 配置层崩溃 `TypeError: expand is not a function`，与本文件无关，未能 lint。

## 剩余未处理项及原因

- 372 行 `catch (_err) { // Logger might not be available in test environment }`：已有注释、非空 catch，保留（可统一为 console.warn，但非审计 9 处，为最小改动不扩范围）。
- 上述 15 个既有测试失败：超出本任务范围（仅改空 catch），建议另立任务排查 mock/校验预期漂移。
- 未动 vendor/镜像、`.env.production`，未用 git reset/clean/force push。
