import { describe, it, expect, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import {
  ApiError as ApiErrorA, ValidationError as ValA, ApiErrorCode,
  STATUS_CODE_TO_ERROR, ERROR_CODE_TO_STATUS, ERROR_MESSAGES,
} from '../api-error'
import { success, error as errResp, conflict, tooManyRequests, internalError, serviceUnavailable, withApiHandler as wh1, parseResponse, isSuccessResponse, isErrorResponse } from '../api-response-wrapper'
import { getUserFriendlyError, getUserFriendlyErrorSync, getLocaleFromRequest, getCustomErrorMessage, createUserErrorExtension } from '../user-messages'
import { ErrorType } from '../error-types'
import {
  ApiError as ApiErrorB, ValidationError as ValB, NotFoundError, UnauthorizedError,
  ForbiddenError, RateLimitError, ConflictError, ERROR_STATUS_MAP, DEFAULT_MESSAGES,
} from '../errors/index'
import { withApiError, withApiAuth, handleAsync, apiSuccessResponse, apiErrorResponse } from '../errors/middleware'
import { EnhancedApiError, ApiErrorType, createEnhancedErrorResponse, createRateLimitErrorResponse, createTimeoutErrorResponse, createValidationErrorResponse, withEnhancedErrorHandling } from '../enhanced-error-handler'
import { getClientIp, getUserAgent, extractPath, sanitizeUrlForLogging, createRequestMetadata, generateRequestId } from '../api-logger'
import { getPerformanceSummary, PERFORMANCE_THRESHOLDS, checkSlowQuery } from '../api-performance-logger'
import { ErrorStatistics, createApiContext, extractUserId, calculateDuration, createPerformanceLogger } from '../error-logger'
import { validateRequestHeaders, createApiErrorHandler } from '../error-middleware'
import { validateEmail, validatePasswordStrength, parsePaginationParams, createPaginatedSuccessResponse, createSimpleSuccessResponse, setAuthCookies, clearAuthCookies } from '../utils'

const req = (headers: Record<string,string>={}, url='https://x.test/api/p?q=1') => new NextRequest(url,{headers})

describe('T659 api-error (api-error.ts)',()=>{
  it('fromStatusCode 映射 404/429/未知',()=>{
    expect(ApiErrorA.fromStatusCode(404)).toMatchObject({code:ApiErrorCode.NOT_FOUND,statusCode:404})
    expect(ApiErrorA.fromStatusCode(418)).toMatchObject({code:ApiErrorCode.UNKNOWN_ERROR,statusCode:418})
    expect(STATUS_CODE_TO_ERROR[429]).toBe(ApiErrorCode.TOO_MANY_REQUESTS)
    expect(ERROR_CODE_TO_STATUS[ApiErrorCode.TIMEOUT]).toBe(504)
    expect(ERROR_MESSAGES[ApiErrorCode.UNAUTHORIZED]).toContain('未授权')
  })
  it('fromError: ApiError原样/Error包装/非Error字符串化 + toResponse',()=>{
    const a=new ApiErrorA({code:ApiErrorCode.FORBIDDEN,message:'no'})
    expect(ApiErrorA.fromError(a)).toBe(a)
    const b=ApiErrorA.fromError(new Error('boom')); expect(b.message).toBe('boom'); expect(b.detail).toContain('boom')
    expect(ApiErrorA.fromError(42).message).toBe('42')
    const r=a.toResponse(); expect(r.code).toBe(ApiErrorCode.FORBIDDEN); expect(r.timestamp).toBeTruthy()
  })
  it('默认消息/状态由code推导; ValidationError',()=>{
    const e=new ApiErrorA({code:ApiErrorCode.NOT_FOUND}); expect(e.message).toBe(ERROR_MESSAGES[ApiErrorCode.NOT_FOUND]); expect(e.statusCode).toBe(404)
    const v=new ValA({email:['bad']}); expect(v).toMatchObject({name:'ValidationError',statusCode:400}); expect(v.toResponse().errors).toEqual({email:['bad']})
  })
})

describe('T659 api-response-wrapper helpers',()=>{
  it('success/bad helpers status+code',async()=>{
    expect(success({x:1},{total:1},{status:201,requestId:'r1'}).status).toBe(201)
    const c=await conflict('dup').json(); expect(c.code).toBe(ApiErrorCode.CONFLICT)
    expect(tooManyRequests().status).toBe(429); expect(internalError().status).toBe(500); expect(serviceUnavailable().status).toBe(503)
    expect((await errResp(new Error('x'),{status:502}).json()).message).toBe('x')
  })
  it('withApiHandler 成功透传+失败转error响应',async()=>{
    const ok=wh1(async()=>success('hi')); const r=await ok(new Request('https://x.test')); expect(r.status).toBe(200); expect(r.headers.get('X-Request-ID')).toBeTruthy()
    const bad=wh1(async()=>{throw new Error('fail')}); const r2=await bad(new Request('https://x.test')); expect(r2.status).toBe(500)
  })
  it('parseResponse 成功返回data 失败抛ApiError; type guards',async()=>{
    await expect(parseResponse(new Response(JSON.stringify({success:true,data:42,timestamp:''})))).resolves.toBe(42)
    await expect(parseResponse(new Response(JSON.stringify({code:'NOT_FOUND',message:'nf',timestamp:''})))).rejects.toMatchObject({code:'NOT_FOUND'})
    expect(isSuccessResponse({success:true,data:1,timestamp:''} as never)).toBe(true)
    expect(isErrorResponse({code:'X',message:'m',timestamp:''} as never)).toBe(true)
  })
})

describe('T659 user-messages',()=>{
  it('async zh/en + sync + 未知fallback',async()=>{
    await expect(getUserFriendlyError(ErrorType.UNAUTHORIZED,'en')).resolves.toMatchObject({message:'Please log in',action:'Log in'})
    await expect(getUserFriendlyError(ErrorType.WEAK_PASSWORD)).resolves.toMatchObject({message:expect.stringContaining('密码')})
    expect(getUserFriendlyErrorSync(ErrorType.NOT_FOUND,'en').message).toContain('not found')
    expect(getUserFriendlyErrorSync('NOPE' as never,'en').message).toContain('unknown')
    await expect(getUserFriendlyError('NOPE' as never,'zh')).resolves.toMatchObject({message:'发生未知错误'})
  })
  it('getLocaleFromRequest / custom / extension',async()=>{
    expect(getLocaleFromRequest(new Request('https://x',{headers:{'accept-language':'en-US'}}))).toBe('en')
    expect(getLocaleFromRequest(new Request('https://x',{headers:{'accept-language':'zh-CN'}}))).toBe('zh')
    expect(getCustomErrorMessage('GITHUB_RATE_LIMIT','en')?.action).toBe('Wait 1 hour')
    expect(getCustomErrorMessage('NOPE')).toBeNull()
    await expect(createUserErrorExtension(ErrorType.RATE_LIMIT,'en')).resolves.toMatchObject({userMessage:expect.stringContaining('Too many')})
  })
})

describe('T659 errors/index factories & subclasses',()=>{
  it('factory status/retryable',()=>{
    expect(ApiErrorB.validation()).toMatchObject({statusCode:400,type:ErrorType.VALIDATION})
    expect(ApiErrorB.notFound('x')).toMatchObject({statusCode:404})
    expect(ApiErrorB.rateLimit('x',30)).toMatchObject({statusCode:429,retryable:true,retryAfter:30})
    expect(ApiErrorB.serviceUnavailable()).toMatchObject({statusCode:503,retryable:true})
    expect(ApiErrorB.conflict()).toMatchObject({statusCode:409})
    expect(ApiErrorB.internal('m',new Error('c')).cause).toBeInstanceOf(Error)
    expect(ERROR_STATUS_MAP[ErrorType.MISSING_TOKEN]).toBe(401); expect(DEFAULT_MESSAGES[ErrorType.CONFLICT]).toBe('Resource conflict')
  })
  it('toJSON/toResponse Retry-After header + fromError',async()=>{
    const e=ApiErrorB.rateLimit('slow',12); const r=e.toResponse(); expect(r.status).toBe(429); expect(r.headers.get('Retry-After')).toBe('12')
    expect(e.toJSON()).toMatchObject({success:false,error:{type:ErrorType.RATE_LIMIT,retryable:true}})
    expect(ApiErrorB.fromError(e)).toBe(e); expect(ApiErrorB.fromError('str').message).toBe('str')
  })
  it('subclasses: Validation/NotFound/Forbidden/RateLimit/Conflict',()=>{
    expect(ValB.field('email','bad').fieldErrors).toEqual({email:['bad']})
    expect(ValB.fields({a:'x',b:['y','z']}).fieldErrors).toEqual({a:['x'],b:['y','z']})
    const nf=new NotFoundError('User','42'); expect(nf.message).toBe('User not found: 42'); expect(nf).toMatchObject({resourceType:'User',resourceId:'42',statusCode:404})
    expect(new NotFoundError().message).toBe(DEFAULT_MESSAGES[ErrorType.NOT_FOUND])
    expect(new UnauthorizedError()).toMatchObject({statusCode:401,name:'UnauthorizedError'})
    expect(new ForbiddenError('no','admin:write').details).toEqual({requiredPermission:'admin:write'})
    expect(new RateLimitError('x',5)).toMatchObject({statusCode:429,retryAfter:5,retryable:true})
    expect(new ConflictError('c',{k:1}).details).toEqual({k:1})
  })
})

describe('T659 errors/middleware',()=>{
  it('withApiError 成功透传 / ApiError转响应含requestId',async()=>{
    const ok=withApiError(async(r:NextRequest)=>NextResponse.json({ok:r.method}))
    expect((await ok(req())).status).toBe(200)
    const bad=withApiError(async(_r:NextRequest):Promise<NextResponse>=>{throw ApiErrorB.notFound('gone')},{route:'/x'})
    const r=await bad(req({'x-request-id':'rid-1'})); expect(r.status).toBe(404); const j=await r.json(); expect(j.requestId).toBe('rid-1'); expect(j.error.message).toBe('gone')
  })
  it('withApiError 普通Error→500, retryable带Retry-After, onError自定义',async()=>{
    const bad=withApiError(async(_r:NextRequest):Promise<NextResponse>=>{throw new Error('boom')}); expect((await bad(req())).status).toBe(500)
    const rl=withApiError(async(_r:NextRequest):Promise<NextResponse>=>{throw ApiErrorB.rateLimit('slow',9)}); const r2=await rl(req()); expect(r2.headers.get('Retry-After')).toBe('9')
    const cust=withApiError(async(_r:NextRequest):Promise<NextResponse>=>{throw new Error('x')},{onError:()=>NextResponse.json({custom:true},{status:599})}); expect((await cust(req())).status).toBe(599)
  })
  it('withApiAuth 无Bearer→401 有→注入userId; handleAsync/apiSuccess',async()=>{
    const h=withApiAuth(async(_r:NextRequest,ctx:{userId:string})=>NextResponse.json({uid:ctx.userId}))
    expect((await h(req())).status).toBe(401)
    const ok=await h(req({authorization:'Bearer tok'})); expect((await ok.json()).uid).toBe('user-from-token')
    const ha=handleAsync(async():Promise<NextResponse>=>{throw ApiErrorB.forbidden('no')}); expect((await ha()).status).toBe(403)
    expect((await apiSuccessResponse({a:1}).json()).data).toEqual({a:1})
    expect(apiErrorResponse(ApiErrorB.internal()).status).toBe(500)
  })
})

describe('T659 enhanced-error-handler',()=>{
  it('EnhancedApiError 自动retryable判定',()=>{
    expect(new EnhancedApiError(ApiErrorType.NETWORK_ERROR,'n',503).retryable).toBe(true)
    expect(new EnhancedApiError(ApiErrorType.VALIDATION,'v',400).retryable).toBe(false)
    expect(new EnhancedApiError(ApiErrorType.BAD_REQUEST,'b',500).retryable).toBe(true) // status 500
  })
  it('createEnhancedErrorResponse 消息分类 + factories',async()=>{
    expect((await createEnhancedErrorResponse(new Error('network fetch failed')).json()).error.type).toBe(ApiErrorType.NETWORK_ERROR)
    expect(createEnhancedErrorResponse(new Error('timeout xyz')).status).toBe(504)
    expect(createEnhancedErrorResponse(new Error('user not found')).status).toBe(404)
    expect(createEnhancedErrorResponse(new Error('unauthorized 401')).status).toBe(401)
    expect(createRateLimitErrorResponse('rl',7).headers.get('Retry-After')).toBe('7')
    expect(createTimeoutErrorResponse().status).toBe(504); expect(createValidationErrorResponse('v').status).toBe(400)
  })
  it('withEnhancedErrorHandling 成功/失败',async()=>{
    const ok=withEnhancedErrorHandling(async()=>NextResponse.json({ok:1})); expect((await ok()).status).toBe(200)
    const bad=withEnhancedErrorHandling(async():Promise<NextResponse>=>{throw new Error('forbidden 403')}); expect((await bad()).status).toBe(403)
  })
})

describe('T659 api-logger utils',()=>{
  it('getClientIp 优先级 xff首个 > real > cf; getUserAgent',()=>{
    expect(getClientIp(req({'x-forwarded-for':'1.2.3.4, 5.6.7.8','x-real-ip':'9.9.9.9'}))).toBe('1.2.3.4')
    expect(getClientIp(req({'x-real-ip':'9.9.9.9','cf-connecting-ip':'8.8.8.8'}))).toBe('9.9.9.9')
    expect(getClientIp(req({'cf-connecting-ip':'8.8.8.8'}))).toBe('8.8.8.8')
    expect(getClientIp(req())).toBeUndefined(); expect(getUserAgent(req({'user-agent':'UA'}))).toBe('UA')
    expect(getClientIp(null as never)).toBeUndefined()
  })
  it('extractPath/sanitize/generateId/metadata',()=>{
    expect(extractPath('https://x.test/a/b?x=1')).toBe('/a/b'); expect(extractPath('not url')).toBe('not url')
    const s=sanitizeUrlForLogging('https://x.test/a?token=secret&ok=1&password=p'); expect(s).toContain('%5BREDACTED%5D'); expect(s).toContain('ok=1'); expect(s).not.toContain('secret')
    expect(generateRequestId()).not.toBe(generateRequestId())
    const m=createRequestMetadata(req()); expect(m).toMatchObject({method:'GET'}); expect(m.requestId).toBeTruthy()
  })
})

describe('T659 performance & error-logger & middleware & utils',()=>{
  it('getPerformanceSummary 分级阈值',()=>{
    expect(getPerformanceSummary(100).level).toBe('fast'); expect(getPerformanceSummary(600).level).toBe('moderate')
    expect(getPerformanceSummary(1500).level).toBe('slow'); expect(getPerformanceSummary(3000).level).toBe('critical')
    expect(PERFORMANCE_THRESHOLDS).toEqual({slow:500,critical:2000,warning:1000})
  })
  it('checkSlowQuery 仅超阈值记录(不抛)',()=>{ expect(()=>checkSlowQuery({requestId:'r',startTime:0,path:'/x',method:'GET',query:{}},'q',600)).not.toThrow(); expect(()=>checkSlowQuery({requestId:'r',startTime:0,path:'/x',method:'GET',query:{}},'q',10)).not.toThrow() })
  it('ErrorStatistics record/getCount/getAll/getHighFrequency/reset',()=>{
    const s=new ErrorStatistics(60000); s.record('NOT_FOUND','/a'); s.record('NOT_FOUND','/a'); s.record('INTERNAL')
    expect(s.getCount('NOT_FOUND','/a')).toBe(2); expect(s.getCount('INTERNAL')).toBe(1); expect(s.getCount('NONE')).toBe(0)
    expect(s.getAll()['NOT_FOUND:/a'].count).toBe(2)
    expect(s.getHighFrequencyErrors(2)).toEqual([expect.objectContaining({key:'NOT_FOUND:/a',count:2})])
    expect(s.getHighFrequencyErrors(99)).toEqual([])
    s.reset(); expect(s.getCount('NOT_FOUND','/a')).toBe(0); expect(s.getAll()).toEqual({})
  })
  it('createApiContext/extractUserId/calculateDuration/perfLogger',()=>{
    const r=req({'x-request-id':'rid','x-user-id':'u1','user-agent':'UA'},'https://x.test/p?q=1')
    const ctx=createApiContext(r); expect(ctx).toMatchObject({requestId:'rid',path:'/p',method:'GET',userAgent:'UA'})
    expect(extractUserId(r)).toBe('u1'); expect(extractUserId(req())).toBeUndefined()
    vi.setSystemTime; const before=Date.now(); expect(calculateDuration(before)).toBeGreaterThanOrEqual(0)
    const pl=createPerformanceLogger(r,before); expect(typeof pl.getDuration).toBe('function'); expect(pl.getDuration()).toBeGreaterThanOrEqual(0); pl.logSuccess(200,123); pl.logError(new Error('e'))
  })
  it('validateRequestHeaders + createApiErrorHandler分类',async()=>{
    expect(validateRequestHeaders(req({'x-a':'1'}),['x-a','x-b'])).toEqual({valid:false,missing:['x-b']})
    expect(validateRequestHeaders(req({'x-a':'1'}),['x-a'])).toEqual({valid:true,missing:[]})
    const h=createApiErrorHandler('routeX'); const r=h(new Error('thing not found'),req()); expect(r.status).toBe(404); expect((await r.json()).error.type).toBeDefined()
    expect(h(new Error('unauthorized'),'x' as never)).toBeDefined()
    expect(createApiErrorHandler('r')(new Error('unauthorized'),req()).status).toBe(401)
    expect(createApiErrorHandler('r')(new Error('forbidden permission'),req()).status).toBe(403)
    expect(createApiErrorHandler('r')(new Error('validation invalid'),req()).status).toBe(400)
    expect(createApiErrorHandler('r')(new Error('other'),req()).status).toBe(500)
  })
  it('utils email/password/pagination',()=>{
    expect(validateEmail('a@b.co')).toBe(true); expect(validateEmail('nope')).toBe(false); expect(validateEmail('a@b')).toBe(false)
    expect(validatePasswordStrength('Abcdef1x')).toEqual({isValid:true,errors:[]})
    expect(validatePasswordStrength('abc').isValid).toBe(false); expect(validatePasswordStrength('abc').errors.length).toBe(3)
    // R293-B：NaN 缺陷已修复，非法值回退默认值；以下合法/边界行为保持不变
    expect(parsePaginationParams(new URL('https://x/?page=2&per_page=999'))).toEqual({page:2,per_page:100})
    expect(parsePaginationParams(new URL('https://x/?page=0&per_page=0'))).toEqual({page:1,per_page:1})
    expect(parsePaginationParams(new URL('https://x/'))).toEqual({page:1,per_page:20})
  })
  it('utils paginated/simple/cookies',async()=>{
    const p=createPaginatedSuccessResponse([1,2],{page:1,per_page:2,total:5}); expect(p.status).toBe(200); expect((await p.json()).data.pagination.total_pages).toBe(3)
    expect(createSimpleSuccessResponse().status).toBe(200)
    const res=NextResponse.json({}); setAuthCookies(res,'tok','ref',true); expect(res.headers.get('set-cookie')).toContain('auth_token')
    clearAuthCookies(res)
  })
})

describe('T659 extra edge cases',()=>{
  it('api-error: ERROR_MESSAGES全覆盖每个code非空',()=>{
    for(const c of Object.values(ApiErrorCode)){ expect(ERROR_CODE_TO_STATUS[c]).toBeGreaterThan(0); expect(ERROR_MESSAGES[c].length).toBeGreaterThan(0) }
  })
  it('errors/index: ERROR_STATUS_MAP与factory一致',()=>{
    expect(ApiErrorB.unauthorized().statusCode).toBe(ERROR_STATUS_MAP[ErrorType.UNAUTHORIZED])
    expect(ApiErrorB.forbidden().statusCode).toBe(403); expect(ApiErrorB.badRequest().statusCode).toBe(400)
  })
  it('user-messages: sync每种ErrorType zh/en非空',()=>{
    for(const t of Object.values(ErrorType)){ expect(getUserFriendlyErrorSync(t,'zh').message).toBeTruthy(); expect(getUserFriendlyErrorSync(t,'en').message).toBeTruthy() }
  })
  it('utils: password各维度错误文案',()=>{
    expect(validatePasswordStrength('abcdefgh').errors.join(' ')).toContain('uppercase')
    expect(validatePasswordStrength('ABCDEFGH').errors.join(' ')).toContain('lowercase')
    expect(validatePasswordStrength('Abcdefgh').errors.join(' ')).toContain('number')
    expect(validatePasswordStrength('Ab1').errors.join(' ')).toContain('at least 8')
  })
})
