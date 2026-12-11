module.exports = {
  testEnvironment: 'node',
  // Local suite for this directory only. It loads server.js (which is
  // lazy: require() does not listen), so the port-parsing tests need no
  // server/timer teardown. The engine suites under
  // ../workflow-engine/backend/test are run by the root package.json
  // "workflow-engine" project, not from here.
  roots: [
    '<rootDir>/__tests__'
  ],
  testMatch: [
    '**/__tests__/**/*.test.js'
  ],
  collectCoverageFrom: [
    'server.js'
  ],
  coverageDirectory: 'coverage',
  testTimeout: 20000
};
