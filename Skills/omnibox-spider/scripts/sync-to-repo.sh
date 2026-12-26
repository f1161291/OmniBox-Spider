#!/usr/bin/env bash
# 把本地 omnibox-spider 技能目录自动同步到自己的 GitHub 仓库 f1161291/OmniBox-Spider-Skills。
# 用法：bash scripts/sync-to-repo.sh ["可选的 commit message"]
# 触发时机：每次修改完本技能目录（SKILL.md / references/ 等）后运行一次即可。
# 推送走 js.xiray.cc.cd 隧道（直连 GitHub 无凭据），凭据从主仓库 .git/config 提取。
set -uo pipefail

LOCAL_DIR="/workspace/.dsh/skills/omnibox-spider"
REPO_URL="https://js.xiray.cc.cd/https://github.com/f1161291/OmniBox-Spider-Skills.git"
CLONE_URL="https://github.com/f1161291/OmniBox-Spider-Skills.git"
WORK_DIR="/tmp/OmniBox-Spider-Skills-sync"
TOKEN="$(git -C /workspace/OmniBox-Spider config --get-regexp '^credential\.helper' 2>/dev/null | grep -oE 'ghp_[A-Za-z0-9]+' | head -1 || true)"

MSG="${1:-sync: 自动同步本地 omnibox-spider 技能 $(date +'%Y-%m-%d %H:%M')}"

# 每次强制重新 clone，避免本地残留状态导致不确定行为
rm -rf "$WORK_DIR"
if ! git clone "$CLONE_URL" "$WORK_DIR" >/dev/null 2>&1; then
  echo "[sync] clone 失败，退出。"; exit 1
fi
cd "$WORK_DIR" || exit 1
git config user.email "f1161291@users.noreply.github.com"
git config user.name "f1161291"
if [ -n "$TOKEN" ]; then
  git config credential.helper "!f(){ echo username=x-access-token; echo password=$TOKEN; }; f"
fi

# 用 tar 同步（本机无 rsync），排除 .git 与脚本自身
(cd "$LOCAL_DIR" && tar cf - --exclude='.git' --exclude='scripts/sync-to-repo.sh' .) | tar xf -
rm -f scripts/sync-to-repo.sh 2>/dev/null || true
rmdir scripts 2>/dev/null || true

if git diff --quiet && [ -z "$(git status --porcelain | grep '^??')" ]; then
  echo "[sync] 无变更，跳过推送。"
  exit 0
fi

git add -A
git commit -m "$MSG" >/dev/null || { echo "[sync] commit 失败"; exit 1; }
if git push "$REPO_URL" HEAD:main >/dev/null 2>&1; then
  echo "[sync] 已推送到 f1161291/OmniBox-Spider-Skills: $(git rev-parse --short HEAD) — $MSG"
else
  echo "[sync] push 失败（隧道/凭据问题），提交保留在本地 $WORK_DIR"
  exit 2
fi
