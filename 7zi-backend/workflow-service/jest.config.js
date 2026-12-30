/**
 * Jest configuration for workflow-service tests
 * Run with: npx jest workflow-service/ (from 7zi-backend root)
 */
const path = require('path')

module.exports = {
  testEnvironment: 'node',
  rootDir: path.resolve(__dirname),
  testMatch: [
    '<rootDir>/test/**/*.test.js',
    '<rootDir>/test/**/*.spec.js',
  ],
  collectCoverageFrom: [
    'src/engine/**/*.js',
    '!src/engine/**/*.bak',
  ],
  coverageDirectory: path.resolve(__dirname, '../coverage'),
  testTimeout: 20000,
}
