import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';

// helpers.ts maps the historical /api/agents test path to the current
// App Router implementation at /api/a2a/registry. Mock only the JWT boundary;
// registry GET/POST, validation, registration, and response shaping remain real.
vi.mock('@/lib/auth/api-auth', () => ({
  authenticateJWT: vi.fn(async () => ({
    authenticated: true,
    userId: 'user-1',
    username: 'testuser',
    role: 'user',
    authMethod: 'jwt',
  })),
}));

import { createTestApp } from './helpers';

describe('API: /api/agents', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return 200 for GET request', async () => {
    const app = createTestApp();
    const response = await request(app)
      .get('/api/agents')
      .expect(200);
    expect(response.body).toBeDefined();
    expect(response.body.success).toBe(true);
    expect(Array.isArray(response.body.data.agents)).toBe(true);
    expect(response.body.data.count).toBe(response.body.data.agents.length);
  });

  it('should accept POST request for agent creation', async () => {
    const app = createTestApp();
    const response = await request(app)
      .post('/api/agents')
      .send({
        name: 'test-agent',
        type: 'test',
        capabilities: ['test-task'],
      })
      .expect(201);
    expect(response.body).toMatchObject({ success: true });
    expect(response.body.data.agent.name).toBe('test-agent');
    expect(response.body.data.agent.type).toBe('test');
    expect(response.body.data.agent.id).toBeDefined();
  });

  it('should return proper error for invalid request', async () => {
    const app = createTestApp();
    const response = await request(app)
      .post('/api/agents')
      .send({})
      .expect(400);
    expect(response.body).toHaveProperty('error');
    expect(response.body.error).toMatchObject({
      type: 'VALIDATION',
      message: 'Name and type are required',
    });
  });
});
