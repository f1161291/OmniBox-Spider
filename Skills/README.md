# Skills 技能与经验库

本目录存放 **OmniBox 爬虫开发技能（Skill）与实战经验库**，方便在其它机器上写爬虫脚本时直接复用。

## 目录结构

```
Skills/
└── omnibox-spider/                  # OmniBox Spider Skill 完整目录
    ├── SKILL.md                     # 技能主文档（规范、写法、踩坑约束）
    ├── README.md                    # 技能说明
    ├── LICENSE
    ├── references/                  # 参考文档与实战经验库
    │   ├── lessons-learned.md       # ⭐ 实战经验库（#1 ~ #181+，站点适配/封面解密/线路/坑点记录）
    │   ├── omnibox-spider-lessons.md
    │   ├── sdk-api.md / javascript-sdk.md / python-sdk.md
    │   ├── environment-variables*.md / versioning.md / validation.md
    │   └── ...                      # CF 绕过、网盘、刮削、WordPress 等专题
    └── scripts/
        └── sync-to-repo.sh          # 原机本地同步到镜像仓库的脚本（硬编码 /workspace 路径，跨机需改路径）
```

## 在其它机器上使用

1. 拉取本仓库（含 `Skills/`）：
   ```bash
   git clone --depth=1 https://github.com/f1161291/OmniBox-Spider.git
   ```
2. 将技能目录放到 AI 编程助手的 skills 目录（任选你使用的工具）：
   - DSH / DeepSeek Harness：`<工作区>/.dsh/skills/omnibox-spider`
   - Claude Code：`<工作区>/.claude/skills/omnibox-spider` 或 `~/.claude/skills/omnibox-spider`
   - Hermes：`<工作区>/.hermes/skills/omnibox-spider`
   示例：
   ```bash
   mkdir -p .dsh/skills
   cp -r OmniBox-Spider/Skills/omnibox-spider .dsh/skills/omnibox-spider
   ```
3. 让 AI 按 `omnibox-spider` skill 写/改爬虫脚本；排查问题或做站点适配时优先查阅：
   - `SKILL.md`（规范约束）
   - `references/lessons-learned.md`（历史踩坑经验库，新经验按递增编号追加）

> 说明：主仓库 `影视/`、`短剧/` 等目录仍是爬虫脚本本体；`Skills/` 只是辅助写脚本的技能与经验库。
> 另一镜像仓库 `f1161291/OmniBox-Spider-Skills` 由 `scripts/sync-to-repo.sh` 维护，更新频率可能落后于主仓库这里的副本；本仓库 `Skills/` 下的副本已包含最新 `lessons-learned.md`。
