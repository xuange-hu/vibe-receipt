# vibe-receipt（中文快速入门）

**给你的 AI 编程助手开一张"小票"：它到底干了什么？**

AI 助手说"测试全部通过"——真的跑过测试吗？说"已提交并推送"——命令记录在哪里？`vibe-receipt` 读取本机的 Claude Code / Codex 会话记录（JSONL），生成一份逐项可核对的小票，并把"测试通过 / 已提交 / 改了某文件"等结论和会话记录、Git 工作区逐一比对。

零依赖、无钩子、无需配置、不联网。需要 Node.js 18+（Git 可选）。

![vibe-receipt 为内置演示会话生成的 HTML 小票](docs/screenshot.jpg)

## 三步体验

```bash
git clone https://github.com/xuange-hu/vibe-receipt.git
cd vibe-receipt

# 1. 运行内置演示（合成数据，已明确标注）
node bin/vibe-receipt.js --demo           # Claude Code 会话 → FLAGGED
node bin/vibe-receipt.js --demo codex     # Codex 会话 → VERIFIED

# 2. 生成可直接打开的单文件 HTML 小票
node bin/vibe-receipt.js --demo --format html --out demo.html
node bin/vibe-receipt.js --demo codex --format html --out demo-codex.html

# 3. 让命令全局可用
npm link
```

![vibe-receipt 演示：终端小票、HTML 小票与 Codex 演示](docs/demo.gif)

*17 秒演示 GIF，画面来自真实的 `--demo` 输出、生成的 HTML 小票与 `--demo codex`（仅合成数据，不含真实路径、用户名或 prompt）。*

分析真实会话：

```bash
vibe-receipt                                  # 自动找当前目录最近的会话
vibe-receipt --list                           # 列出最近的 Claude Code / Codex 会话
vibe-receipt ~/.claude/projects/-home-me-app/xxxx.jsonl
vibe-receipt --format html --out receipt.html # 可分享的单文件报告
vibe-receipt --format html --share --out share.html  # 分享版：隐藏用户名、绝对路径、prompt 原文
vibe-receipt --format md                      # 贴到 PR 里的 Markdown
vibe-receipt --fail-on review                 # 有需要人工确认的问题时退出码为 2
```

`--open` 仅对 `--format html` 生效：Windows 通过 `explorer.exe` 直接传参打开（不经过 `cmd.exe`，路径中的空格、`&` 不会被当成 shell 语法；已在 Windows 11 实测含空格与 `&` 的路径）；macOS 调用 `open`；Linux 调用 `xdg-open`（缺失时会打印文件路径供手动打开）。打开失败不会影响小票写入与退出码。

## 它会检查什么

- 声称测试通过，但整个会话没跑过测试命令（高）
- 声称测试通过，但最后一次测试实际失败（高）
- 测试通过后又改了文件，最终状态未经验证（中）
- 声称已 commit / push / 建 PR，但没有对应命令或命令失败（中/高）；按动作分别核对：push 需要 `git push`、commit 需要 `git commit`、PR 需要 `gh pr create`
- 助手承认仍有失败 / 未能修复，且之后没有通过的验证命令（中）；之后有测试/lint/构建通过则视为已解决
- 声称改了某个文件，但没有任何编辑/写入工具调用碰过它（中）
- 危险命令：强推、`git reset --hard`、递归删除、`curl | sh`、`sudo`、`DROP TABLE` 等
- 向项目目录之外写入文件（高）
- 会话里出现疑似密钥（`sk-…`、`ghp_…`、`AKIA…`、私钥等）——会在所有输出中脱敏
- 修改文件后没有任何测试 / lint / 类型检查 / 构建命令（中）
- Git 工作区交叉核对：磁盘上被改动的文件与会话里操作过的文件合并展示，并提示"会话没碰过但磁盘有改动"的文件

最终结论分三档：`VERIFIED`（未发现中/高危问题）、`REVIEW`（有中危问题）、`FLAGGED`（有高危问题），并给出一个启发式的证据分（不是科学指标）。

## 支持范围与重要限制

- **仅限本地**：只读取本地会话文件和只读 Git 命令，不发任何网络请求；HTML 报告无脚本、无外部资源，带严格 CSP，所有文本做 HTML 转义。
- **分享版（`--share`）**：用户名、家目录、绝对路径、邮箱与密钥替换为占位符（`<project>`、`<path>/file.js`、`<home>`、`<user>`、`<email>`）；prompt 原文与会话标题默认隐藏，加 `--include-prompts` 可保留（路径与用户名仍脱敏）；相对路径（如 `src/cart.js`）保持不变。分享版会为脱敏后的副本重新计算密封值，因此与私有原件的摘要不同。它是一层安全网而非绝对保证，发布前请先读一遍输出。
- **Claude Code**：`~/.claude/projects/<编码后的项目路径>/<会话>.jsonl`
- **Codex CLI**：`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`；Codex 桌面端可能加密工具参数，这类调用会被计数并标注为"无法检查输入"
- **这是启发式证据，不是正确性证明**：结论识别基于中英文句式规则，可能漏判或误判；测试结果根据工具返回的错误标记与常见失败模式推断；只能看到记录里的直接工具调用；Git 状态反映的是"现在"而不是会话结束时。
- **尚未支持**：Cursor、Windsurf、Aider、OpenCode 等格式（当前 OpenCode 使用 SQLite 存储会话，尚无零依赖读取方案，不猜测实现）；尚未发布到 npm（请使用 clone + `npm link`）。

两个已提交的渲染示例：[`examples/demo-receipt.html`](examples/demo-receipt.html)（Claude Code，FLAGGED）与 [`examples/demo-codex-receipt.html`](examples/demo-codex-receipt.html)（Codex，VERIFIED）。

完整说明、对比表和开发方式见 [README.md](README.md)。

## 性能

转录文件采用 1 MB 固定缓冲流式逐行读取（`src/parse/stream.js`），不再把整个文件读成一个字符串；单行超过 32 MB 会跳过并给出解析警告，文件仍保留 256 MB 上限。解析后的工具输出会保留在内存中参与分析，因此内存随会话内容增长。`npm run bench` 会在临时目录生成合成数据并测量两条路径（本机 Windows 11 / Node 24.18 / Ryzen 9 7945HX 实测：60.1 MB 转录解析 460 ms、约 131 MB/s；2000 个会话目录 `listSessions(limit=20)` 58 ms，最近项目的自动发现 35 ms，最坏情况 2.8 s）。

## 测试

```bash
node --test   # 67 个测试（其中 1 个仅 POSIX，在 Windows 跳过），零依赖
npm run bench # 合成 60 MB 转录 + 2000 会话目录基准
```

## 许可证

[MIT](LICENSE) © 2026 xuange-hu
