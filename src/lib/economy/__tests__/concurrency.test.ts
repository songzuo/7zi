/**
 * 7zi Agent 经济系统 - 并发控制原语单元测试
 *
 * KeyedMutex 是钱包「读余额 → 判断 → 写余额」临界区的护栏，
 * 用错了会直接造成超扣 / 超额退款（真金白银的资损），
 * 因此这里重点验证：
 * - 同一 key 严格串行（临界区不重叠）
 * - 不同 key 互不阻塞（真正并行）
 * - 前一个任务失败不能卡死后续队列
 * - 返回值透传、异常透传
 *
 * 另外附带 types.ts 的类型契约断言（types.ts 是纯类型模块，无运行时导出，
 * 只能靠编译期 + 构造真实对象来覆盖其形状约定）。
 */

import { describe, it, expect } from 'vitest'
import { KeyedMutex } from '../concurrency.js'
import type {
  AgentWallet,
  CreditFactors,
  CreditHistoryEntry,
  CreditLevel,
  CreditScore,
  ICreditScoreRepository,
  ITransactionRepository,
  IWalletRepository,
  QueryOptions,
  Transaction,
  TransactionStatus,
  TransactionType,
} from '../types.js'

/** 记录进入/离开临界区的顺序，用于断言串行与并行 */
function createTrace() {
  const events: string[] = []
  return {
    events,
    async enter<T>(id: string, value: T, delayMs = 0): Promise<T> {
      events.push(`enter:${id}`)
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      events.push(`exit:${id}`)
      return value
    },
  }
}

describe('KeyedMutex — 按 key 串行化', () => {
  it('同一个 key：临界区严格不重叠（后一个必须等前一个 exit）', async () => {
    const mutex = new KeyedMutex()
    const trace = createTrace()

    const run = async (id: string, delay: number) =>
      mutex.run('wallet-1', () => trace.enter(id, id, delay))

    await Promise.all([run('a', 30), run('b', 0), run('c', 0)])

    expect(trace.events).toEqual([
      'enter:a',
      'exit:a',
      'enter:b',
      'exit:b',
      'enter:c',
      'exit:c',
    ])
  })

  it('同一个 key：并发 20 个任务，最大同时在临界区的数量为 1', async () => {
    const mutex = new KeyedMutex()
    let inFlight = 0
    let maxInFlight = 0

    await Promise.all(
      Array.from({ length: 20 }, () =>
        mutex.run('k', async () => {
          inFlight += 1
          maxInFlight = Math.max(maxInFlight, inFlight)
          await new Promise((resolve) => setTimeout(resolve, 1))
          inFlight -= 1
        })
      )
    )

    expect(maxInFlight).toBe(1)
  })

  it('不同 key：互不阻塞，可以并行执行', async () => {
    const mutex = new KeyedMutex()
    const trace = createTrace()

    await Promise.all([
      mutex.run('key-a', () => trace.enter('a', 'a', 40)),
      mutex.run('key-b', () => trace.enter('b', 'b', 0)),
    ])

    // b 没有等 a 结束就先进入了 —— 说明不同 key 是真并行
    expect(trace.events).toEqual(['enter:a', 'enter:b', 'exit:b', 'exit:a'])
  })

  it('返回值透传', async () => {
    const mutex = new KeyedMutex()
    const result = await mutex.run('k', async () => ({ ok: true, value: 42 }))
    expect(result).toEqual({ ok: true, value: 42 })
  })

  it('前一个任务失败时，后续任务仍会执行（失败不能卡死队列）', async () => {
    const mutex = new KeyedMutex()

    const failing = mutex.run('k', async () => {
      throw new Error('boom')
    })
    const following = mutex.run('k', async () => 'ok')

    await expect(failing).rejects.toThrow('boom')
    await expect(following).resolves.toBe('ok')
  })

  it('失败的任务不会把 key 永久留在 pendingKeys 里', async () => {
    const mutex = new KeyedMutex()

    await expect(
      mutex.run('k', async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')

    expect(mutex.pendingKeys).toEqual([])
  })

  it('pendingKeys：任务执行中能看到该 key，全部结束后清空', async () => {
    const mutex = new KeyedMutex()
    expect(mutex.pendingKeys).toEqual([])

    const p = mutex.run('k', async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })

    expect(mutex.pendingKeys).toEqual(['k'])

    await p
    expect(mutex.pendingKeys).toEqual([])
  })

  it('pendingKeys：多个 key 并存时全部可见', async () => {
    const mutex = new KeyedMutex()

    const p1 = mutex.run('k1', () => new Promise((r) => setTimeout(r, 10)))
    const p2 = mutex.run('k2', () => new Promise((r) => setTimeout(r, 10)))

    expect(mutex.pendingKeys.sort()).toEqual(['k1', 'k2'])

    await Promise.all([p1, p2])
    expect(mutex.pendingKeys).toEqual([])
  })

  it('等待同一个 key 时，后续调用仍排在队尾（不插队）', async () => {
    const mutex = new KeyedMutex()
    const order: string[] = []

    const first = mutex.run('k', async () => {
      order.push('first-start')
      await new Promise((resolve) => setTimeout(resolve, 20))
      order.push('first-end')
    })
    const second = mutex.run('k', async () => {
      order.push('second-start')
    })

    await Promise.all([first, second])

    expect(order).toEqual(['first-start', 'first-end', 'second-start'])
  })

  it('串行化保证「读-改-写」不丢更新', async () => {
    const mutex = new KeyedMutex()
    let counter = 0

    await Promise.all(
      Array.from({ length: 50 }, () =>
        mutex.run('counter', async () => {
          const current = counter
          await new Promise((resolve) => setTimeout(resolve, 0))
          counter = current + 1
        })
      )
    )

    expect(counter).toBe(50)
  })
})

describe('types.ts — 类型契约', () => {
  it('AgentWallet 形状：余额以分为单位、冻结额度独立字段', () => {
    const wallet: AgentWallet = {
      id: 'w1',
      agentId: 'agent-1',
      address: 'addr-1',
      balance: 1000,
      currency: 'CNY',
      frozen: false,
      frozenAmount: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    }

    expect(wallet.balance).toBe(1000)
    expect(wallet.frozen).toBe(false)
    expect(wallet.frozenAmount).toBe(0)
  })

  it('Transaction 形状：金额正负表示收支方向、metadata 可扩展', () => {
    const tx: Transaction = {
      id: 't1',
      walletId: 'w1',
      type: 'payment',
      amount: -500,
      status: 'completed',
      description: '消费',
      metadata: { orderId: 'o1', customField: 'x' },
      createdAt: new Date(),
    }

    expect(tx.amount).toBeLessThan(0)
    expect(tx.metadata.customField).toBe('x')
    expect(tx.completedAt).toBeUndefined()
  })

  it('TransactionType / TransactionStatus 的合法取值', () => {
    const types: TransactionType[] = [
      'charge',
      'payment',
      'refund',
      'withdraw',
      'freeze',
      'unfreeze',
    ]
    const statuses: TransactionStatus[] = [
      'pending',
      'processing',
      'completed',
      'failed',
      'cancelled',
    ]

    expect(types).toHaveLength(6)
    expect(statuses).toHaveLength(5)
  })

  it('CreditFactors：7 个因子齐全', () => {
    const factors: CreditFactors = {
      taskCompletionRate: 50,
      responseSpeed: 50,
      userRating: 50,
      violationCount: 0,
      disputeRate: 0,
      onTimeDeliveryRate: 50,
      repeatCustomerRate: 50,
    }

    expect(Object.keys(factors).sort()).toEqual(
      [
        'disputeRate',
        'onTimeDeliveryRate',
        'repeatCustomerRate',
        'responseSpeed',
        'taskCompletionRate',
        'userRating',
        'violationCount',
      ].sort()
    )
  })

  it('CreditLevel / CreditHistoryEntry 形状', () => {
    const levels: CreditLevel[] = ['excellent', 'good', 'fair', 'poor']
    const entry: CreditHistoryEntry = {
      timestamp: new Date(),
      previousScore: 500,
      newScore: 550,
      change: 50,
      reason: '定期信用评分更新',
      factorChanges: { userRating: 60 },
    }

    expect(levels).toHaveLength(4)
    expect(entry.change).toBe(entry.newScore - entry.previousScore)
  })

  it('CreditScore：penaltyOffset 是可选字段（兼容旧数据）', () => {
    const now = new Date()
    const withoutPenalty: CreditScore = {
      id: 'c1',
      agentId: 'agent-1',
      score: 500,
      level: 'fair',
      factors: {
        taskCompletionRate: 50,
        responseSpeed: 50,
        userRating: 50,
        violationCount: 0,
        disputeRate: 0,
        onTimeDeliveryRate: 50,
        repeatCustomerRate: 50,
      },
      history: [],
      lastCalculatedAt: now,
      createdAt: now,
      updatedAt: now,
    }

    expect(withoutPenalty.penaltyOffset).toBeUndefined()
  })

  it('QueryOptions：筛选条件的可选字段组合', () => {
    const opts: QueryOptions = {
      limit: 10,
      offset: 0,
      orderBy: 'createdAt',
      orderDirection: 'desc',
      types: ['payment', 'refund'],
      statuses: ['completed'],
    }

    expect(opts.types).toEqual(['payment', 'refund'])
    expect(opts.orderDirection).toBe('desc')
  })

  it('仓储接口：IWalletRepository / ITransactionRepository / ICreditScoreRepository 方法齐全', () => {
    const walletRepo: IWalletRepository = {
      findById: async () => null,
      findByAgentId: async () => null,
      findByAddress: async () => null,
      create: async (wallet) => ({
        ...wallet,
        id: 'w1',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      update: async () => {
        throw new Error('not implemented')
      },
      delete: async () => false,
      findAll: async () => [],
    }

    const txRepo: ITransactionRepository = {
      findById: async () => null,
      findByWalletId: async () => [],
      create: async (tx) => ({ ...tx, id: 't1', createdAt: new Date() }),
      update: async () => {
        throw new Error('not implemented')
      },
      findByOrderId: async () => [],
    }

    const creditRepo: ICreditScoreRepository = {
      findByAgentId: async () => null,
      create: async (score) => ({
        ...score,
        id: 'c1',
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      update: async () => {
        throw new Error('not implemented')
      },
      findTopAgents: async () => [],
    }

    expect(typeof walletRepo.findByAgentId).toBe('function')
    expect(typeof txRepo.findByWalletId).toBe('function')
    expect(typeof creditRepo.findTopAgents).toBe('function')
  })
})
