/**
 * 审计日志 - 合规服务导出加固测试（R283-C）
 * @module lib/audit-log/__tests__/compliance-service-r283
 *
 * 覆盖：
 *  - CSV 公式注入防护（OWASP CSV Injection）
 *  - CSV 统一字段转义（引号包裹 / 内部引号双写）
 *  - CSV 值内换行转义（不破坏行结构）
 *  - 导出路径收敛（拒绝 `..` 穿越、NUL 字节、越出基目录白名单）
 *  - 统一导出入口 exportReport()（json/csv、自动建目录、返回真实落盘路径）
 *  - 导出不就地改写调用方传入的 report 对象
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { AuditComplianceService } from '../compliance-service.js';
import { MemoryAuditStorage } from '../storage/memory-storage.js';
import type {
  AuditEvent,
  ComplianceReport,
  ComplianceReportConfig,
} from '../types.js';

const RANGE = {
  start: new Date('2025-01-01T00:00:00.000Z'),
  end: new Date('2027-01-01T00:00:00.000Z'),
};

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  const base: AuditEvent = {
    id: 'evt-1',
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
    level: 'info',
    category: 'user',
    action: 'create',
    status: 'success',
    severity: 'low',
    message: 'Test event',
  } as AuditEvent;

  return { ...base, ...overrides } as AuditEvent;
}

function baseConfig(
  overrides: Partial<ComplianceReportConfig> = {}
): ComplianceReportConfig {
  return {
    type: 'custom',
    name: 'r283-report',
    timeRange: RANGE,
    includeSummary: true,
    includeDetails: true,
    includeCharts: false,
    format: 'json',
    ...overrides,
  };
}

function makeReport(events: AuditEvent[]): ComplianceReport {
  return {
    id: 'report_r283',
    generatedAt: new Date('2026-01-02T00:00:00.000Z'),
    config: baseConfig(),
    summary: {
      totalEvents: events.length,
      uniqueUsers: 1,
      successCount: events.length,
      failureCount: 0,
      keyFindings: [],
    },
    events,
  } as ComplianceReport;
}

describe('AuditComplianceService 导出加固（R283-C）', () => {
  let storage: MemoryAuditStorage;
  let service: AuditComplianceService;
  let tmpDir: string;

  beforeEach(async () => {
    storage = new MemoryAuditStorage();
    service = new AuditComplianceService(storage);
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'audit-r283-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  describe('CSV 公式注入防护', () => {
    it('以 = 开头的单元格应加单引号前缀', async () => {
      const report = makeReport([
        makeEvent({ id: '=cmd|calc' } as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'eq.csv');
      await service.exportAsCsv(report, out);

      const line = (await fs.readFile(out, 'utf8')).split('\n')[1];
      expect(line.startsWith("'=cmd|calc")).toBe(true);
    });

    it('以 + - @ 开头的单元格应加单引号前缀', async () => {
      const report = makeReport([
        makeEvent({ id: 'x1', user: { userId: 'u1', username: '+1+cmd' } } as unknown as Partial<AuditEvent>),
        makeEvent({ id: 'x2', user: { userId: 'u2', username: '-2+cmd' } } as unknown as Partial<AuditEvent>),
        makeEvent({ id: 'x3', user: { userId: 'u3', username: '@SUM(A1)' } } as unknown as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'prefix.csv');
      await service.exportAsCsv(report, out);

      const content = await fs.readFile(out, 'utf8');
      expect(content).toContain("'+1+cmd");
      expect(content).toContain("'-2+cmd");
      expect(content).toContain("'@SUM(A1)");
    });

    it('以制表符 / 回车开头的单元格应加单引号前缀', async () => {
      const report = makeReport([
        makeEvent({ id: '\t=1+1' } as Partial<AuditEvent>),
        makeEvent({ id: '\r=2+2' } as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'ctrl.csv');
      await service.exportAsCsv(report, out);

      const content = await fs.readFile(out, 'utf8');
      expect(content).toContain("'\t=1+1");
      // 回车先加前缀，再被转义成字面量 \r
      expect(content).toContain("'\\r=2+2");
    });

    it('username / resource.id 等非 message 列也应受保护（回归：原来只有 message 加引号）', async () => {
      const report = makeReport([
        makeEvent({
          id: 'evt-1',
          username: '=HYPERLINK("http://evil","x")',
          resource: { type: 'doc', id: '=cmd' },
          user: { userId: '=1', username: '=HYPERLINK("http://evil","x")' },
        } as unknown as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'cols.csv');
      await service.exportAsCsv(report, out);

      const content = await fs.readFile(out, 'utf8');
      // 用户 ID / 用户名 / 资源 ID 三列都要有前缀保护
      expect(content).toContain("'=1");
      expect(content).toContain("'=HYPERLINK");
      expect(content).toContain("'=cmd");
    });

    it('普通值不应被加上多余前缀', async () => {
      const report = makeReport([
        makeEvent({ id: 'evt-normal', username: 'john' } as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'normal.csv');
      await service.exportAsCsv(report, out);

      const content = await fs.readFile(out, 'utf8');
      expect(content).toContain('evt-normal');
      expect(content).not.toContain("'evt-normal");
    });
  });

  describe('CSV 字段统一转义', () => {
    it('含逗号的单元格应被引号包裹', async () => {
      const report = makeReport([
        makeEvent({ id: 'evt,1' } as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'comma.csv');
      await service.exportAsCsv(report, out);

      expect(await fs.readFile(out, 'utf8')).toContain('"evt,1"');
    });

    it('内部引号应双写', async () => {
      const report = makeReport([
        makeEvent({ id: 'say "hi"' } as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'quote.csv');
      await service.exportAsCsv(report, out);

      expect(await fs.readFile(out, 'utf8')).toContain('"say ""hi"""');
    });

    it('值里的换行应被转义且不破坏行结构（回归：原来换行会多出一行）', async () => {
      const report = makeReport([
        makeEvent({ id: 'evt-1', message: 'line1\nline2' } as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'nl.csv');
      await service.exportAsCsv(report, out);

      const content = await fs.readFile(out, 'utf8');
      expect(content.split('\n').length).toBe(2); // 表头 + 1 行
      expect(content).toContain('line1\\nline2');
    });

    it('CRLF 同样被转义', async () => {
      const report = makeReport([
        makeEvent({ id: 'evt-1', message: 'a\r\nb' } as Partial<AuditEvent>),
      ]);
      const out = path.join(tmpDir, 'crlf.csv');
      await service.exportAsCsv(report, out);

      const content = await fs.readFile(out, 'utf8');
      expect(content.split('\n').length).toBe(2);
      expect(content).toContain('a\\r\\nb');
    });
  });

  describe('路径收敛', () => {
    it('exportAsJson 应拒绝含 .. 的路径穿越', async () => {
      const report = makeReport([]);
// 注意：不能用 path.join（它会把 `..` 规范化掉），必须用原始字符串
      const out = `${tmpDir}/../../etc/pwn.json`;

      await expect(service.exportAsJson(report, out)).rejects.toThrow(
        /path traversal is not allowed/i
      );
    });

    it('exportAsCsv 应拒绝含 .. 的路径穿越', async () => {
      const report = makeReport([]);
      const out = `${tmpDir}/../../etc/pwn.csv`;

      await expect(service.exportAsCsv(report, out)).rejects.toThrow(
        /path traversal is not allowed/i
      );
    });

    it('应拒绝含 NUL 字节的路径', async () => {
      const report = makeReport([]);
      await expect(
        service.exportAsJson(report, path.join(tmpDir, 'a\0b.json'))
      ).rejects.toThrow(/NUL byte/i);
    });

    it('指定 exportBaseDir 后，基目录外的路径应被拒绝', async () => {
      const base = path.join(tmpDir, 'allowed');
      const scoped = new AuditComplianceService(storage, base);
      const report = makeReport([]);

      await expect(
        scoped.exportAsJson(report, path.join(tmpDir, 'outside.json'))
      ).rejects.toThrow(/must be inside/i);

      await expect(
        scoped.exportAsJson(report, path.join(base, 'ok.json'))
      ).resolves.toBe(path.join(base, 'ok.json'));
    });

    it('exportReport 也应做路径收敛校验', async () => {
      const report = makeReport([]);
      await expect(
        service.exportReport(report, {
          format: 'json',
          outputPath: `${tmpDir}/../../evil.json`,
        })
      ).rejects.toThrow(/path traversal is not allowed/i);
    });
  });

  describe('exportReport() 统一导出入口', () => {
    it('json 格式应导出并返回真实落盘路径', async () => {
      const report = makeReport([makeEvent({ id: 'evt-1' })]);
      const out = path.join(tmpDir, 'unified.json');

      const result = await service.exportReport(report, {
        format: 'json',
        outputPath: out,
      });

      expect(result).toBe(out);
      const parsed = JSON.parse(await fs.readFile(result, 'utf8'));
      expect(parsed.id).toBe('report_r283');
    });

    it('csv 格式应导出并返回真实落盘路径', async () => {
      const report = makeReport([makeEvent({ id: 'evt-1' })]);
      const out = path.join(tmpDir, 'unified.csv');

      const result = await service.exportReport(report, {
        format: 'csv',
        outputPath: out,
      });

      expect(result).toBe(out);
      const content = await fs.readFile(result, 'utf8');
      expect(content.split('\n')[0]).toContain('ID,Timestamp,Level');
      expect(content).toContain('evt-1');
    });

    it('目录不存在时应自动创建', async () => {
      const report = makeReport([makeEvent({ id: 'evt-1' })]);
      const out = path.join(tmpDir, 'a', 'b', 'c', 'deep.csv');

      const result = await service.exportReport(report, {
        format: 'csv',
        outputPath: out,
      });

      await expect(fs.stat(result)).resolves.toBeDefined();
    });

    it('不传 outputPath 时应落到导出基目录（默认 cwd/exports）', async () => {
      const report = makeReport([makeEvent({ id: 'evt-1' })]);
      const base = path.join(tmpDir, 'base');
      const scoped = new AuditComplianceService(storage, base);

      const result = await scoped.exportReport(report, { format: 'csv' });

      expect(result.startsWith(base + path.sep)).toBe(true);
      await expect(fs.stat(result)).resolves.toBeDefined();
    });

    it('不传 outputPath 且无基目录时应落到 cwd/exports', async () => {
      const report = makeReport([makeEvent({ id: 'evt-1' })]);
      const originalCwd = process.cwd();
      // 用临时工作目录，避免在仓库里留文件
      process.chdir(tmpDir);
      try {
        const result = await service.exportReport(report, { format: 'json' });
        const exportsDir = path.join(tmpDir, 'exports');
        expect(result.startsWith(exportsDir + path.sep)).toBe(true);
        await expect(fs.stat(result)).resolves.toBeDefined();
      } finally {
        process.chdir(originalCwd);
      }
    });

    it('fileName 可指定自动生成的文件名', async () => {
      const report = makeReport([makeEvent({ id: 'evt-1' })]);
      const base = path.join(tmpDir, 'named');
      const scoped = new AuditComplianceService(storage, base);

      const result = await scoped.exportReport(report, {
        format: 'csv',
        fileName: 'my-report.csv',
      });

      expect(path.basename(result)).toBe('my-report.csv');
    });

    it('不支持的格式应抛出带原因的错误', async () => {
      const report = makeReport([]);
      await expect(
        service.exportReport(report, {
          format: 'xlsx' as unknown as 'json',
        })
      ).rejects.toThrow(/Unsupported export format/i);
    });

    it('导出失败应抛出带具体原因的错误', async () => {
      const report = makeReport([makeEvent({ id: 'evt-1' })]);
      // 用一个「已存在为目录」的路径触发写盘失败
      const blocked = path.join(tmpDir, 'blocked.csv');
      await fs.mkdir(blocked, { recursive: true });

      await expect(
        service.exportReport(report, { format: 'csv', outputPath: blocked })
      ).rejects.toThrow(/Failed to export compliance report as csv/i);
    });
  });

  describe('不就地改写入参', () => {
    it('exportAsJson 不应改写调用方的 report 对象', async () => {
      const report = makeReport([
        makeEvent({
          id: 'evt-1',
          user: { userId: 'u1', username: 'john', email: 'john@example.com' },
          details: { password: 'plain' },
        } as unknown as Partial<AuditEvent>),
      ]);
      const snapshot = JSON.parse(JSON.stringify(report));

      await service.exportAsJson(report, path.join(tmpDir, 'no-mutate.json'));

      expect(JSON.parse(JSON.stringify(report))).toEqual(snapshot);
    });

    it('exportAsCsv 不应改写调用方的 report 对象', async () => {
      const report = makeReport([
        makeEvent({
          id: 'evt-1',
          user: { userId: 'u1', username: 'john', email: 'john@example.com' },
        } as unknown as Partial<AuditEvent>),
      ]);
      const snapshot = JSON.parse(JSON.stringify(report));

      await service.exportAsCsv(report, path.join(tmpDir, 'no-mutate.csv'));

      expect(JSON.parse(JSON.stringify(report))).toEqual(snapshot);
    });
  });
});
