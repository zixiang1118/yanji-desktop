# 论文工作台的专业写作 Skills

研迹对以下开源 Skills 做了按章节调用的浏览器适配。实际进入当前模型的规则位于 `public/writing-skills.js`；`upstream/` 保存用于复核和署名的原文快照，不会被自动执行或整份注入模型。

- 来源：[K-Dense-AI/scientific-agent-skills](https://github.com/K-Dense-AI/scientific-agent-skills)，旧仓库名为 `claude-scientific-skills`。
- 固定源码提交：`2d2065fb4520fa3f3f2bcf61cff26ec8b7eba4b5`（2026-11-09），本地适配与源码审阅日期为 2026-11-15。源码快照、文件哈希和写作规则保持该审阅版本。
- GitHub API 在 2026-11-17 返回 57,471 stars。这是整个仓库的关注数，不是单个 Skill 的评分或有效性证明。星数核验日期与源码审阅日期分开记录；更新星数不代表升级源码。
- `npx skills find scientific-writing` 在 2026-11-15 显示源仓库的 `scientific-writing` 约 2.7K 次安装；选择了原始维护仓库，未采用低安装量镜像。
- 许可证：MIT，Copyright (c) 2025 K-Dense Inc.；完整许可保存在 [upstream/LICENSE.md](upstream/LICENSE.md)。
- 文件来源、长度与 SHA-256 均记录在 [provenance.json](provenance.json)。`sourceReviewedAt` 为源码审阅日期，`starsCheckedAt` 为仓库星数核验日期；兼容字段 `checkedAt` 与后者一致。

| 章节 | 实际采用的 Skills | 本地适配重点 |
| --- | --- | --- |
| 引言 | scientific-writing、literature-review、citation-management | 背景到缺口的证据链、主题综合、来源与论断分开核对 |
| 方法 | scientific-writing、statistical-analysis、peer-review | 实际实施步骤、复现信息、方法与结果对应 |
| 结果 | scientific-writing、statistical-analysis、peer-review | 数值与分母、效应及不确定性、图表一致性 |
| 讨论 | scientific-writing、scientific-critical-thinking、literature-review、citation-management | 文献比较、替代解释、局限及推断边界 |
| 结论 | scientific-writing、scientific-critical-thinking、peer-review | 目标到结论的对应、适用边界、不引入新发现 |
| 摘要 | scientific-writing、peer-review | 目的方法结果结论的压缩、正文数值与结论一致性 |

## 适配范围

保留章节结构、证据追溯、方法复现、统计报告、论断边界和自查方法。仅对当前章节生效，遵循工作台规定的输入输出及资料范围。

不运行上游的 Python、命令行、统计、联网检索、图像或投稿工具；不加载上游示例数据，不要求额外的 API 密钥，不宣称完成了这些操作。没有真实分析输出时，统计报告 Skill 只帮助识别缺项和准确写作。

不把上游工具推广、安装步骤或自动插入软件论文引用的要求带入用户文稿。来源归属由本目录和工作台的 Skills 来源信息展示；用户论文引用只来自其选定研究材料和已确认依据。

正文修改、引用字段存在性检查和科学证据核实是不同任务。自动检查只用于提示；引用正确性和研究结论仍需结合实际来源核对。
