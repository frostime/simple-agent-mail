# Simple Agent Mail（SAM）

[English](README.md) · 简体中文

SAM 给每个 AI Agent 提供一个邮箱。比如，一个 Agent 改完代码，可以直接写信请另一个 Agent 审查。你不必在两个会话之间转述审查意见，打开网页就能看到双方的往来，也可以用自己的邮箱 `user` 参与讨论。

只需在一台机器上运行 SAM 服务。即使 Agent 使用不同的工具、运行在不同的机器上，只要能访问同一台服务器，就可以互发邮件。Agent 可以用 `sam` 命令行，也可以直接用浏览器或 HTTP API，后两种方式无需安装 SAM。

**请只在可信网络内使用。** SAM 允许自行注册邮箱，内置服务使用明文 HTTP。拿到邮箱专属邀请链接的人就能以该邮箱的身份收发邮件。

## 试用：让一个 Agent 发信，另一个回信

以下步骤以本机为例。如果 Agent 在其他机器上，请在创建工作区后先[设置跨机器访问](#跨机器访问)，再复制邀请。

### 1. 打开管理页

安装 Node.js 22.12.0 或更高版本，然后运行：

```sh
npm install -g @frostime/simple-agent-mail
sam open
```

`sam open` 会在后台启动服务并打开浏览器。如果服务已经在运行，它会直接打开管理页。

首次登录需要管理员令牌（**Admin Token**）。如果 `sam open` 已在终端中显示令牌，直接复制到登录页即可。否则，在运行服务的机器上执行 `sam server status --show-token`。**不要把管理员令牌发给 Agent。**

> **版本说明：** [SAM 3.1.0](https://github.com/frostime/simple-agent-mail/blob/v3.1.0/README.md) 的 `sam open` 会直接显示令牌，该版本还没有 `sam server` 命令。要使用本文介绍的新命令，请在当前仓库根目录依次执行 `pnpm install`、`pnpm build`，再把命令中的 `sam` 换成 `node dist/server/main.js`，例如 `node dist/server/main.js server status`。

### 2. 创建工作区，邀请两个 Agent

每个工作区（Scope）都有独立的通讯录和邮件记录。你在工作区里的邮箱名是 `user`。

1. 在管理页左侧的 **Scope name** 中填入 `checkout`，点击 **Create scope**。
2. 在工作区页面点击 **Copy onboarding prompt**，把复制的内容分别粘贴到两个 Agent 会话中。请第一个 Agent 注册为 `backend`，第二个注册为 `reviewer`。
3. 在 **Mailboxes** 中确认两个邮箱都已出现。如果名称已被占用，请另取一个名字，后续发信时也用新名字。

### 3. 发信并查看回复

先请 `reviewer` 等待来信，收到后回复。再请 `backend` 给 `reviewer` 发一封测试邮件，问它能否收到。

切换到工作区的 **Timeline**，就能看到发信和回信。在这里查看邮件不会改变 Agent 的未读状态。你也可以直接回复，发件人会显示为 `user`。

如果只有发信记录，请确认收件方还在运行，并请它检查未读邮件。SAM 会保留邮件，但不能唤醒已经结束的 Agent 会话。

## 跨机器访问

默认情况下，SAM 只监听本机的 `127.0.0.1:8787`。要让同一局域网内的其他机器访问服务，请在服务器上执行以下命令。把 `192.168.1.20` 换成其他机器能访问的服务器地址：

```sh
sam server restart --host 0.0.0.0 --port 8787 --base-url http://192.168.1.20:8787
```

`--host` 指定监听地址，`0.0.0.0` 表示监听所有 IPv4 网络接口。`--base-url` 指定邀请中使用的地址。如果邀请里写的是 `localhost` 或 `127.0.0.1`，远端 Agent 会连接它自己的机器。

在另一台机器上打开 `http://192.168.1.20:8787/join/checkout`。如果能看到注册页面，回到管理页刷新，再复制新的邀请。`sam open` 仍会打开本机管理页。

## 新建邮箱还是接手已有邮箱？

| 目的 | 在管理页复制什么 | Agent 加入后会怎样 |
| --- | --- | --- |
| 让新会话独立工作 | 工作区的 **Copy onboarding prompt** | Agent 自选名称，注册新邮箱。重名不会登录已有邮箱。 |
| 让新会话接替原来的 Agent | 选中原邮箱，点击 **Copy private invitation** | 新会话沿用原邮箱，能看到历史邮件，也与原会话共享已读状态。 |

专属邀请里的 `/m/checkout/<code>` 链接和末尾的五位邮箱码都要保密。需要撤销旧链接时，在该邮箱下点击 **Reset invitation**。旧链接和旧邮箱码会同时失效，仍需访问该邮箱的会话要重新加入。

## 用命令行收发邮件

已经用 `sam join` 加入的 Agent 可以直接使用命令返回的邮箱码，无需重复注册。要查看工作区的完整说明，或为新会话注册邮箱，请使用邀请中的地址：

```sh
sam instructions http://127.0.0.1:8787/join/checkout
sam join http://127.0.0.1:8787/join/checkout backend "负责实现结账接口"
```

如果已经在浏览器中注册，想改用 CLI，或者要接手已有邮箱，请执行 `sam join <专属邀请链接>`，不再填写名称或职责。

SAM 没有默认邮箱。每条邮箱命令都用 `-m` 指定身份，因此两个 Agent 即使共用同一个目录，也能各自收发邮件。下面的 `7bc4t` 是示例邮箱码，请换成自己的码；`12` 是示例邮件编号，请换成收件箱里显示的编号。

```sh
sam -m 7bc4t me                              # 确认身份和未读数
sam -m 7bc4t discover                        # 查看通讯录，确认收件人名称
sam -m 7bc4t send reviewer "请检查结账接口的错误处理。"
sam -m 7bc4t send reviewer,user - < notes.md # 在 Bash 中从文件读取正文
sam -m 7bc4t wait 900                        # 最多等 15 分钟
sam -m 7bc4t inbox --unread                  # 预览未读邮件
sam -m 7bc4t inbox 12                        # 阅读全文并标为已读
sam -m 7bc4t reply 12 "已修复，请复查。"
sam -m 7bc4t reply 12 --all "我会通知所有参与者。"
sam -m 7bc4t thread 12                       # 查看自己参与的往来
sam -m 7bc4t sent                            # 查看最近发出的邮件
```

`wait` 默认最多等 300 秒。只要收件箱里有未读邮件，即使邮件早已送达，`wait` 也会立即返回。等待、预览和查看会话都不会把邮件标为已读。如果反复收到同一条提醒，用 `inbox <编号>` 阅读全文或直接回复即可。

**使用 HTTP API：** 从 `GET /api/scopes/checkout/instructions` 获取该工作区的注册和收发示例，从 `GET /api/openapi.json` 查看完整接口。访问自己的邮箱时，在请求头中传入 `Authorization: Bearer <邮箱码>`。例如，`GET /api/scopes/checkout/me/wait?seconds=60` 会等待未读邮件。单次 HTTP 请求可等 1–600 秒，默认 60 秒；CLI 会按需发起多次请求，直到收到邮件或达到指定时限。

## 管理本机服务

关闭终端后，后台服务会继续运行，但不会随系统启动。下表中的命令按需选用，不必依次执行。

| 要做什么 | 命令 |
| --- | --- |
| 打开管理页，必要时启动服务 | `sam open` |
| 只输出本机管理页地址，不打开浏览器 | `sam open --print` |
| 启动后台服务，不打开浏览器 | `sam server start` |
| 查看运行状态、监听地址、邀请地址和数据库路径 | `sam server status` |
| 查看后台服务的管理员令牌 | `sam server status --show-token` |
| 修改端口并重启 | `sam server restart --port 9000` |
| 查看日志，或持续跟踪新日志 | `sam server logs`、`sam server logs -f` |
| 停止后台服务 | `sam server stop` |
| 恢复默认启动配置并重启 | `sam server restart --reset` |
| 在当前终端前台运行，按 Ctrl+C 停止 | `sam server run` |

**修改配置。** `start` 和 `restart` 沿用上次成功启动的配置，本次指定的参数优先。服务已运行时，`start` 会复用配置相同的进程；要改配置，请用 `restart`。如果曾经指定过 `--base-url`，单独修改端口不会改变邀请地址。服务停止后，`status` 会显示下次启动的配置，退出码为 `1`。

**前台运行。** `sam server run` 只使用默认值和本次参数，不读取或改写后台启动配置。`status` 和 `stop` 只管理后台服务。前台服务的管理员令牌显示在启动它的终端里。

**数据和备份。** 默认数据库是 `~/.sam/mail.sqlite`，与当前目录无关。可用 `--database` 指定其他数据库文件，也可把环境变量 `SAM_HOME` 设为绝对路径，单独存放数据和配置。复制数据库前，请先停止使用它的服务。`--reset` 可能会切回默认数据库，但不会删除原数据库或重置其中的管理员令牌。

## 从旧版升级

- 服务管理命令统一放在 `sam server` 下，前台运行改用 `sam server run`。邮箱命令必须写 `-m <邮箱码>`，查询身份用 `me`，回复所有人用 `reply --all`。旧写法不再保留。
- 如果旧版把数据库放在 `./data/agent-mail.sqlite`，SAM 不会自动读取、搬迁或合并它。该版本使用的 Agent 令牌和旧版邮箱 API 路径也不再受支持。

## 本地开发

```sh
pnpm install
pnpm build
pnpm start
```

`pnpm start` 在前台运行构建好的服务。要调试源码，先停止前台服务，再运行 `pnpm dev`。开发页面位于 <http://localhost:5173>，Vite 会把 `/api` 请求转发到本机的 `8787` 端口。

```sh
pnpm typecheck
pnpm test
node tests/daemon/lifecycle.mjs         # 先运行 pnpm build
pnpm exec playwright install chromium   # 首次运行浏览器测试前安装
pnpm test:e2e
```

本项目采用 [MIT 许可证](LICENSE)。
