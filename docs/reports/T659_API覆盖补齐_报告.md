# T659 API覆盖补齐报告

## 目标
独占 src/lib/api/**，补 ≥28 条真实引用生产实现的测试，域内 failed=0，反向验证。

## 基线
命令: npx vitest run src/lib/api --reporter=json --outputFile=/tmp/t659-base.json
- total=266 pass=266 fail=0 (8 test files)

## 新增文件
- src/lib/api/__tests__/t659-api-coverage.test.ts (30 用例, 231 行)
  覆盖: api-error.ts(fromStatusCode/fromError/ValidationError/映射表), api-response-wrapper.ts(success/conflict/429/500/withApiHandler/parseResponse/type-guards), user-messages.ts(async+sync zh/en/fallback/locale/custom/extension), errors/index.ts(factory/Retry-After/subclasses Validation/NotFound/Forbidden/RateLimit/Conflict), errors/middleware.ts(withApiError/withApiAuth/handleAsync/apiSuccessResponse/apiErrorResponse), enhanced-error-handler.ts(自动retryable/消息分类/factories/withEnhancedErrorHandling), api-logger.ts(getClientIp优先级/getUserAgent/extractPath/sanitizeUrl/redacted编码/generateRequestId/metadata), api-performance-logger.ts(getPerformanceSummary分级/checkSlowQuery/THRESHOLDS), error-logger.ts(ErrorStatistics getCount/getAll/getHighFrequency/reset/createApiContext/extractUserId/calculateDuration/createPerformanceLogger), error-middleware.ts(validateRequestHeaders/createApiErrorHandler分类), utils.ts(validateEmail/validatePasswordStrength各维度/parsePaginationParams夹逼/createPaginatedSuccessResponse/setAuthCookies)

## 最终域内实跑
命令: npx vitest run src/lib/api --reporter=json --outputFile=/tmp/t659-final.json
- total=296 pass=296 fail=0 (基线 266 → +30; 9 files, 含 t659 30/30)

## 设计依据 / 踩坑修正(测试侧, 非实现bug)
- sanitizeUrlForLogging 输出 %5BREDACTED%5D(URL编码), 断言按编码后字符串
- ErrorStatistics API 是 getCount/getAll/getHighFrequencyErrors/reset (无 getRate), 按实现写
- createPerformanceLogger().getDuration 是函数, 调用后为数字

## 反向验证
改坏: STATUS_CODE_TO_ERROR[404] NOT_FOUND→BAD_REQUEST (api-error.ts)
- 变红: REV total=30 pass=29 fail=1, RED: "fromStatusCode 映射 404/429/未知"
恢复: cp 备份还原后 RESTORED total=30 pass=30 fail=0; git diff api-error.ts 无差异

## 遗留项
- api-wrapper.ts 本身疑似残缺(重复 withApiHandler 导出/引用未定义符号) 未纳入测试, 本轮未改实现; 建议后续专项清理
- api-logger withApiLogging/logRequestComplete 等日志sink路径未深测(已测纯函数部分)
- 未改任何既有测试断言, 未改生产实现, 未 commit/push
