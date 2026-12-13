# T1029 — multimodal 跨 realm 上传判定与旧测试契约对齐（2026-12-14）

> 编号说明：R209 任务单中 T1026 已被 automation-engine 测试占用，故本批使用 T1029，避免编号冲突。

## 交付文件

- `src/app/api/multimodal/audio/route.ts`
- `src/app/api/multimodal/image/route.ts`
- `src/app/api/multimodal/audio/route.test.ts`
- `src/app/api/multimodal/audio/__tests__/route.test.ts`
- `src/app/api/multimodal/image/route.test.ts`
- `src/app/api/multimodal/image/__tests__/route.test.ts`
- `reports/t1029-multimodal-realm-upload-tests-20261214.md`

工作区内 `monitoring`、`scripts` 与其他未跟踪文件属其他 worker 在制品，本批不纳入。

## 生产修复

两条路由原先使用 `file instanceof File` 判定 `request.formData()` 返回值。在 Vitest/jsdom 与 undici 的跨 realm 环境中，上传文件并非全局 `File` 的实例，导致合法上传被误判为：

- 音频：`Invalid audio file`
- 图片：`Invalid image file`

本批改为结构化鸭子类型判定 `isUploadedFile`，仍要求：

- `arrayBuffer` 为函数；
- `size` 为数字；
- `type` 为字符串；
- `name` 为字符串。

没有新增依赖，也没有改变路由对类型、大小、语言、处理结果的后续校验。

## 测试对齐

四份旧测试的共同问题：

1. 在 T476 鉴权加固后仍不带 Bearer 凭证调用受保护路由；
2. mock 服务返回扁平形状或伪造错误信封，与现行路由读取结构不一致；
3. 旧断言期待不存在的字段（options、formats、detect_text、detect_faces、language 等）；
4. 音频转录抛错和图片处理抛错的现行状态均为 400，而非旧规格的 500。

本批按现行契约逐项锁定：

- 缺失/非法凭证 → 401；
- 只读角色 → 403；
- 文件缺失、类型非法、语言非法、超限 → 400；
- 成功响应走真实 `createSuccessResponse`；
- provider 抛错 → 400；
- 音频超时 → 503；
- provider 结果失败按文案映射为 400/503。

测试环境限制：jsdom `FormData` 交给 undici 序列化后，101MB 文件会截断为 9 字节且文件名退化为 `blob`。因此文件大小用例直接 stub `request.formData()`，返回带超限 `size` 的 File，绕开序列化层。

## 实跑结果

- `npx vitest run src/app/api/multimodal --reporter=dot --no-color`
  - 7 files passed，93 tests passed。
- 修复测试类型问题后复跑：
  - `src/app/api/multimodal/audio/route.test.ts`
  - `src/app/api/multimodal/audio/__tests__/route.test.ts`
  - 2 files passed，26 tests passed。
- `tsc -p tsconfig.test.json` 筛选本批 audio 测试：
  - 修复前有 4 处错误；
  - 已改为 `ConstructorParameters<typeof NextRequest>[1]`，并通过 `unknown` 中转服务 mock。
  - 修复后筛选无本批 audio 测试错误。

全仓测试类型检查仍可能有其他既有套件的错误，本批不扩大范围。
