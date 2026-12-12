# R196-F：i18n 缺失 key 治理报告

日期：2026-12-12  
范围：`de`、`en`、`es`、`fr`、`ja`、`ko`、`zh` 七语 catalog，以及导航可达的 `/dashboard` 路由。

## 结论

脚本的 `--all` 在修复前报告 233 个文件级 key 候选、161 个条目；CI 基线同样有 161 条。逐文件分类显示，161 条并不是均匀分布在首屏：

| 文件/模块 | 条目数 | 分类与处置 |
|---|---:|---|
| `src/app/[locale]/dashboard/page.tsx` | 13 | **本次修复**：从顶导可达的 `/dashboard` 使用这些 key，但全部仅靠代码内英文 `defaultValue` 兜底；已填入七语 `dashboard` namespace。 |
| `src/components/dashboard/RoomCreateModal.tsx` | 20 | 维持基线技术债，未修改 |
| `src/components/dashboard/RoomJoinPanel.tsx` | 22 | 维持基线技术债，未修改 |
| `src/components/dashboard/RoomParticipantList.tsx` | 10 | 维持基线技术债，未修改 |
| `src/components/dashboard/RoomSettingsPanel.tsx` | 56 | 维持基线技术债，未修改 |
| `src/components/multimodal/AudioTranscriptionResult.tsx` | 13 | 维持基线技术债，未修改 |
| `src/components/multimodal/AudioUploader.tsx` | 11 | 维持基线技术债，未修改 |
| `src/components/multimodal/ImageAnalysisResult.tsx` | 8 | 维持基线技术债，未修改 |
| `src/components/multimodal/ImageUploader.tsx` | 7 | 维持基线技术债，未修改 |
| `src/i18n/hooks.ts` | 1 | **本次修复假阳性**：JSDoc 示例改为 `useTranslations('common')` + `t('siteName')`，其目标 key 在七语中本来存在。 |

首屏/导航/布局的实际核查显示：Navigation（包括动态 `item.labelKey`）、layout/home/about/team/contact 等已审计路径没有 literal、template 或 `t.raw()` 缺失；不存在需要用 namespace 修补的错配。因此本次没有修改 Navigation 或 homepage 组件，没有重命名或删改已存在的 catalog key。

## 本次修改

### 导航可达 dashboard key 的真实补齐

在七个 catalog 的已有 `dashboard` namespace 中新增以下 13 个 key（en 为基准，de/es/fr/ja/ko/zh 同步写入本地化文本），未覆盖任何原有值：

`titleShort`、`autoRefresh`、`updated`、`refresh`、`stats`、`quickActions`、`recentActivity`、`members`、`working`、`busy`、`idle`、`offline`、`footer`。

修复前，页面在七语中都显示代码内的英文回退文本；修复后，真实 translator 解析 catalog 的本地化文本。此改动没有改变代码里的 `defaultValue`，以免扩大组件范围。

### hooks.ts 假阳性修正

`src/i18n/hooks.ts` 的一个 JSDoc 示例用默认命名空间并写 `t('common.siteName')`。实际包装导出的示例应使用 namespace hook：

- `useTranslations('common')`
- `t('siteName')`

目标 `common.siteName` 在七语里原本就存在。该变更只修改注释示例，移除扫描器因错误 namespace 上下文产生的 1 条基线假阳性。

### 新增 catalog 回归测试

新增 `src/i18n/R196-i18n-catalog.test.ts`，不 mock `use-intl/core`：

1. 用真实 translator 遍历七语，断言 13 个 `dashboard.*` key 都能解析为非空真实值，而不是 fallback key。
2. 断言七语 `common.siteName` 可解析。

这堵住了历史测试替身问题在本次涉及路径上的复现面：catalog 若再次缺 key，测试会直接失败。

## 基线更新

运行 `node scripts/check-i18n-keys.mjs --update` 前，先比较了 `--all` 输出与旧基线：基线只移除 14 个因本次修复消失的条目（13 个 dashboard 加 1 个 hooks.ts 假阳性），新增条目为 0。基线由 161 条降至 147 条；剩余条目全部为 room/multimodal 已知技术债。

## 验证原始输出

### 1. CI 模式退出码

```text
$ node scripts/check-i18n-keys.mjs
扫描到 233 个文件级 t() key 候选，缺失 147 个
基线中 147 个条目在当前代码中仍然缺失，✓ 没有新增缺失 key
$ echo $?
0
```

### 2. 全量扫描

```text
$ node scripts/check-i18n-keys.mjs --all
扫描到 233 个文件级 t() key 候选，缺失 147 个
  src/components/dashboard/RoomCreateModal.tsx  ns=room.create            create.xxx
  ...
（只保留了输出开头；全文范围仍是 room/multimodal 技术债）
```

### 3. JSON 与机器可读校验

在更新七个 JSON 前逐文件执行了 `JSON.parse`/`json.tool` 等价校验；重新插入补丁后再次用 `json.loads` 在写回前验证，七个文件均通过。Python 曾生成格式化噪声，故已恢复文件并改为仅插入 13 行/语言的补丁，最终 `git diff --numstat` 为每个语言文件 `13 0`；`hooks.ts` 为 `2 2`（只改注释两行），基线为 `8 22`。

七语 dashboard namespace 现覆盖相同的 13 个键，并与基线共享既有 key 集（其余 room 孤儿树和英文独有结构差异未处理，见下）。

### 4. 定向 Vitest

```text
$ npx vitest run src/i18n/R196-i18n-catalog.test.ts src/components/Navigation.test.tsx

 ✓ src/i18n/R196-i18n-catalog.test.ts (2 tests) 43ms
 ✓ src/components/Navigation.test.tsx (15 tests) 1959ms

 Test Files  2 passed (2)
      Tests  17 passed (17)
```

## 未修复部分及原因

### 房间与多模态组件（147 条仍保持在基线）

审计确认相关组件当前主要被测试引用，并没有从已审计的 nav 路由渲染；文本也没有现成的跨语言来源。按照“不扩散、基线技术债先不动”的范围约束，任务没有：

- 为 `room.*`/`multimodal.*` 39+108 个条目虚构多语言文案；
- 改正组件的 namespace 或调用方式；
- 删除或重命名任何已有 catalog key。

若后续把这些组件接入 production 页面，应先补齐完整 namespace，再用真实 catalog 回归测试覆盖，而不是依赖测试 mock。

### 其他 catalog 结构问题（不在本次范围内）

七个 catalog 并不是简单的同一形状：英文文件先前已重构为对象结构，而其他语言文件中有数组形式的旧顶层数据，`zh.json` 还保留英文文件没有的 `room.*` 孤儿数据。由此产生了数千个跨语言叶键差异，但已审计的已渲染代码路径（literal、模板和 `t.raw()`）并不依赖这些缺口；对远端页面做完整结构迁移会远超本次范围。报告要求：后续若要合并各语言文件，应单独进行结构级迁移和真实渲染回归，不应把本次 13 个 key 补齐误认为整个 catalog 已经同步。

## 改动文件

- `src/i18n/messages/{de,en,es,fr,ja,ko,zh}.json`
- `src/i18n/hooks.ts`（仅 JSDoc 示例）
- `src/i18n/R196-i18n-catalog.test.ts`（新增测试）
- `.github/i18n-missing-baseline.json`（仅移除 14 条）
- `docs/reports/R196-F-i18n-missing-keys.md`（本报告）
