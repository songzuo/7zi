/**
 * 审计日志系统 - 合规服务
 * @module lib/audit-log/compliance-service
 * @version 1.10.0
 */

import type {
  AuditEvent,
  ComplianceReport,
  ComplianceReportConfig,
  ComplianceReportSummary,
  ComplianceReportType,
  AuditQueryFilter,
  AuditAggregationResult,
  AuditTrendResult,
} from './types.js';
import path from 'path';
import type { AuditLogStorage } from './types.js';
import { AuditAnalyticsService } from './analytics-service.js';

/**
 * 合规报告导出选项（R283-C）
 */
export interface AuditComplianceExportOptions {
  /** 导出格式 */
  format: 'json' | 'csv';
  /** 输出路径（可选）。不给则自动生成到导出基目录（默认 `process.cwd()/exports`） */
  outputPath?: string;
  /** 自动生成文件名时使用的基名（可选） */
  fileName?: string;
}

/**
 * CSV 单元格转义结果类型
 */
type CsvCell = string;

/**
 * 审计日志合规服务
 */
export class AuditComplianceService {
  private analyticsService: AuditAnalyticsService;

  /**
   * @param storage 审计日志存储
   * @param exportBaseDir 导出基目录白名单（可选）。
   *   - 设置后，所有显式 `outputPath` 必须落在该目录内；
   *   - 未设置时仍会拒绝含 `..` 的路径穿越写法（并把默认生成路径收敛到
   *     `process.cwd()/exports`）。
   */
  constructor(
    private storage: AuditLogStorage,
    private exportBaseDir?: string
  ) {
    this.analyticsService = new AuditAnalyticsService(storage);
  }

  /**
   * 生成合规报告
   */
  public async generateReport(config: ComplianceReportConfig): Promise<ComplianceReport> {
    const startTime = Date.now();

    // 获取事件
    const events = await this.getEventsForReport(config);

    // 生成摘要
    const summary = this.generateSummary(events, config);

    // 生成统计数据 (如果需要)
    let statistics: AuditAggregationResult[] | undefined;
    if (config.includeSummary) {
      statistics = await this.generateStatistics(config);
    }

    // 生成趋势数据 (如果需要)
    let trends: AuditTrendResult | undefined;
    if (config.includeCharts) {
      trends = await this.analyticsService.getTrends(config.timeRange, 'day');
    }

    const report: ComplianceReport = {
      id: this.generateReportId(),
      generatedAt: new Date(),
      config,
      summary,
      statistics,
      trends,
      events: config.includeDetails ? events : undefined,
    };

    console.info(`Compliance report generated in ${Date.now() - startTime}ms`);

    return report;
  }

  /**
   * 构建报告最终使用的过滤器
   *
   * = 报告类型自带的过滤条件 + 调用方传入的 filter + 报告时间范围。
   *
   * 之前 getEventsForReport 与 generateStatistics 各自拼过滤器，
   * generateStatistics 只用了 config.filter（**完全没带报告类型的过滤条件**），
   * 于是「安全事件报告」的统计数据里混进了所有类别的数据，
   * 报告正文和统计图表自相矛盾。现在两边共用同一个过滤器。
   */
  private buildCombinedFilter(config: ComplianceReportConfig): AuditQueryFilter {
    const typeFilter = this.buildFilterForReportType(config);

    return {
      ...typeFilter,
      ...config.filter,
      timeRange: config.timeRange,
    };
  }

  /**
   * 获取报告所需事件
   */
  private async getEventsForReport(
    config: ComplianceReportConfig
  ): Promise<AuditEvent[]> {
    const filter = this.buildCombinedFilter(config);

    const result = await this.storage.query({
      filter,
      pagination: { page: 1, pageSize: 10000 },
    });

    return result.data;
  }

  /**
   * 根据报告类型构建过滤条件
   */
  private buildFilterForReportType(
    config: ComplianceReportConfig
  ): AuditQueryFilter {
    switch (config.type) {
      case 'user_access':
        return {
          categories: ['user'],
        };

      case 'permission_changes':
        return {
          categories: ['security'],
          actions: ['permission_grant', 'permission_revoke', 'role_assign', 'role_remove'],
        };

      case 'data_access':
        return {
          categories: ['data'],
        };

      case 'security_events':
        return {
          categories: ['security'],
          severities: ['high', 'critical'],
        };

      case 'admin_actions':
        return {
          categories: ['admin'],
        };

      case 'failed_operations':
        return {
          statuses: ['failure'],
        };

      case 'custom':
      default:
        return {};
    }
  }

  /**
   * 生成报告摘要
   */
  private generateSummary(
    events: AuditEvent[],
    _config: ComplianceReportConfig
  ): ComplianceReportSummary {
    const uniqueUsers = new Set<string>();
    let successCount = 0;
    let failureCount = 0;
    const keyFindings: string[] = [];
    const riskFactors: string[] = [];

    // 统计
    for (const event of events) {
      if (event.user?.userId) {
        uniqueUsers.add(event.user.userId);
      }

      if (event.status === 'success') successCount++;
      else if (event.status === 'failure') failureCount++;
    }

    // 识别关键发现
    if (failureCount > successCount * 0.1) {
      keyFindings.push(`High failure rate: ${(failureCount / events.length * 100).toFixed(1)}%`);
      riskFactors.push('High failure rate detected');
    }

    // 检查安全事件
    const securityEvents = events.filter((e) => e.category === 'security');
    if (securityEvents.length > 0) {
      keyFindings.push(`${securityEvents.length} security events recorded`);
    }

    // 检查高严重程度事件
    const criticalEvents = events.filter((e) => e.severity === 'critical');
    if (criticalEvents.length > 0) {
      keyFindings.push(`${criticalEvents.length} critical severity events`);
      riskFactors.push('Critical severity events detected');
    }

    // 检查权限变更
    const permissionChanges = events.filter((e) =>
      ['permission_grant', 'permission_revoke', 'role_assign', 'role_remove'].includes(e.action)
    );
    if (permissionChanges.length > 10) {
      keyFindings.push(`${permissionChanges.length} permission changes`);
      riskFactors.push('Unusual number of permission changes');
    }

    // 风险评估
    let riskLevel: 'low' | 'medium' | 'high' = 'low';
    if (riskFactors.length >= 2) {
      riskLevel = 'high';
    } else if (riskFactors.length === 1) {
      riskLevel = 'medium';
    }

    return {
      totalEvents: events.length,
      uniqueUsers: uniqueUsers.size,
      successCount,
      failureCount,
      keyFindings,
      riskAssessment: riskFactors.length > 0 ? {
        level: riskLevel,
        factors: riskFactors,
      } : undefined,
    };
  }

  /**
   * 生成统计数据
   */
  private async generateStatistics(
    config: ComplianceReportConfig
  ): Promise<AuditAggregationResult[]> {
    const statistics: AuditAggregationResult[] = [];

    // 统计口径必须和报告正文一致 —— 用同一个合并后的过滤器。
    // 原来这里只传 config.filter，丢掉了报告类型自带的过滤条件
    // （比如 security_events 的 categories/severities），
    // 导致报告正文是「安全事件」而统计图表是「全量数据」。
    const filter = this.buildCombinedFilter(config);

    // 按操作类型统计
    statistics.push(
      await this.analyticsService.aggregate({
        field: 'action',
        timeRange: config.timeRange,
        filter,
        limit: 10,
      })
    );

    // 按用户统计
    statistics.push(
      await this.analyticsService.aggregate({
        field: 'user',
        timeRange: config.timeRange,
        filter,
        limit: 10,
      })
    );

    // 按类别统计
    statistics.push(
      await this.analyticsService.aggregate({
        field: 'category',
        timeRange: config.timeRange,
        filter,
      })
    );

    // 按状态统计
    statistics.push(
      await this.analyticsService.aggregate({
        field: 'status',
        timeRange: config.timeRange,
        filter,
      })
    );

    return statistics;
  }

  /**
   * 生成报告ID
   */
  private generateReportId(): string {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 9);
    return `report_${timestamp}_${random}`;
  }

  /**
   * 导出报告为 JSON
   *
   * R283-C：`outputPath` 现在经过路径收敛（拒绝 `..` 穿越 / NUL 字节，
   * 构造时指定了 `exportBaseDir` 时必须落在该目录内），返回**真实落盘路径**。
   */
  public async exportAsJson(
    report: ComplianceReport,
    outputPath: string
  ): Promise<string> {
    const fs = await import('fs/promises');

    const resolvedPath = this.resolveExportPath(outputPath, 'json');

    // 确保目录存在
    const dir = path.dirname(resolvedPath);
    await fs.mkdir(dir, { recursive: true });

    // 如果不包含敏感数据，进行脱敏（返回新对象，不改写入参）
    const reportToExport = this.sanitizeReport(report);

    await fs.writeFile(resolvedPath, JSON.stringify(reportToExport, null, 2), 'utf8');
    return resolvedPath;
  }

  /**
   * 导出报告为 CSV
   *
   * R283-C：
   *  - 路径收敛（与 exportAsJson 一致）；
   *  - **所有**单元格统一做 CSV 字段转义（不再只有 message 加引号）；
   *  - 防 CSV 公式注入（OWASP CSV Injection）：以 `= + - @ \t \r` 开头的值
   *    加 `'` 前缀，避免在 Excel / Numbers / LibreOffice 里被当公式执行；
   *  - 值里的换行被转义成字面量 `\n`，不会破坏 CSV 行结构。
   */
  public async exportAsCsv(
    report: ComplianceReport,
    outputPath: string
  ): Promise<string> {
    const fs = await import('fs/promises');

    const resolvedPath = this.resolveExportPath(outputPath, 'csv');

    // 确保目录存在
    const dir = path.dirname(resolvedPath);
    await fs.mkdir(dir, { recursive: true });

    // 只导出事件列表
    if (!report.events || report.events.length === 0) {
      await fs.writeFile(resolvedPath, 'No events to export', 'utf8');
      return resolvedPath;
    }

    // 构建 CSV 内容
    const headers = [
      'ID',
      'Timestamp',
      'Level',
      'Category',
      'Action',
      'Status',
      'Severity',
      'Message',
      'User ID',
      'Username',
      'Resource Type',
      'Resource ID',
    ];

    const rows = report.events.map((event) => [
      event.id,
      new Date(event.timestamp).toISOString(),
      event.level,
      event.category,
      event.action,
      event.status,
      event.severity,
      event.message || '',
      event.user?.userId || '',
      event.user?.username || '',
      event.resource?.type || '',
      event.resource?.id || '',
    ]);

    const csv = [
      headers.join(','),
      ...rows.map((r) => r.map((cell) => this.escapeCsvCell(cell)).join(',')),
    ].join('\n');
    await fs.writeFile(resolvedPath, csv, 'utf8');

    return resolvedPath;
  }

  /**
   * 统一导出入口（R283-C 新增）
   *
   * 一个方法同时支持 JSON / CSV 两种格式，路径做收敛校验，目录自动创建，
   * 返回**真实落盘路径**（不是调用方请求的路径）。
   *
   * @example
   * ```ts
   * const service = new AuditComplianceService(storage);
   * const report = await service.generateReport(config);
   * const filePath = await service.exportReport(report, {
   *   format: 'csv',
   *   outputPath: './exports/compliance-2026-12.csv',
   * });
   * ```
   *
   * @param report  待导出的合规报告
   * @param options 导出选项（格式 / 输出路径 / 文件名）
   * @returns 真实落盘路径（绝对路径）
   * @throws 路径非法、格式不支持、目录创建失败或写盘失败时抛出，
   *         错误信息里带具体原因。
   */
  public async exportReport(
    report: ComplianceReport,
    options: AuditComplianceExportOptions
  ): Promise<string> {
    if (!options || !options.format) {
      throw new Error('Invalid export options: format is required (json | csv)');
    }

    if (options.format !== 'json' && options.format !== 'csv') {
      throw new Error(
        `Unsupported export format: ${String(options.format)} (expected json | csv)`
      );
    }

    const resolvedPath = this.resolveExportPath(
      options.outputPath,
      options.format,
      options.fileName
    );

    try {
      if (options.format === 'json') {
        return await this.exportAsJson(report, resolvedPath);
      }
      return await this.exportAsCsv(report, resolvedPath);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Failed to export compliance report as ${options.format} to ${resolvedPath}: ${reason}`
      );
    }
  }

  /**
   * 收敛导出输出路径（防路径穿越）
   *
   * 之前 `outputPath` 被直接交给 `fs.mkdir` / `fs.writeFile`，
   * 传入 `../../etc/x` 之类就能写到任意目录。现在做三层收敛：
   *   1. 拒绝含 NUL 字节的路径；
   *   2. 拒绝任何含 `..` 路径段的路径（穿越写法）；
   *   3. 若构造时指定了 `exportBaseDir`，最终路径必须落在该目录内。
   *
   * 未指定 `outputPath` 时，自动生成到导出基目录
   * （默认 `process.cwd()/exports`，可用 `exportBaseDir` 覆盖）。
   */
  private resolveExportPath(
    outputPath?: string,
    format: 'json' | 'csv' = 'json',
    fileName?: string
  ): string {
    if (!outputPath) {
      const base = this.exportBaseDir
        ? path.resolve(this.exportBaseDir)
        : path.resolve(process.cwd(), 'exports');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const name =
        fileName && fileName.trim().length > 0
          ? this.sanitizeFileName(fileName.trim())
          : `compliance-report-${timestamp}.${format}`;
      return path.join(base, name);
    }

    const raw = outputPath;

    if (raw.includes('\0')) {
      throw new Error('Invalid outputPath: contains NUL byte');
    }

    const segments = raw.split(/[\\/]+/);
    if (segments.includes('..')) {
      throw new Error(`Invalid outputPath: path traversal is not allowed (${raw})`);
    }

    const resolved = path.resolve(raw);

    if (this.exportBaseDir) {
      const base = path.resolve(this.exportBaseDir);
      const rel = path.relative(base, resolved);
      if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`Invalid outputPath: must be inside ${base} (got ${raw})`);
      }
    }

    return resolved;
  }

  /**
   * 清洗自动生成的文件名（去掉路径分隔符与穿越片段）
   */
  private sanitizeFileName(fileName: string): string {
    return fileName.replace(/[\\/]+/g, '_').replace(/\.\.+/g, '.');
  }

  /**
   * CSV 单元格转义 + 公式注入防护
   *
   * 规则（OWASP CSV Injection 防护）：
   *  1. 值以 `= + - @ \t \r` 开头时，前面加单引号 `'`，
   *     让 Excel / Numbers / LibreOffice 把它当纯文本而不是公式；
   *  2. 值里的 CR / LF 转义成字面量 `\r` / `\n`，避免破坏 CSV 行结构；
   *  3. 需要时用双引号包裹字段，内部的 `"` 双写成 `""`。
   */
  private escapeCsvCell(value: unknown): CsvCell {
    let text = value === null || value === undefined ? '' : String(value);

    // 1) 公式注入防护
    if (/^[=+\-@\t\r]/.test(text)) {
      text = `'${text}`;
    }

    // 2) 换行转义（防止行结构错乱）
    text = text.replace(/\r\n|\r|\n/g, (m) =>
      m === '\r\n' ? '\\r\\n' : m === '\r' ? '\\r' : '\\n'
    );

    // 3) 字段包裹与引号双写
    if (/[",]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }

    return text;
  }

  /**
   * 脱敏报告
   *
   * 原实现直接 `report.events = report.events.map(...)`，
   * **就地改写了调用方传进来的 report 对象** —— 导出一次之后，
   * 内存里那份报告的邮箱/密码也已经被替换成掩码了，
   * 后续再拿同一个 report 导出「含敏感数据」的版本会拿到脱敏后的数据。
   * 现在返回一份新对象，不碰入参。
   */
  private sanitizeReport(report: ComplianceReport): ComplianceReport {
    if (report.config.includeSensitive) {
      return report;
    }

    // 脱敏事件中的敏感数据
    if (!report.events) {
      return { ...report };
    }

    return {
      ...report,
      events: report.events.map((event) => ({
        ...event,
        user: event.user ? {
          ...event.user,
          email: event.user.email ? this.maskEmail(event.user.email) : undefined,
        } : undefined,
        details: event.details ? this.maskSensitiveFields(event.details) : undefined,
      })),
    };
  }

  /**
   * 脱敏邮箱
   */
  private maskEmail(email: string): string {
    const parts = email.split('@');
    if (parts.length !== 2) return '***@***';

    const local = parts[0];
    const domain = parts[1];

    const maskedLocal = local.length > 2
      ? local[0] + '*'.repeat(local.length - 2) + local[local.length - 1]
      : '***';

    return `${maskedLocal}@${domain}`;
  }

  /**
   * 脱敏敏感字段
   */
  private maskSensitiveFields(obj: Record<string, unknown>): Record<string, unknown> {
    const sensitiveFields = ['password', 'token', 'secret', 'apiKey', 'privateKey'];
    const result: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(obj)) {
      if (sensitiveFields.some((f) => key.toLowerCase().includes(f.toLowerCase()))) {
        result[key] = '***';
      } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        result[key] = this.maskSensitiveFields(value as Record<string, unknown>);
      } else {
        result[key] = value;
      }
    }

    return result;
  }

  /**
   * 生成预定义报告
   */
  public async generatePredefinedReport(
    type: ComplianceReportType,
    days: number = 30
  ): Promise<ComplianceReport> {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - days);

    const config: ComplianceReportConfig = {
      type,
      name: this.getReportName(type),
      timeRange: { start, end },
      includeSummary: true,
      includeDetails: true,
      includeCharts: true,
      format: 'json',
    };

    return this.generateReport(config);
  }

  /**
   * 获取报告名称
   */
  private getReportName(type: ComplianceReportType): string {
    const names: Record<ComplianceReportType, string> = {
      user_access: '用户访问审计报告',
      permission_changes: '权限变更审计报告',
      data_access: '数据访问审计报告',
      security_events: '安全事件审计报告',
      admin_actions: '管理操作审计报告',
      failed_operations: '失败操作审计报告',
      custom: '自定义审计报告',
    };

    return names[type];
  }
}