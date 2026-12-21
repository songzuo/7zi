/**
 * Tool Executor - Real implementations for MCP tools
 *
 * Provides actual implementations for file operations, shell commands,
 * web search, and browser control with proper error handling and security.
 */

import { exec as execCallback } from 'child_process'
import { promisify } from 'util'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'

const exec = promisify(execCallback)

/**
 * Result structure for tool execution
 */
export interface ToolExecutionResult {
  content: Array<{
    type: 'text' | 'image' | 'resource'
    text?: string
    data?: string
    mimeType?: string
  }>
  isError?: boolean
}

/**
 * Security validation for file paths
 */
export class PathSecurity {
  private static readonly BLOCKED_PATTERNS = [
    /~/, // Home directory expansion
    /\.\./, // Parent directory traversal
    /\/etc\/passwd/i,
    /\/etc\/shadow/i,
    /\.ssh\//i,
    /\.aws\//i,
  ]

  /**
   * 允许访问的根目录。
   * - `process.cwd()`：项目工作目录
   * - `os.tmpdir()`：真实临时目录（CI 里未必是 `/tmp`，因此不能硬编码）
   * - `'/tmp'`：兼容历史行为（既有测试直接使用 `/tmp/...`）
   */
  private static readonly ALLOWED_BASE_DIRS = [process.cwd(), os.tmpdir(), '/tmp']

  /**
   * Validate a file path is safe
   *
   * 运行时必须能承受任意入参类型：调用方（MCP 工具协议）可能传入
   * `undefined` / `number` / `null` 等，`path.normalize()` 对这些会直接抛
   * TypeError，因此这里先做类型检查，再做模式与目录范围检查。
   */
  static validatePath(filePath: unknown): { valid: boolean; error?: string } {
    if (typeof filePath !== 'string') {
      return {
        valid: false,
        error: `Path must be a string, received ${filePath === null ? 'null' : typeof filePath}`,
      }
    }

    let normalized: string
    try {
      normalized = path.normalize(filePath)
    } catch {
      return {
        valid: false,
        error: 'Path could not be normalized',
      }
    }

    // Check for blocked patterns
    for (const pattern of this.BLOCKED_PATTERNS) {
      if (pattern.test(filePath)) {
        return {
          valid: false,
          error: `Path contains blocked pattern: ${pattern}`,
        }
      }
    }

    // Ensure path is within allowed directories.
    // 必须判定「在 baseDir **之内**」而不是「字符串前缀相同」，
    // 否则 `/tmp` 会放行 `/tmpfoo/x.txt`（前缀相同但不在其内）。
    const isAllowed = this.ALLOWED_BASE_DIRS.some(baseDir => {
      const base = path.resolve(baseDir)
      const resolved = path.resolve(base, normalized)
      const baseWithSep = base.endsWith(path.sep) ? base : base + path.sep
      return resolved === base || resolved.startsWith(baseWithSep)
    })

    if (!isAllowed) {
      return {
        valid: false,
        error: 'Path is outside allowed directories',
      }
    }

    return { valid: true }
  }
}

/**
 * File operations
 */
export class FileTools {
  /**
   * Read file contents with optional offset and limit
   */
  static async readFile(
    filePath: unknown,
    options?: { offset?: number; limit?: number }
  ): Promise<ToolExecutionResult> {
    try {
      // Security check (also rejects non-string paths without throwing)
      const validation = PathSecurity.validatePath(filePath)
      if (!validation.valid) {
        return {
          content: [{ type: 'text', text: `Security error: ${validation.error}` }],
          isError: true,
        }
      }

      const safePath = filePath as string

      // Check if file exists
      try {
        await fs.access(safePath)
      } catch (_error) {
        return {
          content: [{ type: 'text', text: `File not found: ${safePath}` }],
          isError: true,
        }
      }

      // Read file
      const content = await fs.readFile(safePath, 'utf-8')
      const lines = content.split('\n')

      // Apply offset and limit
      const offset = options?.offset ? Math.max(1, options.offset) - 1 : 0
      const limit = options?.limit ?? lines.length

      const selectedLines = lines.slice(offset, offset + limit)
      const selectedContent = selectedLines.join('\n')

      return {
        content: [
          {
            type: 'text',
            text: selectedContent,
          },
        ],
      }
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error reading file: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      }
    }
  }

  /**
   * Write content to a file
   */
  static async writeFile(filePath: unknown, content: unknown): Promise<ToolExecutionResult> {
    try {
      // Security check (also rejects non-string paths without throwing)
      const validation = PathSecurity.validatePath(filePath)
      if (!validation.valid) {
        return {
          content: [{ type: 'text', text: `Security error: ${validation.error}` }],
          isError: true,
        }
      }

      if (typeof content !== 'string') {
        return {
          content: [
            {
              type: 'text',
              text: `Security error: Content must be a string, received ${content === null ? 'null' : typeof content}`,
            },
          ],
          isError: true,
        }
      }

      const safePath = filePath as string
      const safeContent = content as string

      // Create parent directories if they don't exist
      const dir = path.dirname(safePath)
      await fs.mkdir(dir, { recursive: true })

      // Write file
      await fs.writeFile(safePath, safeContent, 'utf-8')

      return {
        content: [
          {
            type: 'text',
            text: `Successfully wrote ${safeContent.length} bytes to ${safePath}`,
          },
        ],
      }
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error writing file: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      }
    }
  }

  /**
   * List files in a directory
   */
  static async listFiles(dirPath: unknown): Promise<ToolExecutionResult> {
    try {
      // Security check (also rejects non-string paths without throwing)
      const validation = PathSecurity.validatePath(dirPath)
      if (!validation.valid) {
        return {
          content: [{ type: 'text', text: `Security error: ${validation.error}` }],
          isError: true,
        }
      }

      const safeDir = dirPath as string

      const entries = await fs.readdir(safeDir, { withFileTypes: true })
      const fileList = entries.map(entry => ({
        name: entry.name,
        type: entry.isDirectory() ? 'directory' : 'file',
      }))

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(fileList, null, 2),
          },
        ],
      }
    } catch (error) {
      return {
        content: [
          {
            type: 'text',
            text: `Error listing directory: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        isError: true,
      }
    }
  }
}

/**
 * Command execution
 */
export class CommandTools {
  private static readonly BLOCKED_COMMANDS = [
    /^rm\s+/i,
    /^rm -rf\s+/i,
    /^del\s+/i,
    /^format\s+/i,
    /^fdisk\s+/i,
    /^mkfs\./i,
    /^dd\s+/i,
    /^shutdown\s+/i,
    /^reboot\s+/i,
    /^:(){ :|:& };:/i, // Fork bomb
  ]

  private static readonly ALLOWED_COMMANDS = [
    /^ls\s/,
    /^cat\s/,
    /^grep\s/,
    /^find\s/,
    /^head\s/,
    /^tail\s/,
    /^wc\s/,
    /^echo\s/,
    /^pwd$/,
    /^date$/,
    /^whoami$/,
    /^which\s/,
    /^npm\s/,
    /^node\s/,
    /^git\s/,
  ]

  /**
   * Validate command is safe to execute
   */
  static validateCommand(command: unknown): { valid: boolean; error?: string } {
    if (typeof command !== 'string') {
      return {
        valid: false,
        error: `Command must be a string, received ${command === null ? 'null' : typeof command}`,
      }
    }

    const trimmed = command.trim()

    // Check for blocked commands
    for (const pattern of this.BLOCKED_COMMANDS) {
      if (pattern.test(trimmed)) {
        return {
          valid: false,
          error: `Command is blocked for security reasons`,
        }
      }
    }

    // If not explicitly allowed, require explicit approval (for now we allow it)
    // In production, you might want to restrict to only ALLOWED_COMMANDS
    return { valid: true }
  }

  /**
   * Execute a shell command
   */
  static async executeCommand(
    command: unknown,
    options?: { workdir?: string; timeout?: number }
  ): Promise<ToolExecutionResult> {
    try {
      if (typeof command !== 'string') {
        return {
          content: [
            {
              type: 'text',
              text: `Security error: Command must be a string, received ${command === null ? 'null' : typeof command}`,
            },
          ],
          isError: true,
        }
      }
      // Security check
      const validation = this.validateCommand(command)
      if (!validation.valid) {
        return {
          content: [{ type: 'text', text: `Security error: ${validation.error}` }],
          isError: true,
        }
      }

      const execOptions: { cwd?: string; timeout?: number } = {}
      if (options?.workdir) {
        execOptions.cwd = options.workdir
      }
      if (options?.timeout) {
        execOptions.timeout = options.timeout
      }

      const { stdout, stderr } = await exec(command, execOptions)

      const output = [stdout, stderr].filter(Boolean).join('\n').trim()

      return {
        content: [
          {
            type: 'text',
            text: output || 'Command executed successfully (no output)',
          },
        ],
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error)
      return {
        content: [
          {
            type: 'text',
            text: `Command execution error: ${errorMessage}`,
          },
        ],
        isError: true,
      }
    }
  }
}

/**
 * Web tools (requires integration with OpenClaw browser/search)
 */
export class WebTools {
  /**
   * Web search (placeholder - requires API integration)
   */
  static async webSearch(
    query: string,
    _options?: { count?: number }
  ): Promise<ToolExecutionResult> {
    // Note: This requires integration with OpenClaw's web_search tool
    // For now, return a placeholder indicating integration needed
    return {
      content: [
        {
          type: 'text',
          text:
            `[Integration Required] Web search for: ${query}\n\n` +
            `This tool requires integration with OpenClaw's web_search capability.\n` +
            `Please configure the search API (e.g., Brave Search API) in the environment.`,
        },
      ],
    }
  }

  /**
   * Web fetch (placeholder - requires browser integration)
   */
  static async webFetch(
    url: string,
    _options?: { extractMode?: 'markdown' | 'text' }
  ): Promise<ToolExecutionResult> {
    // Note: This requires integration with OpenClaw's web_fetch tool
    // For now, return a placeholder indicating integration needed
    return {
      content: [
        {
          type: 'text',
          text:
            `[Integration Required] Fetching: ${url}\n\n` +
            `This tool requires integration with OpenClaw's web_fetch capability.\n` +
            `Please configure the browser/fetch API in the environment.`,
        },
      ],
    }
  }
}

/**
 * Main Tool Executor - routes to appropriate tool implementations
 */
export class ToolExecutor {
  /**
   * 构造一个结构化的参数校验错误结果。
   * MCP 工具协议要求：非法参数必须返回 `{ isError: true }` 的结构化结果，
   * 而不是一个抛出的异常（抛异常会让整个工具调用崩溃）。
   */
  private static invalidArgs(message: string): ToolExecutionResult {
    return {
      content: [{ type: 'text', text: `Invalid arguments: ${message}` }],
      isError: true,
    }
  }

  /**
   * 读取字符串类型参数，缺失或类型错误时返回错误描述
   */
  private static requireString(
    args: Record<string, unknown>,
    key: string
  ): { ok: true; value: string } | { ok: false; message: string } {
    const value = args[key]
    if (typeof value !== 'string') {
      return {
        ok: false,
        message: `\`${key}\` must be a string, received ${value === undefined ? 'undefined' : value === null ? 'null' : typeof value}`,
      }
    }
    return { ok: true, value }
  }

  /**
   * 读取可选数字类型参数
   */
  private static optionalNumber(
    args: Record<string, unknown>,
    key: string
  ): { ok: true; value: number | undefined } | { ok: false; message: string } {
    const value = args[key]
    if (value === undefined || value === null) {
      return { ok: true, value: undefined }
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return {
        ok: false,
        message: `\`${key}\` must be a number, received ${typeof value}`,
      }
    }
    return { ok: true, value }
  }

  /**
   * Execute a tool by name with arguments
   */
  static async execute(
    name: string,
    args: Record<string, unknown> | undefined | null
  ): Promise<ToolExecutionResult> {
    const safeArgs: Record<string, unknown> = args ?? {}

    switch (name) {
      // File tools
      case 'read_file': {
        const pathArg = ToolExecutor.requireString(safeArgs, 'path')
        if (!pathArg.ok) {
          return ToolExecutor.invalidArgs(pathArg.message)
        }
        const offset = ToolExecutor.optionalNumber(safeArgs, 'offset')
        if (!offset.ok) {
          return ToolExecutor.invalidArgs(offset.message)
        }
        const limit = ToolExecutor.optionalNumber(safeArgs, 'limit')
        if (!limit.ok) {
          return ToolExecutor.invalidArgs(limit.message)
        }
        return FileTools.readFile(
          pathArg.value,
          offset.value !== undefined || limit.value !== undefined
            ? { offset: offset.value, limit: limit.value }
            : undefined
        )
      }

      case 'write_file': {
        const pathArg = ToolExecutor.requireString(safeArgs, 'path')
        if (!pathArg.ok) {
          return ToolExecutor.invalidArgs(pathArg.message)
        }
        const contentArg = ToolExecutor.requireString(safeArgs, 'content')
        if (!contentArg.ok) {
          return ToolExecutor.invalidArgs(contentArg.message)
        }
        return FileTools.writeFile(pathArg.value, contentArg.value)
      }

      case 'list_files': {
        const pathArg = ToolExecutor.requireString(safeArgs, 'path')
        if (!pathArg.ok) {
          return ToolExecutor.invalidArgs(pathArg.message)
        }
        return FileTools.listFiles(pathArg.value)
      }

      // Command tools
      case 'exec_command': {
        const commandArg = ToolExecutor.requireString(safeArgs, 'command')
        if (!commandArg.ok) {
          return ToolExecutor.invalidArgs(commandArg.message)
        }
        const workdir = safeArgs.workdir
        if (workdir !== undefined && workdir !== null && typeof workdir !== 'string') {
          return ToolExecutor.invalidArgs(`\`workdir\` must be a string, received ${typeof workdir}`)
        }
        const timeout = ToolExecutor.optionalNumber(safeArgs, 'timeout')
        if (!timeout.ok) {
          return ToolExecutor.invalidArgs(timeout.message)
        }
        return CommandTools.executeCommand(commandArg.value, {
          workdir: typeof workdir === 'string' ? workdir : undefined,
          timeout: timeout.value,
        })
      }

      // Web tools
      case 'web_search': {
        const queryArg = ToolExecutor.requireString(safeArgs, 'query')
        if (!queryArg.ok) {
          return ToolExecutor.invalidArgs(queryArg.message)
        }
        const count = ToolExecutor.optionalNumber(safeArgs, 'count')
        if (!count.ok) {
          return ToolExecutor.invalidArgs(count.message)
        }
        return WebTools.webSearch(queryArg.value, { count: count.value })
      }

      case 'web_fetch': {
        const urlArg = ToolExecutor.requireString(safeArgs, 'url')
        if (!urlArg.ok) {
          return ToolExecutor.invalidArgs(urlArg.message)
        }
        const extractMode = safeArgs.extractMode
        if (
          extractMode !== undefined &&
          extractMode !== null &&
          extractMode !== 'markdown' &&
          extractMode !== 'text'
        ) {
          return ToolExecutor.invalidArgs(
            `\`extractMode\` must be 'markdown' or 'text', received ${typeof extractMode}`
          )
        }
        return WebTools.webFetch(urlArg.value, {
          extractMode: extractMode === 'markdown' || extractMode === 'text' ? extractMode : undefined,
        })
      }

      // Browser control (placeholder)
      case 'browser_control':
        return {
          content: [
            {
              type: 'text',
              text:
                `[Integration Required] Browser action: ${safeArgs.action}\n\n` +
                `This tool requires integration with OpenClaw's browser control capability.`,
            },
          ],
        }

      default:
        return {
          content: [{ type: 'text', text: `Unknown tool: ${name}` }],
          isError: true,
        }
    }
  }
}
