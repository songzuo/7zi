### api-performance.test.ts :: withApiPerformanceTracking error tracking should record error messages
AssertionError: expected undefined to be 'Database connection failed' // Object.is equality

### api-performance.test.ts :: withApiPerformanceTracking error tracking should handle non-Error exceptions
AssertionError: expected undefined to be 'Unknown error' // Object.is equality

### api-performance.test.ts :: withApiPerformanceTracking slow request detection should detect slow requests (> 1s)
AssertionError: expected undefined to be 1 // Object.is equality

### api-performance.test.ts :: withApiPerformanceTracking slow request detection should not flag fast requests as slow
AssertionError: expected undefined to be +0 // Object.is equality

### api-performance.test.ts :: withApiPerformanceTracking slow request detection should sort slow requests by duration
TypeError: actual value must be number or bigint, received "undefined"

### api-performance.test.ts :: withApiPerformanceTracking slow request detection should limit slow requests to top 20
AssertionError: expected undefined to be 5 // Object.is equality

### api-performance.test.ts :: withApiPerformanceTracking metrics storage limits should limit total metrics to 1000
AssertionError: expected 100 to be 1000 // Object.is equality

### api-performance.test.ts :: withApiPerformanceTracking metrics storage limits should remove oldest metrics when limit reached
AssertionError: expected 1001 to be 1000 // Object.is equality

### api-performance.test.ts :: withApiPerformanceTracking summary calculations should calculate average duration correctly
TypeError: actual value must be number or bigint, received "undefined"

### performance.test.ts :: API Performance Tracking should track API metrics
AssertionError: expected { total: +0, successRate: +0, …(7) } to have property "avgDuration"

### performance.test.ts :: API Performance Tracking should provide metrics summary
AssertionError: expected undefined to be +0 // Object.is equality

### performance.test.ts :: API Performance Tracking should track slow requests
AssertionError: expected false to be true // Object.is equality

### performance.test.ts :: Performance Decorators should track API calls with decorator
TypeError: (0 , __vite_ssr_import_1__.trackApiCall) is not a function

### rate-limit.test.ts :: Rate Limiting Middleware withRateLimit should set Retry-After header when rate limited
AssertionError: expected NaN to be greater than 0

### rate-limit.test.ts :: Rate Limiting Middleware withSmartRateLimit should skip counting successful requests when configured
AssertionError: expected 429 to be 200 // Object.is equality

### rate-limit.test.ts :: Rate Limiting Middleware withSmartRateLimit should skip counting failed requests when configured
AssertionError: expected 429 to be 500 // Object.is equality

### security.test.ts :: Input Sanitization Security Detection Functions should perform comprehensive security check
AssertionError: expected true to be false // Object.is equality

### security.test.ts :: Input Sanitization sanitizeRequestBody should validate and sanitize request body
AssertionError: expected '25' to be 25 // Object.is equality

### security.test.ts :: Input Sanitization sanitizeRequestBody should return errors for invalid body
AssertionError: expected undefined to be defined

### security.test.ts :: Input Sanitization sanitizeQueryParams should validate and sanitize query parameters
AssertionError: expected '1' to be 1 // Object.is equality

### security.test.ts :: Rate Limiting should enforce rate limits
TypeError: Cannot read properties of undefined (reading 'set')

### security.test.ts :: CORS Configuration should check if origin is allowed
TypeError: (0 , __vite_ssr_import_4__.isOriginAllowed) is not a function

### security.test.ts :: Security Headers should set security headers on response
TypeError: result.headers.has is not a function

### security.test.ts :: Brute Force Protection should clear attempts on success
AssertionError: expected 5 to be 2 // Object.is equality

### security.test.ts :: Brute Force Protection should provide status information
AssertionError: expected 6 to be 1 // Object.is equality

### security.test.ts :: Combined Security Middleware should apply all security measures
AssertionError: expected 500 to be 200 // Object.is equality

### security.test.ts :: Combined Security Middleware should handle input validation errors
AssertionError: expected 429 to be 400 // Object.is equality

### security.test.ts :: End-to-End Security Tests should protect against XSS in request body
AssertionError: expected 500 to be 200 // Object.is equality

### security.test.ts :: End-to-End Security Tests should protect against SQL injection in query params
AssertionError: expected 500 to be 400 // Object.is equality

### security.test.ts :: End-to-End Security Tests should enforce rate limits on protected endpoints
AssertionError: expected 500 to be 200 // Object.is equality

### user-rate-limit.test.ts :: User-Based Rate Limiting getUserIdFromToken should extract userId from valid JWT token with userId
AssertionError: expected null to deeply equal { userId: 'user123', role: 'admin' }

### user-rate-limit.test.ts :: User-Based Rate Limiting getUserIdFromToken should extract userId from sub claim
AssertionError: expected null to deeply equal { userId: 'user456', role: undefined }

### user-rate-limit.test.ts :: User-Based Rate Limiting getUserIdFromApiKey should extract from X-API-Key header
AssertionError: expected null to be 'xyz789' // Object.is equality

### user-rate-limit.test.ts :: User-Based Rate Limiting getUserIdentifier should extract from JWT token
AssertionError: expected { userId: null, source: 'none' } to deeply equal { userId: 'user123', …(2) }

### user-rate-limit.test.ts :: User-Based Rate Limiting getUserRateLimitConfig should return admin config for admin role
AssertionError: expected { windowMs: 60000, maxRequests: 1000 } to deeply equal { windowMs: 60000, …(2) }

### user-rate-limit.test.ts :: User-Based Rate Limiting getUserRateLimitConfig should return user config for user role
AssertionError: expected { windowMs: 60000, maxRequests: 60 } to deeply equal { windowMs: 60000, …(2) }

### user-rate-limit.test.ts :: User-Based Rate Limiting getUserRateLimitStatus should return null after window expires
AssertionError: expected { count: 1, remaining: 59, …(2) } to be null

### user-rate-limit.test.ts :: User-Based Rate Limiting cleanupUserRateLimits should clean up expired entries
AssertionError: expected { count: 1, remaining: 59, …(2) } to be null