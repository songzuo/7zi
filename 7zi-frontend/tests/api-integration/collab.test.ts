import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createTestApp } from './helpers';

// helpers.ts maps the historical /api/collab test path to the current
// App Router implementation at /api/rooms (collaboration rooms). The room
// handler derives a development user when identity headers are absent and
// write requests pass through the real withCSRF middleware via helper stubs.
describe('API: /api/collab', () => {
  it('should return 200 for GET request', async () => {
    const app = createTestApp();
    const response = await request(app)
      .get('/api/collab')
      .expect(200);
    expect(response.body).toBeDefined();
    expect(response.body.success).toBe(true);
    expect(Array.isArray(response.body.data.rooms)).toBe(true);
  });

  it('should handle POST for collaboration session', async () => {
    const app = createTestApp();
    const response = await request(app)
      .post('/api/collab')
      .send({ name: 'test-room' })
      .expect(201);
    expect(response.body).toMatchObject({ success: true });
    expect(response.body.data.name).toBe('test-room');
    expect(response.body.data.id).toBeDefined();
    expect(response.body.data.inviteCode).toHaveLength(8);
  });

  it('should return error for missing required fields', async () => {
    const app = createTestApp();
    const response = await request(app)
      .post('/api/collab')
      .send({})
      .expect(400);
    expect(response.body).toHaveProperty('error');
    expect(response.body.error).toMatchObject({
      type: 'BAD_REQUEST',
      message: 'Room name is required',
    });
  });
});
