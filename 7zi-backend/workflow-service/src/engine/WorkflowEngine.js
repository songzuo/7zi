/**
 * 工作流执行引擎
 * 支持分布式执行、断点续传、失败重试
 */

const { v4: uuidv4 } = require('uuid');
const EventEmitter = require('events');

class WorkflowEngine extends EventEmitter {
  constructor(options = {}) {
    super();
    this.workflows = new Map();
    this.executions = new Map();
    this.executors = new Map();
    this.checkpoints = new Map();
    
    this.config = {
      maxParallelTasks: options.maxParallelTasks || 10,
      checkpointInterval: options.checkpointInterval || 5000,
      defaultTimeout: options.defaultTimeout || 3600,
      retryStrategy: options.retryStrategy || 'exponential',
      ...options
    };
  }

  /**
   * 注册工作流
   */
  registerWorkflow(workflow) {
    this.validateWorkflow(workflow);
    this.workflows.set(workflow.id, workflow);
    this.emit('workflow:registered', workflow);
    return workflow.id;
  }

  /**
   * 验证工作流定义
   */
  validateWorkflow(workflow) {
    if (!workflow.id || !workflow.name || !workflow.version) {
      throw new Error('Invalid workflow: missing required fields');
    }
    if (!workflow.nodes || workflow.nodes.length === 0) {
      throw new Error('Invalid workflow: no nodes defined');
    }
    if (!workflow.nodes.find(n => n.type === 'start')) {
      throw new Error('Invalid workflow: no start node');
    }
    return true;
  }

  /**
   * 执行工作流
   */
  async execute(workflowId, variables = {}) {
    const workflow = this.workflows.get(workflowId);
    if (!workflow) {
      throw new Error(`Workflow not found: ${workflowId}`);
    }

    const executionId = uuidv4();
    const execution = {
      id: executionId,
      workflowId,
      status: 'pending',
      startTime: new Date().toISOString(),
      variables: { ...workflow.variables, ...variables },
      nodeExecutions: [],
      checkpoints: []
    };

    this.executions.set(executionId, execution);
    this.emit('execution:started', execution);

    try {
      execution.status = 'running';
      await this.runExecution(execution);
      execution.status = 'completed';
      execution.endTime = new Date().toISOString();
      this.emit('execution:completed', execution);
    } catch (error) {
      execution.status = 'failed';
      execution.error = {
        message: error.message,
        stack: error.stack,
        timestamp: new Date().toISOString()
      };
      execution.endTime = new Date().toISOString();
      this.emit('execution:failed', { execution, error });
    }

    return execution;
  }

  /**
   * 运行执行实例
   */
  async runExecution(execution) {
    const workflow = this.workflows.get(execution.workflowId);
    const startNode = workflow.nodes.find(n => n.type === 'start');
    
    if (!startNode) {
      throw new Error('No start node found');
    }

    // 启动检查点定时器
    const checkpointTimer = this.startCheckpointTimer(execution);

    try {
      await this.executeNode(execution, startNode.id);
    } finally {
      clearInterval(checkpointTimer);
    }
  }

  /**
   * 执行单个节点
   */
  async executeNode(execution, nodeId, input = {}, attempt = 0) {
    const workflow = this.workflows.get(execution.workflowId);
    const node = workflow.nodes.find(n => n.id === nodeId);
    
    if (!node) {
      throw new Error(`Node not found: ${nodeId}`);
    }

    const nodeExecution = {
      nodeId,
      status: 'running',
      startTime: new Date().toISOString(),
      input,
      retryCount: attempt
    };

    execution.nodeExecutions.push(nodeExecution);
    this.emit('node:started', { execution, node });

    try {
      // 执行节点逻辑
      const output = await this.executeNodeLogic(node, execution, input);
      
      nodeExecution.status = 'completed';
      nodeExecution.output = output;
      nodeExecution.endTime = new Date().toISOString();
      this.emit('node:completed', { execution, node, output });

      // 执行后续节点
      await this.executeNextNodes(execution, nodeId, output);

      return output;
    } catch (error) {
      // 失败重试
      // 注意：attempt 必须跨递归调用传递，否则每次递归都会重新计数，
      // 导致 maxAttempts 永远达不到上限（无限重试，测试进程挂死）。
      if (node.retry && attempt < node.retry.maxAttempts) {
        const nextAttempt = attempt + 1;
        nodeExecution.retryCount = nextAttempt;
        this.emit('node:retry', { execution, node, attempt: nextAttempt });

        await this.delay(this.calculateBackoff(node.retry, nextAttempt));
        return this.executeNode(execution, nodeId, input, nextAttempt);
      }

      nodeExecution.status = 'failed';
      nodeExecution.error = {
        message: error.message,
        stack: error.stack,
        timestamp: new Date().toISOString()
      };
      nodeExecution.endTime = new Date().toISOString();
      this.emit('node:failed', { execution, node, error });
      
      throw error;
    }
  }

  /**
   * 执行节点逻辑
   */
  async executeNodeLogic(node, execution, input) {
    const executor = this.executors.get(node.type);
    
    if (!executor) {
      throw new Error(`No executor for node type: ${node.type}`);
    }

    // 超时控制
    const timeout = node.timeout || this.config.defaultTimeout;

    const timeoutPromise = this.createTimeoutPromise(timeout);

    try {
      return await Promise.race([
        executor.execute(node, execution, input),
        timeoutPromise
      ]);
    } finally {
      // 竞速结束后必须清掉超时定时器，否则它会一直把事件循环撑住（进程无法退出）
      timeoutPromise.cancel();
    }
  }

  /**
   * 执行后续节点
   */
  async executeNextNodes(execution, nodeId, output) {
    const workflow = this.workflows.get(execution.workflowId);
    const outgoingEdges = workflow.edges.filter(e => e.source === nodeId);

    // 并行执行
    if (output && output.parallel) {
      await Promise.all(
        outgoingEdges.map(edge => {
          if (this.evaluateCondition(edge.condition, execution, output)) {
            return this.executeNode(execution, edge.target, output);
          }
          return Promise.resolve();
        })
      );
    } else {
      // 串行执行
      for (const edge of outgoingEdges) {
        if (this.evaluateCondition(edge.condition, execution, output)) {
          await this.executeNode(execution, edge.target, output);
        }
      }
    }
  }

  /**
   * 条件求值
   */
  evaluateCondition(condition, execution, output) {
    if (!condition) return true;
    
    try {
      // 使用安全的表达式求值
      const context = { 
        variables: execution.variables, 
        output,
        $: output 
      };
      return this.safeEval(condition, context);
    } catch (error) {
      this.emit('condition:error', { condition, error });
      return false;
    }
  }

  /**
   * 安全表达式求值
   */
  safeEval(expression, context = {}) {
    if (typeof expression !== 'string') return false;

    const trimmed = expression.trim();
    if (!trimmed) return false;

    const substituted = trimmed.replace(/\$\{([^}]+)\}/g, (match, rawPath) => {
      const path = rawPath.trim();

      // ${true} / ${false} / ${null} 等字面量关键字
      if (/^(true|false|null|undefined)$/i.test(path)) {
        return path.toLowerCase();
      }

      // 路径格式非法（如 'a..b' / '.a' / 'a.'）——这属于表达式书写错误，
      // 必须抛出让 evaluateCondition 捕获并 emit 'condition:error'。
      // 若静默替换成 undefined，调用方无法区分"条件为 false"与"条件写错了"。
      if (path.split('.').some(part => part === '')) {
        throw new SyntaxError(`Invalid placeholder path: ${path}`);
      }

      const value = this.resolveConditionValue(path, context);
      return this.toLiteral(value);
    });

    // 求值失败（表达式语法错误等）直接向上抛——
    // evaluateCondition 依赖这个异常来 emit 'condition:error'。
    // 在这里吞掉会让调用方无法区分"条件为 false"和"条件求值出错"。
    const scope = this.buildEvalScope(context);
    const fn = new Function('scope', `with (scope) { return (${substituted}); }`);
    return Boolean(fn(scope));
  }

  /**
   * 解析条件中引用的值
   * 优先在上下文根对象查找，找不到时回退到 execution.variables
   */
  resolveConditionValue(path, context) {
    let value = this.resolvePath(path, context);

    if (
      value === undefined &&
      context &&
      context.variables &&
      typeof context.variables === 'object'
    ) {
      value = this.resolvePath(path, context.variables);
    }

    return value;
  }

  /**
   * 将值转换为 JS 字面量，避免变量内容被当作代码执行
   */
  toLiteral(value) {
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';

    switch (typeof value) {
      case 'string':
        return JSON.stringify(value);
      case 'number':
      case 'boolean':
        return String(value);
      case 'object':
        try {
          return JSON.stringify(value);
        } catch {
          return 'undefined';
        }
      default:
        return 'undefined';
    }
  }

  /**
   * 构建求值作用域
   * 上下文键优先，其次是 output 的扁平化键（便于 branch === 'valid' 这类写法）
   */
  buildEvalScope(context) {
    const scope = {};

    if (context && typeof context === 'object') {
      for (const [key, value] of Object.entries(context)) {
        scope[key] = value;
      }

      const output = context.output;
      if (output && typeof output === 'object' && !Array.isArray(output)) {
        for (const [key, value] of Object.entries(output)) {
          if (!(key in scope)) scope[key] = value;
        }
      }
    }

    return scope;
  }

  /**
   * 解析路径
   * 支持点号路径 (a.b.c) 与数组下标 (a[0].b)
   */
  resolvePath(path, context) {
    if (typeof path !== 'string') return undefined;

    const segments = path
      .replace(/\[(\d+)\]/g, '.$1')
      .split('.')
      .filter(part => part !== '');

    let value = context;

    for (const part of segments) {
      if (value === null || value === undefined) return undefined;
      value = value[part];
    }

    return value;
  }

  /**
   * 创建检查点
   */
  createCheckpoint(execution) {
    // execution.nodeExecutions / execution.checkpoints / execution.variables
    // 可能缺失（例如最小 execution 对象），这里做防御性默认处理
    const nodeExecutions = Array.isArray(execution.nodeExecutions) ? execution.nodeExecutions : [];
    const lastNode = nodeExecutions.length > 0 ? nodeExecutions[nodeExecutions.length - 1] : undefined;
    const checkpoint = {
      id: uuidv4(),
      // 与 this.executions 的 key 语义对齐：写入 executionId，
      // resumeFromCheckpoint 据此查找 execution
      executionId: execution.id,
      timestamp: new Date().toISOString(),
      nodeId: lastNode ? lastNode.nodeId : undefined,
      state: {
        variables: { ...(execution.variables || {}) },
        nodeExecutions: [...nodeExecutions]
      }
    };

    if (Array.isArray(execution.checkpoints)) {
      execution.checkpoints.push(checkpoint);
    }
    this.checkpoints.set(checkpoint.id, checkpoint);
    this.emit('checkpoint:created', { execution, checkpoint });
    
    return checkpoint;
  }

  /**
   * 从检查点恢复
   */
  async resumeFromCheckpoint(checkpointId) {
    const checkpoint = this.checkpoints.get(checkpointId);
    if (!checkpoint) {
      throw new Error(`Checkpoint not found: ${checkpointId}`);
    }

    const execution = this.executions.get(checkpoint.executionId);
    if (!execution) {
      throw new Error(`Execution not found: ${checkpoint.executionId}`);
    }

    // 恢复状态
    execution.variables = checkpoint.state.variables;
    execution.nodeExecutions = checkpoint.state.nodeExecutions;
    execution.status = 'running';

    this.emit('execution:resumed', { execution, checkpoint });
    
    // 继续执行
    await this.runExecution(execution);
    
    return execution;
  }

  /**
   * 暂停执行
   */
  pauseExecution(executionId) {
    const execution = this.executions.get(executionId);
    if (!execution) {
      throw new Error(`Execution not found: ${executionId}`);
    }

    execution.status = 'paused';
    this.createCheckpoint(execution);
    this.emit('execution:paused', execution);
    
    return execution;
  }

  /**
   * 取消执行
   */
  cancelExecution(executionId) {
    const execution = this.executions.get(executionId);
    if (!execution) {
      throw new Error(`Execution not found: ${executionId}`);
    }

    execution.status = 'cancelled';
    execution.endTime = new Date().toISOString();
    this.emit('execution:cancelled', execution);
    
    return execution;
  }

  /**
   * 注册节点执行器
   */
  registerExecutor(nodeType, executor) {
    this.executors.set(nodeType, executor);
    this.emit('executor:registered', { nodeType, executor });
  }

  /**
   * 启动检查点定时器
   */
  startCheckpointTimer(execution) {
    return setInterval(() => {
      if (execution.status === 'running') {
        this.createCheckpoint(execution);
      }
    }, this.config.checkpointInterval);
  }

  /**
   * 计算退避时间
   */
  calculateBackoff(retryConfig, attempt) {
    const { backoffStrategy, initialDelay, maxDelay } = retryConfig;
    
    switch (backoffStrategy) {
      case 'fixed':
        return Math.min(initialDelay, maxDelay);
      case 'linear':
        return Math.min(initialDelay * attempt, maxDelay);
      case 'exponential':
      default:
        return Math.min(initialDelay * Math.pow(2, attempt - 1), maxDelay);
    }
  }

  /**
   * 延迟函数
   */
  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * 创建超时 Promise
   */
  createTimeoutPromise(seconds) {
    let timer = null;

    const promise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Execution timeout')), seconds * 1000);
      // 定时器默认会阻止进程退出，这里主动 unref，
      // 保证即使调用方忘记 cancel，测试进程也能正常结束。
      if (typeof timer.unref === 'function') timer.unref();
    });

    // 允许调用方在竞速结束后立即清理定时器
    promise.cancel = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };

    return promise;
  }

  /**
   * 获取执行状态
   */
  getExecution(executionId) {
    return this.executions.get(executionId);
  }

  /**
   * 获取所有执行
   */
  getAllExecutions() {
    return Array.from(this.executions.values());
  }
}

module.exports = WorkflowEngine;