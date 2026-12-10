# 7zi 平台数据库层（Prisma）

三表初始 Schema：`users`（用户）、`orders`（订单）、`payment_records`（支付记录）
任务标签：**T605-database-migration-scripts**

## 文件清单

| 文件 | 说明 |
|---|---|
| `prisma/schema.prisma` | Prisma 数据模型（User / Order / Payment + Tenant 锚点） |
| `prisma/migrations/20261209000000_init_users_orders_payments/migration.sql` | **up** 建表/索引/FK/CHECK |
| `…/down.sql` | **down** 回滚 SQL（子→父逆序 DROP） |
| `prisma/seed.ts` | Prisma 种子（`prisma db seed`，upsert 幂等） |
| `prisma/seed.sql` | 等价 SQL 种子（`INSERT OR IGNORE` 幂等） |
| `prisma/verify-t605.cjs` | 内存 SQLite 端到端验证（up→seed→约束→down→再up） |
| `src/lib/db/migrations/v192_users_orders_payments.ts` | better-sqlite3 运行时迁移（注册为 runner v8） |

## 关键设计

- **FK 约束**：`orders.user_id → users.id CASCADE`、`orders.plan_id → plans.id SET NULL`、
  `payment_records.order_id → orders.id CASCADE`、`payment_records.user_id → users.id CASCADE`、
  三表 `tenant_id → tenants.id SET DEFAULT`（默认租户 `default`）。
- **索引**：27 个命名索引（4 唯一 + 23 普通，含 `(user_id,status)`、
  `(status,created_at DESC)` 等复合索引）。
- **CHECK 约束**：状态/渠道/角色枚举、金额非负、`currency` 3 字符。
- **金额以分存储**（`amount_cents INTEGER`），避免浮点误差。
- 枚举状态以 `TEXT + CHECK` 实现（SQLite 无原生 enum），与既有 `users.role/status` 风格一致。

## 使用方式

```bash
# 1) 安装 Prisma
npm i -D prisma && npm i @prisma/client

# 2) 开发环境建表 + 生成迁移
npx prisma migrate dev --name init

# 3) 生产部署应用迁移
npx prisma migrate deploy

# 4) 种子数据
npx prisma db seed          # 或 sqlite3 dev.db < prisma/seed.sql

# 5) 回滚（Prisma 无原生 down，需手动执行）
sqlite3 dev.db < prisma/migrations/20261209000000_init_users_orders_payments/down.sql
# 运行时路径：rollback(7) 或 migrate() 至 v8（见 src/lib/db/migrations.ts）

# 6) 验证（无需安装 Prisma）
node prisma/verify-t605.cjs
```

## 环境变量（见 `.env.example`）

```dotenv
DATABASE_URL="file:./dev.db"      # Prisma 迁移/种子
DATABASE_PATH=/tmp/7zi-database.sqlite  # better-sqlite3 运行时
```

## 前置条件

父表 `tenants` / `plans` 由 `src/lib/db/migrations/001_multi_tenant.sql` 创建
（含默认租户 `default` 与 3 个订阅计划）。三表对 `tenants` 的 FK 依赖其存在，
空库须先跑 001，或直接跑 `prisma/seed.sql`（内含幂等的 plans 补齐；
`default` 租户需 001 保证）。
