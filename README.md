# 我在北宋搞科研 - 微信小游戏 Demo

这是一个基于 `data/shenkuo_story_data.json` 的剧情分支文字冒险小游戏。

## 玩法

1. 阅读剧情文本。
2. 点击底部选项推进分支。
3. 不同选择会进入不同剧情线和结局。
4. 长文本会自动分页，使用 `继续阅读` 按钮翻页。

## 工程结构

```text
.
├─ data/
│  └─ shenkuo_story_data.json   # 剧情数据源
├─ js/
│  ├─ main.js                   # 剧情引擎 + UI 渲染 + 交互
│  └─ render.js                 # Canvas 初始化
├─ game.js                      # 小游戏入口
├─ game.json                    # 小游戏配置
├─ project.config.json
└─ project.private.config.json
```

## 说明

- 已删除飞机大战模板遗留资源（音频、图片、敌机/子弹逻辑等）。
- UI 采用“剧情区 + 选项区”分区布局，避免按钮遮挡文本。
- 若 `next_scene` 出现 `_wrong` 后缀且目标不存在，引擎会自动回退到同名主场景。
