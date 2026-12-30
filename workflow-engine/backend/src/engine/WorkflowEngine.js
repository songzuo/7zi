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

    // 启动检查点定时器（存回 execution，供 pauseExecution 提前清理）
    execution.checkpointTimer = this.startCheckpointTimer(execution);

    try {
      await this.executeNode(execution, startNode.id);
    } finally {
      clearInterval(execution.checkpointTimer);
      execution.checkpointTimer = null;
    }
  }

  /**
   * 执行单个节点
   */
  async executeNode(execution, nodeId, input = {}) {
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
      retryCount: 0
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
      if (node.retry && nodeExecution.retryCount < node.retry.maxAttempts) {
        nodeExecution.retryCount++;
        this.emit('node:retry', { execution, node, attempt: nodeExecution.retryCount });
        
        await this.delay(this.calculateBackoff(node.retry, nodeExecution.retryCount));
        return this.executeNode(execution, nodeId, input);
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

    // Clear the timeout timer once execution wins the race; otherwise every
    // node leaves a live timer behind (keeps Jest/Node processes alive).
    let timer;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Execution timeout')), timeout * 1000);
    });
    try {
      return await Promise.race([
        executor.execute(node, execution, input),
        timeoutPromise
      ]);
    } finally {
      if (timer) clearTimeout(timer);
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
   *
   * 支持的写法：
   *   ${variables.name}    -> 显式访问执行变量
   *   ${name}             -> 直接访问执行变量（自动回退到 execution.variables）
   *   ${output.field}     -> 访问上游节点输出
   *   ${$.field}          -> output 的简写
   *   纯 JS 表达式          -> 如 branch === 'valid'
   *
   * 求值时变量值会被替换成 JS 字面量（字符串加引号），
   * 因此变量内容不会被当作代码执行。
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

      const value = this.resolveConditionValue(path, context);
      return this.toLiteral(value);
    });

    try {
      const scope = this.buildEvalScope(context);
      // eslint-disable-next-line no-new-func
      const fn = new Function('scope', `with (scope) { return (${substituted}); }`);
      return Boolean(fn(scope));
    } catch (error) {
      return false;
    }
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
        } catch (error) {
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
    const checkpoint = {
      id: uuidv4(),
      timestamp: new Date().toISOString(),
      // executionId 必须写入：resumeFromCheckpoint() 用它从 this.executions
      // 取回执行上下文。this.executions 的 key 就是 execution.id（execute() 里
      // 两者同源），因此这里取 execution.id 保持语义一致。
      executionId: execution.id,
      nodeId: execution.nodeExecutions[execution.nodeExecutions.length - 1]?.nodeId,
      state: {
        variables: { ...execution.variables },
        nodeExecutions: [...execution.nodeExecutions]
      }
    };

    execution.checkpoints.push(checkpoint);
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
    // Stop the checkpoint timer now: the execution promise stays pending
    // until resume, but the interval must not leak for the whole pause.
    // resumeFromCheckpoint() re-enters runExecution(), which starts a fresh
    // timer and clears it in its finally block.
    if (execution.checkpointTimer) {
      clearInterval(execution.checkpointTimer);
      execution.checkpointTimer = null;
    }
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
    const timer = setInterval(() => {
      if (execution.status === 'running') {
        this.createCheckpoint(execution);
      } else if (execution.status === 'paused') {
        // Paused executions keep their promise pending (resume path), but the
        // checkpoint timer must not leak: stop it here; resumeExecution
        // semantics are unaffected because runExecution's finally also
        // clears the timer when the execution eventually finishes.
        clearInterval(timer);
      }
    }, this.config.checkpointInterval);
    return timer;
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
    return new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Execution timeout')), seconds * 1000);
    });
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