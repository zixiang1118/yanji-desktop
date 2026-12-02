# 研迹内置的 DeepSeek Harness

研迹从 DeepSeek 发布到 npm 的生产包构建此运行时。上游版本为 [dsh-v0.2.3-alpha.2](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.3-alpha.2)，对应 Git 提交 `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`。可在 [上游架构说明](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.3-alpha.2/docs/architecture.zh.md) 查阅各插件职责。

`entry.mjs` 选择 Cordis、AgentLoop、Agent、Session、SessionProjection、SystemPrompt、LLM、Tools 和 NativeToolExecutor。桌面任务进程直接加载 `runtime.mjs`，可在离线 Windows 设备启动。使用在线模型仍需联网。版本和完整性摘要记录在 `build-lock.json`，实际打包组件的许可声明见 `THIRD-PARTY-NOTICES.txt`。

每次网页会话发起一轮任务，研迹创建独立的 Cordis 上下文，将该会话的历史及模型选择交给适配器，随后由官方 AgentLoop 驱动模型与工具交互。宿主负责选目录、文件操作、向模型披露和写入审批。此配置只挂载研迹的七个文件工具。插件范围见 `entry.mjs`，会话适配见上一级的 `agent.mjs`。

## 重建

在独立的临时目录中，将 `build-manifest.json` 复制为 `package.json`，将 `build-lock.json` 复制为 `package-lock.json`，然后执行 `npm ci --ignore-scripts --no-audit --no-fund`。首次取包需要联网。回到源码根目录，运行以下命令。

```powershell
node desktop/vendor-harness/build.mjs '临时目录的绝对路径'
node --test desktop/agent.test.mjs
```

构建脚本会将 `dsh-llm` 中基于包目录发现版本号的表达式替换为锁定版本。重建会写出离线运行时和许可声明。
