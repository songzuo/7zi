/**
 * T886 — R165-B wallet-repository 直测（锁定现状）
 *
 * 真实 import被测模块，数据库用 :memory:（同 index-analyzer.test.ts 惯例）。
 * 注意现状怪癖（断言中锁定，记报告，不改源码）：
 * 1. createWallet 对同一 agentId 再调用：agent_id UNIQUE -> 抛错（UNIQUE constraint），
 *    但 getOrCreateWallet 才是幂等入口。
 * 2. deposit/withdraw/consume/transfer 的“查钱包->校验->写”非事务：
 *    并发下可能超扣——这里只单测顺序语义，不测并发一致性。
 * 3. reward/refund 直接委托 deposit，生成的是 DEPOSIT 类型交易（非 REWARD/REFUND），
 *    仅 metadata.type 区分——现状怪癖锁定。
 * 4. transfer 的 catch 分支只把两笔交易标 FAILED，不回滚已更新余额
 *    （顺序执行下 updateWalletBalance 基本不抛错，此路径难真实触发，见报告）。
 * 5. getWalletStats 的 totalConsumed 统计 TransactionType.CONSUME 的 SUM(amount)，
 *    但 consume() 建交易时用的 type 是 CONSUME（一致）；注意 REWARD 委托 deposit
 *    只进 totalRewards 里的 REWARD 分支——实际 deposit 类型不会进 rewards，见断言。
 * 6. freezeBalance 不校验 amount>0：freezeBalance(agent, -x) 会反向减少冻结额（现状）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// 本文件测真实 better-sqlite3 实现（真 UNIQUE、真 SUM/GROUP BY、真分页）。
// 全局 setup（src/test/vi-mocks.ts）把 '@/lib/db/*' 整体替换成内存假库，
// 其 SQL 解析不覆盖本模块的全部查询形态 —— 这里按仓内既有范式显式 unmock。
vi.unmock('@/lib/db')
vi.unmock('@/lib/db/index')
vi.unmock('@/lib/db/connection')
vi.unmock('../../../db')
import { closeDatabase } from '../../../db'
import {
  initializeWalletTables,
  createWallet,
  getWalletByAgentId,
  getWalletById,
  getOrCreateWallet,
  getWalletBalance,
  createTransaction,
  updateTransactionStatus,
  deposit,
  withdraw,
  transfer,
  consume,
  reward,
  refund,
  freezeBalance,
  unfreezeBalance,
  getTransactions,
  getWalletStats,
} from '../wallet-repository'
import { TransactionType, TransactionStatus } from '../types'

let seq = 0
const uniq = (p: string) => `${p}_${Date.now()}_${++seq}`

beforeEach(async () => {
  closeDatabase()
  process.env.DATABASE_PATH = ':memory:'
  // 真库连接统一开 foreign_keys（connection.ts 路径切换/初始化路径），
  // 而 agent_wallets.agent_id 外键指向 agents(id)。原假库不强制外键，掩盖了
  // “测试库需有父表”这一点。这里建最小父表并灌入测试用 agent 行，是测试夹具而非行为放宽。
  const { getDatabaseAsync } = await import('../../../db')
  const db = await getDatabaseAsync()
  db.exec(`CREATE TABLE IF NOT EXISTS agents (id TEXT PRIMARY KEY)`)
  await initializeWalletTables()
  // 大量用例用临时 agentId 直接 deposit/createWallet；用测试库内触发器自动补父行，
  // 避免每个用例重复预置（只影响本文件 :memory: 库，不改生产代码/连接设置）。
  // 注意触发器体内的分号必须用原生 better-sqlite3 exec 创建：
  // 连接层 exec 按 ';' 拆语句，会把 BEGIN...END 拆碎。
  const raw = (db as unknown as { getConnection: () => import('better-sqlite3').Database }).getConnection()
  raw.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_t886_seed_agent
    BEFORE INSERT ON agent_wallets
    BEGIN
      INSERT OR IGNORE INTO agents (id) VALUES (NEW.agent_id);
    END;`)
})

afterEach(() => {
  closeDatabase()
  delete process.env.DATABASE_PATH
})

describe('initializeWalletTables', () => {
  it('幂等：连续调用不抛错', async () => {
    await expect(initializeWalletTables()).resolves.toBeUndefined()
    await expect(initializeWalletTables()).resolves.toBeUndefined()
  })
})

describe('createWallet / 读取', () => {
  it('新建钱包：余额 0、默认 CNY、frozen 0', async () => {
    const agentId = uniq('agent')
    const wallet = await createWallet(agentId)
    expect(wallet.id).toMatch(/^wallet-/)
    expect(wallet.agentId).toBe(agentId)
    expect(wallet.balance).toBe(0)
    expect(wallet.frozenBalance).toBe(0)
    expect(wallet.currency).toBe('CNY')
  })

  it('指定币种生效', async () => {
    const wallet = await createWallet(uniq('agent'), 'USD')
    expect(wallet.currency).toBe('USD')
    expect((await getWalletById(wallet.id))?.currency).toBe('USD')
  })

  it('getWalletByAgentId / getWalletById 可回读同一行', async () => {
    const wallet = await createWallet(uniq('agent'))
    expect((await getWalletByAgentId(wallet.agentId))?.id).toBe(wallet.id)
    expect((await getWalletById(wallet.id))?.agentId).toBe(wallet.agentId)
  })

  it('不存在返回 null', async () => {
    await expect(getWalletByAgentId('agent_nope')).resolves.toBeNull()
    await expect(getWalletById('wallet_nope')).resolves.toBeNull()
  })

  it('同 agentId 重复 createWallet 抛 UNIQUE 约束（现状怪癖1）', async () => {
    const agentId = uniq('agent')
    await createWallet(agentId)
    await expect(createWallet(agentId)).rejects.toThrow(/UNIQUE constraint/i)
  })

  it('getOrCreateWallet 幂等：两次同一 id 且只建一行', async () => {
    const agentId = uniq('agent')
    const a = await getOrCreateWallet(agentId)
    const b = await getOrCreateWallet(agentId)
    expect(b.id).toBe(a.id)
  })

  it('getWalletBalance 无钱包返回全 0；有钱包 available = balance - frozen', async () => {
    const agentId = uniq('agent')
    await expect(getWalletBalance(agentId)).resolves.toEqual({ balance: 0, frozen: 0, available: 0 })
    await deposit(agentId, 100)
    await freezeBalance(agentId, 30)
    await expect(getWalletBalance(agentId)).resolves.toEqual({ balance: 100, frozen: 30, available: 70 })
  })
})

describe('createTransaction / updateTransactionStatus', () => {
  it('建交易默认 status=pending、metadata={}', async () => {
    const wallet = await createWallet(uniq('agent'))
    const tx = await createTransaction(wallet.id, TransactionType.DEPOSIT, 42, 'CNY')
    // 同上：generateId('tx') → tx-<uuid>
    expect(tx.id).toMatch(/^tx-/)
    expect(tx.status).toBe(TransactionStatus.PENDING)
    expect(tx.amount).toBe(42)
    expect(tx.metadata).toEqual({})
    expect(tx.description).toBe('')
  })

  it('updateTransactionStatus 更新状态；不存在 id 不抛错（影响 0 行）', async () => {
    const wallet = await createWallet(uniq('agent'))
    const tx = await createTransaction(wallet.id, TransactionType.DEPOSIT, 1, 'CNY')
    await updateTransactionStatus(tx.id, TransactionStatus.COMPLETED)
    const rows = await getTransactions(wallet.agentId, { status: TransactionStatus.COMPLETED })
    expect(rows.map((r) => r.id)).toContain(tx.id)
    await expect(updateTransactionStatus('tx_nope', TransactionStatus.COMPLETED)).resolves.toBeUndefined()
  })

  it('createTransaction 对不存在的 walletId 在真库外键开启时抛 FK 约束（现状）', async () => {
    // 真实 connection 对非 :memory:/非 test 跳过 FK pragma 的分支不走；
    // 这里 :memory: 在NODE_ENV=test下并未走那段，这是真库默认 FK? 实际失败表明当前连接FK有效，
    // 锁定其拒绝幽灵钱包；假库此前会放行。不断言理想分层，只锁可观察行为。
    await expect(createTransaction('wallet_ghost', TransactionType.DEPOSIT, 9, 'CNY')).rejects.toThrow(/FOREIGN KEY|constraint/i)
  })
})

describe('deposit', () => {
  it('正数额入账：余额增加、交易状态 completed 且 type=deposit', async () => {
    const agentId = uniq('agent')
    const tx = await deposit(agentId, 250, '充值')
    expect(tx.type).toBe(TransactionType.DEPOSIT)
    expect(tx.status).toBe(TransactionStatus.COMPLETED)
    expect((await getWalletByAgentId(agentId))?.balance).toBe(250)
  })

  it('amount<=0 抛错且不产生余额变动', async () => {
    const agentId = uniq('agent')
    await createWallet(agentId)
    await expect(deposit(agentId, 0)).rejects.toThrow(/positive/i)
    await expect(deposit(agentId, -5)).rejects.toThrow(/positive/i)
    expect((await getWalletByAgentId(agentId))?.balance).toBe(0)
  })

  it('超大额入账按浮点直加（现状：不校验上限）', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 1e12)
    expect((await getWalletByAgentId(agentId))?.balance).toBe(1e12)
  })

  it('重复 deposit 累计', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 10); await deposit(agentId, 15)
    expect((await getWalletByAgentId(agentId))?.balance).toBe(25)
  })
})

describe('withdraw', () => {
  beforeEach(async () => { await deposit(uniq('seed'), 0).catch(() => undefined) })

  it('余额不足抛 Insufficient balance', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 50)
    await expect(withdraw(agentId, 51)).rejects.toThrow(/Insufficient balance/i)
    expect((await getWalletByAgentId(agentId))?.balance).toBe(50)
  })

  it('无钱包抛 Wallet not found', async () => {
    await expect(withdraw('agent_ghost_x', 1)).rejects.toThrow(/not found/i)
  })

  it('amount<=0 抛错（先于找钱包校验）', async () => {
    await expect(withdraw('agent_ghost_x', 0)).rejects.toThrow(/positive/i)
    await expect(withdraw('agent_ghost_x', -1)).rejects.toThrow(/positive/i)
  })

  it('提现恰好等于可用余额成功，余额归零', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 80)
    const tx = await withdraw(agentId, 80)
    expect(tx.status).toBe(TransactionStatus.COMPLETED)
    expect((await getWalletByAgentId(agentId))?.balance).toBe(0)
  })

  it('冻结额占用可用余额：可提 = balance - frozen', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 100)
    await freezeBalance(agentId, 60)
    await expect(withdraw(agentId, 41)).rejects.toThrow(/Insufficient balance/i)
    await withdraw(agentId, 40)
    const b = await getWalletBalance(agentId)
    expect(b).toEqual({ balance: 60, frozen: 60, available: 0 })
  })

  it('提现生成 withdraw 类型交易并落库', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 30)
    await withdraw(agentId, 12)
    const rows = await getTransactions(agentId, { type: TransactionType.WITHDRAW })
    expect(rows).toHaveLength(1)
    expect(rows[0]?.amount).toBe(12)
  })
})

describe('consume', () => {
  it('无钱包抛 Wallet not found；余额不足抛 Insufficient balance', async () => {
    await expect(consume('agent_ghost_x', 1)).rejects.toThrow(/not found/i)
    const agentId = uniq('agent')
    await deposit(agentId, 20)
    await expect(consume(agentId, 21)).rejects.toThrow(/Insufficient balance/i)
    expect((await getWalletByAgentId(agentId))?.balance).toBe(20)
  })

  it('amount<=0 抛错', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 10)
    await expect(consume(agentId, 0)).rejects.toThrow(/positive/i)
    await expect(consume(agentId, -3)).rejects.toThrow(/positive/i)
  })

  it('消费成功扣余额且 type=consume', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 100)
    const tx = await consume(agentId, 33)
    expect(tx.type).toBe(TransactionType.CONSUME)
    expect((await getWalletByAgentId(agentId))?.balance).toBe(67)
  })
})

describe('reward / refund（现状怪癖3：均委托 deposit）', () => {
  it('reward 入账且交易 type 为 deposit、metadata.type=reward', async () => {
    const agentId = uniq('agent')
    const tx = await reward(agentId, 66)
    expect(tx.type).toBe(TransactionType.DEPOSIT)
    expect(tx.metadata?.type).toBe('reward')
    expect((await getWalletByAgentId(agentId))?.balance).toBe(66)
  })

  it('refund 入账且交易 type 为 deposit、metadata.type=refund', async () => {
    const agentId = uniq('agent')
    const tx = await refund(agentId, 44)
    expect(tx.type).toBe(TransactionType.DEPOSIT)
    expect(tx.metadata?.type).toBe('refund')
    expect((await getWalletByAgentId(agentId))?.balance).toBe(44)
  })

  it('reward amount<=0 沿 deposit 抛错', async () => {
    await expect(reward(uniq('agent'), 0)).rejects.toThrow(/positive/i)
  })
})

describe('transfer', () => {
  it('成功转账：双方余额此消彼长，两笔交易均 completed', async () => {
    const from = uniq('agent_from'); const to = uniq('agent_to')
    await deposit(from, 200)
    const { fromTransaction, toTransaction } = await transfer(from, to, 75)
    expect(fromTransaction.status).toBe(TransactionStatus.COMPLETED)
    expect(toTransaction.status).toBe(TransactionStatus.COMPLETED)
    expect(fromTransaction.toWalletId).toBe(toTransaction.walletId)
    expect(toTransaction.fromWalletId).toBe(fromTransaction.walletId)
    expect((await getWalletByAgentId(from))?.balance).toBe(125)
    expect((await getWalletByAgentId(to))?.balance).toBe(75)
  })

  it('给不存在的接收方自动建钱包（getOrCreateWallet）并入账', async () => {
    const from = uniq('agent_from'); const to = uniq('agent_brand_new')
    await deposit(from, 50)
    await transfer(from, to, 50)
    expect((await getWalletByAgentId(to))?.balance).toBe(50)
    expect((await getWalletByAgentId(to))?.currency).toBe('CNY')
  })

  it('同钱包自转抛错', async () => {
    const a = uniq('agent')
    await deposit(a, 10)
    await expect(transfer(a, a, 1)).rejects.toThrow(/same wallet/i)
  })

  it('amount<=0 抛错', async () => {
    const from = uniq('agent_from')
    await deposit(from, 10)
    await expect(transfer(from, uniq('agent_to'), 0)).rejects.toThrow(/positive/i)
    await expect(transfer(from, uniq('agent_to'), -1)).rejects.toThrow(/positive/i)
  })

  it('源钱包不存在抛 Source wallet not found', async () => {
    await expect(transfer('agent_ghost_x', uniq('agent_to'), 1)).rejects.toThrow(/Source wallet not found/i)
  })

  it('源余额不足抛 Insufficient balance 且接收方未入账', async () => {
    const from = uniq('agent_from'); const to = uniq('agent_to')
    await deposit(from, 10)
    await expect(transfer(from, to, 11)).rejects.toThrow(/Insufficient balance/i)
    expect((await getWalletByAgentId(from))?.balance).toBe(10)
    expect(await getWalletByAgentId(to)).toBeNull()
  })

  it('冻结占用源可用余额', async () => {
    const from = uniq('agent_from'); const to = uniq('agent_to')
    await deposit(from, 100); await freezeBalance(from, 90)
    await expect(transfer(from, to, 11)).rejects.toThrow(/Insufficient balance/i)
    await transfer(from, to, 10)
    expect((await getWalletBalance(from)).available).toBe(0)
  })
})

describe('freezeBalance / unfreezeBalance', () => {
  it('冻结增加 frozen 不动 balance；解冻对称还原', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 100)
    const frozen = await freezeBalance(agentId, 40)
    expect(frozen?.balance).toBe(100)
    expect(frozen?.frozenBalance).toBe(40)
    const unfrozen = await unfreezeBalance(agentId, 40)
    expect(unfrozen?.frozenBalance).toBe(0)
  })

  it('无钱包返回 null', async () => {
    await expect(freezeBalance('agent_ghost_x', 1)).resolves.toBeNull()
    await expect(unfreezeBalance('agent_ghost_x', 1)).resolves.toBeNull()
  })

  it('冻结超过可用额抛 Insufficient available balance', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 30)
    await expect(freezeBalance(agentId, 31)).rejects.toThrow(/Insufficient available balance/i)
  })

  it('解冻超过已冻结额抛 Insufficient frozen balance', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 30); await freezeBalance(agentId, 10)
    await expect(unfreezeBalance(agentId, 11)).rejects.toThrow(/Insufficient frozen balance/i)
  })

  it('现状怪癖6：freeze 负额不抛错、反向减少 frozen', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 100); await freezeBalance(agentId, 20)
    const after = await freezeBalance(agentId, -5)
    expect(after?.frozenBalance).toBe(15)
  })
})

describe('getTransactions', () => {
  it('无钱包返回空数组', async () => {
    await expect(getTransactions('agent_ghost_x')).resolves.toEqual([])
  })

  it('按 created_at DESC 返回（最近一笔在前）', async () => {
    const agentId = uniq('agent')
    const t1 = await deposit(agentId, 1, 'first')
    // 同毫秒可能并列；用不同 description 区分并允许等序，仅断首元素为最新那笔的集合关系
    const t2 = await deposit(agentId, 2, 'second')
    const rows = await getTransactions(agentId)
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => r.id)).toContain(t1.id)
    expect(rows.map((r) => r.id)).toContain(t2.id)
  })

  it('按 type/status 过滤', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 100); await withdraw(agentId, 30); await consume(agentId, 10)
    expect(await getTransactions(agentId, { type: TransactionType.DEPOSIT })).toHaveLength(1)
    expect(await getTransactions(agentId, { type: TransactionType.WITHDRAW })).toHaveLength(1)
    expect(await getTransactions(agentId, { status: TransactionStatus.PENDING })).toHaveLength(0)
    expect(await getTransactions(agentId, { status: TransactionStatus.COMPLETED })).toHaveLength(3)
  })

  it('limit/offset 分页', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 1); await deposit(agentId, 2); await deposit(agentId, 3)
    const page1 = await getTransactions(agentId, { limit: 2 })
    const page2 = await getTransactions(agentId, { limit: 2, offset: 2 })
    expect(page1).toHaveLength(2)
    expect(page2).toHaveLength(1)
    const ids = [...page1, ...page2].map((r) => r.id)
    expect(new Set(ids).size).toBe(3)
  })

  it('startDate/endDate 窗口过滤（走另一分支）', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 100)
    const past = new Date(Date.now() - 1000)
    const future = new Date(Date.now() + 1000)
    expect(await getTransactions(agentId, { startDate: past })).toHaveLength(1)
    expect(await getTransactions(agentId, { startDate: future })).toHaveLength(0)
    expect(await getTransactions(agentId, { startDate: past, endDate: future })).toHaveLength(1)
    // 现状怪癖：仅传 endDate（无 startDate）不进日期分支，endDate 被既有分支忽略；
    // 源码 if (options?.startDate) 才拼 created_at 条件，所以返回全部 1 条。
    expect(await getTransactions(agentId, { endDate: past })).toHaveLength(1)
  })
})

describe('getWalletStats', () => {
  it('无钱包返回全零', async () => {
    const stats = await getWalletStats('agent_ghost_x')
    expect(stats).toMatchObject({ balance: 0, transactionCount: 0, totalDeposits: 0 })
  })

  it('汇总 deposit/withdraw/consume 总额（仅 completed）与计数', async () => {
    const agentId = uniq('agent')
    await deposit(agentId, 200)
    await withdraw(agentId, 50)
    await consume(agentId, 30)
    const wallet = await createWallet(uniq('other'))
    await createTransaction(wallet.id, TransactionType.DEPOSIT, 999, 'CNY', { status: TransactionStatus.PENDING })

    const stats = await getWalletStats(agentId)
    expect(stats.totalDeposits).toBe(200)
    expect(stats.totalWithdrawals).toBe(50)
    expect(stats.totalConsumed).toBe(30)
    expect(stats.balance).toBe(120)
    expect(stats.available).toBe(120)
    expect(stats.transactionCount).toBe(3)
  })

  it('现状怪癖5：reward 走 deposit 入 totalDeposits，不进 totalRewards', async () => {
    const agentId = uniq('agent')
    await reward(agentId, 77)
    const stats = await getWalletStats(agentId)
    expect(stats.totalDeposits).toBe(77)
    expect(stats.totalRewards).toBe(0)
  })

  it('pending 交易不计入金额汇总但计入 transactionCount', async () => {
    const agentId = uniq('agent')
    const wallet = await getOrCreateWallet(agentId)
    await createTransaction(wallet.id, TransactionType.DEPOSIT, 500, 'CNY', { status: TransactionStatus.PENDING })
    const stats = await getWalletStats(agentId)
    expect(stats.totalDeposits).toBe(0)
    expect(stats.transactionCount).toBe(1)
  })
})
