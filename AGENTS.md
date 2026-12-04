# AGENTS.md

NKC 实时推送服务。浏览器 / App 与 `nkc` 之间的消息通道，同一个端口上并存两套协议：Socket.IO（`/common` 命名空间）与裸 WebSocket（`/wss`，自定义 JSON 协议）。

## 技术栈

- TypeScript（`strict`，CommonJS），`tsc` 编译到 `dist`，**无打包器**
- Socket.IO 4 + `@socket.io/redis-adapter`（多实例横向扩展靠 Redis）
- `ws` 8：裸 WebSocket 通道
- BullMQ：与 `nkc` 之间的异步/同步通信（`websocket-push`、`websocket-rpc`、`sync-user-online-status`，统一拼接 `${redis.namespace}#` 前缀）
- pino 日志；jest（已配置但仓库当前**没有任何测试文件**）

## 目录结构

```
src/
├── server.ts              # 入口：StartWebsocketServer → 注册 SIGINT/SIGTERM 优雅退出
├── websocket.ts           # 建 http server、装 Redis adapter、启动/停止 BullMQ 服务并 listen
├── modules/
│   ├── socket.ts          # Socket.IO 初始化：/common 命名空间 + 中间件 + 路由
│   ├── wss.ts             # 裸 ws：房间表、join/leave/to、心跳（自行维护房间）
│   ├── queue.ts           # BullMQ Queue / QueueEvents / Worker 封装（自动拼接 redis.namespace#）
│   ├── comm.ts            # SocketEventNames 常量 + SocketEmit / SocketRoomEmit
│   ├── configs.ts         # 读 configs.yaml 并做默认值
│   ├── logger.ts          # pino
│   ├── args.ts / env.ts / error.ts / yaml.ts
├── middlewares/
│   ├── ctx.ts             # 初始化 socket.state（id / address / os）
│   └── auth.ts            # 通过 BullMQ RPC 调 nkc 换 uid、在线状态、好友列表
├── routes/                # Socket.IO 事件处理
│   ├── index.ts           # connection 入口 + joinRoom 分发（forum/post/article/zoneHome）
│   ├── message.ts         # 加入 USER 房间、登记/注销内存连接状态、好友上下线通知、未读数
│   ├── forum.ts / post.ts / article.ts / zoneHome.ts
├── services/
│   ├── wsRoom.ts          # 房间名生成（唯一来源）
│   ├── wsClient.ts        # 真实 IP、房间成员、踢人
│   ├── user.ts            # 好友、权限校验（委托 websocketRpcService）
│   ├── onlineStatusSync.ts # 内存维护双通道在线状态并通过 BullMQ 节流同步至 nkc
│   ├── websocketPush.ts   # 消费 nkc 下发的 websocket-push 房间推送任务
│   └── websocketRpc.ts    # 调用 nkc 消费的 websocket-rpc（auth / 好友 / 权限校验）
├── interfaces/            # configs.ts / ws.ts 类型
└── bin/replace_alias.ts   # 构建后把 @/ 改写成相对路径
```

## 两套协议并存（改动前必读）

同一个 `http.Server` 上挂两个服务端，**任何涉及 upgrade 的改动都要同时考虑两者**：

1. **Socket.IO** —— `modules/socket.ts` 的 `SocketioInit`，命名空间 `/common`，Web 端与 App 主用。
2. **裸 WebSocket** —— `modules/wss.ts` 的 `WSSInit`，路径 `/wss`，协议为 `{event, data}` JSON。

`wss.ts` 里用 `httpServer.prependListener('upgrade', ...)` 抢在 Socket.IO 之前分发 `/wss`。**这个 prepend 不能改成 `on`**，否则 Socket.IO 先接管 upgrade，裸 ws 通道会静默失效。

## 房间与事件（跨仓库契约）

房间名只在 `src/services/wsRoom.ts` 生成，格式 `TYPE:id`：

`USER:<uid>`、`FORUM:<fid>`、`THREAD:<tid>`、`POST:<pid>`、`ARTICLE:<aid>`、`CONSOLE`、`ZONEHOME`

- 连接成功后自动加入 `USER:<uid>`；同一用户连接数超过 `maxConnection` 时踢掉最旧的。
- **游客（无 uid）连接会被立即断开**，不要在客户端做"未登录也保持连接"的假设。
- 事件名集中在 `src/modules/comm.ts` 的 `SocketEventNames`，新增事件**先加常量再用**，不要在业务文件里散落字符串。

### 与 `nkc` 的调用方向

| 方向 | 通道 | 说明 |
| --- | --- | --- |
| `nkc` → 本服务 | BullMQ `websocket-push`（消费） | 推送消息到单/多个房间 |
| 本服务 → `nkc` | BullMQ `websocket-rpc`（`waitUntilFinished`） | 认证、好友列表、房间权限校验 |
| 本服务 → `nkc` | BullMQ `sync-user-online-status`（生产） | 启动重置（`reset`）、节流批量更新（`batch`）、定时全量对账（`snapshot`）；当前按单实例部署设计 |

`services/websocketPush.ts` 在一次任务消费里**同时**做 `CommonSpace.to(room).emit()`（Socket.IO）和 `WSSToRoom()`（裸 ws）。改推送逻辑时两条路径必须同步，只改一个会让另一套协议的客户端收不到消息——这类 bug 在只测 Web 时不会暴露。

> 当前 `onlineStatusSync` 的启动 `reset` 与定期 `snapshot` 以单实例内存连接表为全站真值源；若未来扩展为多实例部署，需改造为按实例维度汇总后再对账。

## 构建与运行

```bash
yarn dev      # tsx watch src/server.ts
yarn build    # rimraf dist → tsc → node dist/bin/replace_alias.js
yarn start    # node . （即 dist/server.js）
```

- **不要跳过 `replace-alias`**：`tsc` 不会重写 `@/` 别名，少了这一步启动即报模块找不到。
- 新增路径别名只改 `tsconfig.json` 的 `paths`，不要另建别名机制。
- `yarn test` 是 `build && jest`，`jest.testMatch` 只匹配 `**/dist/**/*.test.js`。**当前仓库没有任何测试文件，直接跑会以 "No tests found" 失败**——不要把它当作可用回归手段，也不要因为"测试通过"就认为没问题。要写测试就放 `src/**/*.test.ts`，编译后落到 `dist`。
- 代码检查：`npx eslint .`（没有 `lint` 脚本；flat config，prettier 由 eslint 插件执行）。

## 配置

`configs.yaml`（**被 .gitignore 忽略，不要提交、不要把内容贴进对话**），模板见 `configs.template.yaml`：

| 配置 | 作用 |
| --- | --- |
| `host` / `port` | 主监听地址与端口（默认 22800） |
| `proxy` / `maxIpsCount` | 是否在反代后取真实 IP，以及取 `X-Forwarded-For` 的第几段 |
| `maxConnection` | 单用户最大连接数，超出踢最旧 |
| `redis` | Socket.IO adapter 与 BullMQ 共用的 Redis（`namespace` 必须与 `nkc` 一致） |
| `socketIO` | `serveClient` / `transports` / `pingInterval` |

`redis.namespace`（默认 `PRODUCTION`）必须与 `nkc` 的 `configs.yaml` 保持一致，否则 BullMQ 队列名不匹配无法互通。

## 规范

- 新增队列任务：在 `nkc` 与本服务的队列协议定义同步更新，并在 `services/` 中封装调用或消费逻辑。
- 日志用 `modules/logger`（pino）。`wss.ts` 里有少量历史 `console.warn`/`console.error`，新增代码不要跟随。
- BullMQ 队列/RPC 载荷统一使用 TypeScript 接口定义并在对应消费/处理函数内校验合法性；`onlineStatusSync`（`reset`/`snapshot`）当前按单实例部署设计。
- 异常不要静默吞掉，至少 `logger.error`；连接类错误按现有写法断开连接。
- 中文注释；提交信息用 Conventional Commits 前缀 + 中文描述。
