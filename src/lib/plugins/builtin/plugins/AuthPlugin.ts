/**
 * Auth Plugin
 * Authentication and authorization with multiple providers
 */

import {
  Plugin,
  PluginMetadata,
  PluginConfig,
  PluginContext,
  PluginHealthStatus,
  PluginMetrics,
  HookRegistry,
  HookContext,
  AuthHookInput,
} from '../../types';
import * as cryptoModule from 'crypto';

// `AuthPluginConfig` is a type alias (not an `interface`) so it receives an
// implicit index signature and stays assignable to `Record<string, unknown>`.
// Same rationale as `LoggingPluginConfig` introduced in T924.
export type AuthPluginConfig = {
  providers: AuthProvider[];
  sessionTimeout: number;
  maxAttempts: number;
  lockoutDuration: number;
  passwordPolicy: PasswordPolicy;
};

export interface AuthProvider {
  type: 'local' | 'oauth' | 'jwt' | 'ldap' | 'saml';
  enabled: boolean;
  config?: Record<string, unknown>;
}

export interface PasswordPolicy {
  minLength: number;
  requireUppercase: boolean;
  requireLowercase: boolean;
  requireNumbers: boolean;
  requireSpecialChars: boolean;
  maxAge: number;
}

export interface User {
  id: string;
  username: string;
  email: string;
  roles: string[];
  permissions: string[];
  createdAt: Date;
  lastLogin?: Date;
}

export interface Session {
  id: string;
  userId: string;
  token: string;
  createdAt: Date;
  expiresAt: Date;
  metadata?: Record<string, unknown>;
}

// Input types for auth operations
export interface RegisterInput {
  username: string;
  email: string;
  password: string;
  roles?: string[];
}

export interface LoginInput {
  username?: string;
  email?: string;
  password: string;
}

/**
 * Credentials the internal login implementation actually consumes.
 *
 * `LoginInput` is the public, permissive action payload (username/email both
 * optional), but the implementation looks users up **by username only**.
 * Modelling the consumed shape separately keeps the public input type
 * backward compatible while making the call sites type-safe.
 */
export interface LoginCredentials {
  username: string;
  password: string;
}

export interface LogoutInput {
  token: string;
}

export interface VerifyInput {
  token: string;
}

export interface RefreshInput {
  refreshToken: string;
}

/**
 * Token payload the internal refresh implementation actually consumes.
 *
 * NOTE (behaviour quirk, not changed here): the public `RefreshInput` type
 * declares `refreshToken`, but the implementation has always read
 * `data.token` at runtime (the existing tests call `execute('refresh', { token })`).
 * This alias documents the consumed shape; the runtime lookup is untouched.
 */
export interface RefreshTokenInput {
  token: string;
}

export interface GetUserInput {
  userId?: string;
  token?: string;
}

export interface UpdateUserInput {
  userId: string;
  username?: string;
  email?: string;
  password?: string;
  roles?: string[];
  permissions?: string[];
}

export interface DeleteUserInput {
  userId: string;
}

export interface ChangePasswordInput {
  userId: string;
  oldPassword: string;
  newPassword: string;
}

export interface CheckPermissionInput {
  userId: string;
  permission: string;
}

export interface CheckRoleInput {
  userId: string;
  role: string;
}

// Type alias (not `interface`) so it receives an implicit index signature and
// can be used directly as `PluginMetrics['custom']` (`Record<string, number | string>`).
export type AuthPluginMetrics = {
  logins: number;
  logouts: number;
  failedAttempts: number;
  sessionsCreated: number;
  sessionsExpired: number;
};

export class AuthPlugin implements Plugin<AuthPluginConfig> {
  metadata: PluginMetadata = {
    id: '@openclaw/plugin-auth',
    name: 'Auth Plugin',
    version: '1.0.0',
    description: 'Authentication and authorization with multiple providers',
    category: 'authentication',
    tags: ['auth', 'security', 'oauth', 'jwt'],
    author: {
      name: 'OpenClaw Team',
      email: 'team@openclaw.com',
    },
    license: 'MIT',
  };

  config: PluginConfig<AuthPluginConfig> = {
    id: this.metadata.id,
    enabled: true,
    priority: 95,
    config: {
      providers: [
        { type: 'local', enabled: true },
        { type: 'jwt', enabled: true },
      ],
      sessionTimeout: 3600,
      maxAttempts: 5,
      lockoutDuration: 900,
      passwordPolicy: {
        minLength: 8,
        requireUppercase: true,
        requireLowercase: true,
        requireNumbers: true,
        requireSpecialChars: false,
        maxAge: 90,
      },
    },
  };

  private context?: PluginContext;
  private users: Map<string, User> = new Map();
  private sessions: Map<string, Session> = new Map();
  private attempts: Map<string, number> = new Map();
  private lockouts: Map<string, Date> = new Map();
  private metrics: AuthPluginMetrics = {
    logins: 0,
    logouts: 0,
    failedAttempts: 0,
    sessionsCreated: 0,
    sessionsExpired: 0,
  };

  /**
   * Lazily-resolved plugin config.
   *
   * `PluginConfig.config` is optional in the shared type, so narrow it once
   * here instead of repeating `this.config.config as AuthPluginConfig` at
   * every call site. When config is absent, defaults are installed back
   * onto `this.config.config` (same values the class field literal uses), so
   * runtime behaviour is unchanged.
   */
  private get pluginConfig(): AuthPluginConfig {
    if (!this.config.config) {
      this.config.config = {
        providers: [
          { type: 'local', enabled: true },
          { type: 'jwt', enabled: true },
        ],
        sessionTimeout: 3600,
        maxAttempts: 5,
        lockoutDuration: 900,
        passwordPolicy: {
          minLength: 8,
          requireUppercase: true,
          requireLowercase: true,
          requireNumbers: true,
          requireSpecialChars: false,
          maxAge: 90,
        },
      };
    }
    return this.config.config;
  }

  /**
   * Initialize plugin
   */
  async init(context: PluginContext): Promise<void> {
    this.context = context;
    context.logger.info('Auth plugin initialized');

    // Start cleanup timer
    setInterval(() => this.cleanupSessions(), 60000); // Every minute
  }

  /**
   * Start plugin
   */
  async start(): Promise<void> {
    this.context?.logger.info('Auth plugin started');
  }

  /**
   * Stop plugin
   */
  async stop(): Promise<void> {
    this.sessions.clear();
    this.context?.logger.info('Auth plugin stopped');
  }

  /**
   * Destroy plugin
   */
  async destroy(): Promise<void> {
    this.users.clear();
    this.sessions.clear();
    this.attempts.clear();
    this.lockouts.clear();
    this.context?.logger.info('Auth plugin destroyed');
  }

  /**
   * Register hooks
   */
  registerHooks(registry: HookRegistry): void {
    registry.register<AuthHookInput, void>('onAuthAttempt', this.handleAuthAttempt.bind(this));
    registry.register<AuthHookInput, void>('onAuthSuccess', this.handleAuthSuccess.bind(this));
    registry.register<AuthHookInput, void>('onAuthFailure', this.handleAuthFailure.bind(this));
  }

  /**
   * Execute plugin action
   */
  async execute<TInput = unknown, TOutput = unknown>(
    action: string,
    input?: TInput
  ): Promise<TOutput> {
    switch (action) {
      case 'register':
        return (await this.register(input as RegisterInput)) as TOutput;

      case 'login':
        return (await this.login(input as LoginCredentials)) as TOutput;

      case 'logout':
        return (await this.logout(input as LogoutInput)) as TOutput;

      case 'verify':
        return (await this.verify(input as VerifyInput)) as TOutput;

      case 'refresh':
        return (await this.refresh(input as RefreshTokenInput)) as TOutput;

      case 'getUser':
        return (await this.getUser(input as GetUserInput)) as TOutput;

      case 'updateUser':
        return (await this.updateUser(input as UpdateUserInput)) as TOutput;

      case 'deleteUser':
        return (await this.deleteUser(input as DeleteUserInput)) as TOutput;

      case 'changePassword':
        return (await this.changePassword(input as ChangePasswordInput)) as TOutput;

      case 'checkPermission':
        return (await this.checkPermission(input as CheckPermissionInput)) as TOutput;

      case 'checkRole':
        return (await this.checkRole(input as CheckRoleInput)) as TOutput;

      case 'stats':
        return (await this.stats()) as TOutput;

      default:
        throw new Error(`Unknown action: ${action}`);
    }
  }

  /**
   * Register a new user
   */
  private async register(data: {
    username: string;
    email: string;
    password: string;
    roles?: string[];
  }): Promise<{ success: boolean; userId?: string; error?: string }> {
    // Check if user exists
    const existingUser = Array.from(this.users.values()).find(
      (u) => u.username === data.username || u.email === data.email
    );

    if (existingUser) {
      return { success: false, error: 'User already exists' };
    }

    // Validate password
    const passwordError = this.validatePassword(data.password);
    if (passwordError) {
      return { success: false, error: passwordError };
    }

    // Create user
    const user: User = {
      id: this.generateId(),
      username: data.username,
      email: data.email,
      roles: data.roles || ['user'],
      permissions: [],
      createdAt: new Date(),
    };

    this.users.set(user.id, user);

    // Store password hash (in production, use bcrypt)
    const passwordHash = this.hashPassword(data.password);
    await this.context?.storage.set(`password:${user.id}`, passwordHash);

    return { success: true, userId: user.id };
  }

  /**
   * Login user
   */
  private async login(credentials: LoginCredentials): Promise<{ success: boolean; token?: string; error?: string }> {
    // Check lockout
    const lockout = this.lockouts.get(credentials.username);
    if (lockout && lockout > new Date()) {
      return { success: false, error: 'Account locked' };
    }

    // Find user
    const user = Array.from(this.users.values()).find(
      (u) => u.username === credentials.username
    );

    if (!user) {
      return { success: false, error: 'Invalid credentials' };
    }

    // Verify password
    const passwordHash = await this.context?.storage.get<string>(`password:${user.id}`);
    if (!passwordHash || !this.verifyPassword(credentials.password, passwordHash)) {
      this.recordFailedAttempt(credentials.username);
      return { success: false, error: 'Invalid credentials' };
    }

    // Clear failed attempts
    this.attempts.delete(credentials.username);
    this.lockouts.delete(credentials.username);

    // Create session
    const session = await this.createSession(user.id);
    user.lastLogin = new Date();

    this.metrics.logins++;
    this.metrics.sessionsCreated++;

    return { success: true, token: session.token };
  }

  /**
   * Logout user
   */
  private async logout(data: { token: string }): Promise<{ success: boolean }> {
    const session = Array.from(this.sessions.values()).find(
      (s) => s.token === data.token
    );

    if (session) {
      this.sessions.delete(session.id);
      this.metrics.logouts++;
    }

    return { success: true };
  }

  /**
   * Verify token
   */
  private async verify(data: { token: string }): Promise<{ success: boolean; userId?: string }> {
    const session = Array.from(this.sessions.values()).find(
      (s) => s.token === data.token
    );

    if (!session) {
      return { success: false };
    }

    // Check if expired
    if (session.expiresAt < new Date()) {
      this.sessions.delete(session.id);
      this.metrics.sessionsExpired++;
      return { success: false };
    }

    return { success: true, userId: session.userId };
  }

  /**
   * Refresh token
   */
  private async refresh(data: { token: string }): Promise<{ success: boolean; token?: string }> {
    const session = Array.from(this.sessions.values()).find(
      (s) => s.token === data.token
    );

    if (!session) {
      return { success: false };
    }

    // Create new session
    const newSession = await this.createSession(session.userId);
    this.sessions.delete(session.id);

    return { success: true, token: newSession.token };
  }

  /**
   * Get user
   */
  private async getUser(data: { userId?: string; token?: string }): Promise<User | undefined> {
    if (data.userId) {
      return this.users.get(data.userId);
    }

    // 支持按 token 解析用户（GetUserInput 同时允许 userId 与 token）
    if (data.token) {
      const session = Array.from(this.sessions.values()).find((s) => s.token === data.token);
      if (!session) {
        return undefined;
      }
      if (session.expiresAt < new Date()) {
        this.sessions.delete(session.id);
        this.metrics.sessionsExpired++;
        return undefined;
      }
      return this.users.get(session.userId);
    }

    return undefined;
  }

  /**
   * Update user
   *
   * UpdateUserInput 为平铺结构（{ userId, username?, email?, password?, roles? }），
   * execute() 直接把平铺入参传进来；早期实现只读 data.updates，导致平铺字段被
   * 静默丢弃（调用方拿到 success:true 却什么都没改）。这里同时兼容平铺与
   * { updates: {...} } 两种形态。
   */
  private async updateUser(data: {
    userId: string;
    updates?: Partial<User>;
    username?: string;
    email?: string;
    password?: string;
    roles?: string[];
    permissions?: string[];
  }): Promise<{ success: boolean; error?: string }> {
    const user = this.users.get(data.userId);
    if (!user) {
      return { success: false };
    }

    const updates: Partial<User> & { password?: string } = {
      ...(data.updates || {}),
    };

    if (data.username !== undefined) updates.username = data.username;
    if (data.email !== undefined) updates.email = data.email;
    if (data.roles !== undefined) updates.roles = data.roles;
    if (data.permissions !== undefined) updates.permissions = data.permissions;
    if (data.password !== undefined) updates.password = data.password;

    const newPassword = updates.password;
    delete updates.password;

    // 密码策略先校验，失败则不落任何字段（避免半更新）
    if (newPassword !== undefined) {
      const passwordError = this.validatePassword(newPassword);
      if (passwordError) {
        return { success: false, error: passwordError };
      }
    }

    Object.assign(user, updates);

    if (newPassword !== undefined) {
      await this.context?.storage.set(
        `password:${user.id}`,
        this.hashPassword(newPassword),
      );
    }

    return { success: true };
  }

  /**
   * Delete user
   */
  private async deleteUser(data: { userId: string }): Promise<{ success: boolean }> {
    const result = this.users.delete(data.userId);
    if (result) {
      await this.context?.storage.delete(`password:${data.userId}`);
    }
    return { success: result };
  }

  /**
   * Change password
   */
  private async changePassword(data: {
    userId: string;
    oldPassword: string;
    newPassword: string;
  }): Promise<{ success: boolean; error?: string }> {
    // Validate new password
    const passwordError = this.validatePassword(data.newPassword);
    if (passwordError) {
      return { success: false, error: passwordError };
    }

    // Verify old password
    const passwordHash = await this.context?.storage.get<string>(`password:${data.userId}`);
    if (!passwordHash || !this.verifyPassword(data.oldPassword, passwordHash)) {
      return { success: false, error: 'Invalid old password' };
    }

    // Update password
    const newPasswordHash = this.hashPassword(data.newPassword);
    await this.context?.storage.set(`password:${data.userId}`, newPasswordHash);

    return { success: true };
  }

  /**
   * Check permission
   */
  private async checkPermission(data: {
    userId: string;
    permission: string;
  }): Promise<boolean> {
    const user = this.users.get(data.userId);
    if (!user) {
      return false;
    }

    return user.permissions.includes(data.permission);
  }

  /**
   * Check role
   */
  private async checkRole(data: { userId: string; role: string }): Promise<boolean> {
    const user = this.users.get(data.userId);
    if (!user) {
      return false;
    }

    return user.roles.includes(data.role);
  }

  /**
   * Get statistics
   */
  private async stats(): Promise<typeof this.metrics> {
    return { ...this.metrics };
  }

  /**
   * Create session
   */
  private async createSession(userId: string): Promise<Session> {
    const config = this.pluginConfig;
    const session: Session = {
      id: this.generateId(),
      userId,
      token: this.generateToken(),
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + config.sessionTimeout * 1000),
    };

    this.sessions.set(session.id, session);
    return session;
  }

  /**
   * Record failed attempt
   */
  private recordFailedAttempt(username: string): void {
    const config = this.pluginConfig;
    const attempts = (this.attempts.get(username) || 0) + 1;
    this.attempts.set(username, attempts);

    this.metrics.failedAttempts++;

    if (attempts >= config.maxAttempts) {
      this.lockouts.set(username, new Date(Date.now() + config.lockoutDuration * 1000));
    }
  }

  /**
   * Cleanup expired sessions
   */
  private cleanupSessions(): void {
    const now = new Date();
    let expired = 0;

    for (const [id, session] of this.sessions.entries()) {
      if (session.expiresAt < now) {
        this.sessions.delete(id);
        expired++;
      }
    }

    if (expired > 0) {
      this.metrics.sessionsExpired += expired;
      this.context?.logger.debug(`Cleaned up ${expired} expired sessions`);
    }
  }

  /**
   * Validate password
   */
  private validatePassword(password: string): string | null {
    const policy = this.pluginConfig.passwordPolicy;

    if (password.length < policy.minLength) {
      return `Password must be at least ${policy.minLength} characters`;
    }

    if (policy.requireUppercase && !/[A-Z]/.test(password)) {
      return 'Password must contain uppercase letters';
    }

    if (policy.requireLowercase && !/[a-z]/.test(password)) {
      return 'Password must contain lowercase letters';
    }

    if (policy.requireNumbers && !/[0-9]/.test(password)) {
      return 'Password must contain numbers';
    }

    if (policy.requireSpecialChars && !/[^a-zA-Z0-9]/.test(password)) {
      return 'Password must contain special characters';
    }

    return null;
  }

  /**
   * Hash password
   */
  private hashPassword(password: string): string {
    // In production, use bcrypt
    
    return cryptoModule.createHash('sha256').update(password).digest('hex');
  }

  /**
   * Verify password
   */
  private verifyPassword(password: string, hash: string): boolean {
    
    const passwordHash = cryptoModule.createHash('sha256').update(password).digest('hex');
    return passwordHash === hash;
  }

  /**
   * Generate token
   */
  private generateToken(): string {
    
    return cryptoModule.randomBytes(32).toString('hex');
  }

  /**
   * Generate ID
   */
  private generateId(): string {
    
    return cryptoModule.randomBytes(16).toString('hex');
  }

  /**
   * Handle auth attempt hook
   */
  private handleAuthAttempt(_context: HookContext, _input: AuthHookInput): void {
    // Log auth attempt
  }

  /**
   * Handle auth success hook
   */
  private handleAuthSuccess(_context: HookContext, _input: AuthHookInput): void {
    this.metrics.logins++;
  }

  /**
   * Handle auth failure hook
   */
  private handleAuthFailure(_context: HookContext, _input: AuthHookInput): void {
    this.metrics.failedAttempts++;
  }

  /**
   * Health check
   */
  async healthCheck(): Promise<PluginHealthStatus> {
    return {
      status: 'healthy',
      message: 'Auth plugin is running',
      timestamp: new Date(),
      checks: {
        sessions: {
          status: 'healthy',
          message: `Active sessions: ${this.sessions.size}`,
        },
        users: {
          status: 'healthy',
          message: `Registered users: ${this.users.size}`,
        },
      },
    };
  }

  /**
   * Get metrics
   */
  async getMetrics(): Promise<PluginMetrics> {
    return {
      executionCount: this.metrics.logins + this.metrics.logouts,
      successCount: this.metrics.logins,
      failureCount: this.metrics.failedAttempts,
      memoryUsage: process.memoryUsage().heapUsed,
      custom: this.metrics,
      timestamp: new Date(),
    };
  }
}