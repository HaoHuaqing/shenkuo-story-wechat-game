const {
  SCREEN_WIDTH,
  SCREEN_HEIGHT,
  SAFE_AREA_TOP,
  SAFE_AREA_BOTTOM,
} = require('./render');

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function drawRoundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

class Main {
  constructor() {
    this.canvas = GameGlobal.canvas || wx.createCanvas();
    GameGlobal.canvas = this.canvas;

    this.canvas.width = this.canvas.width || SCREEN_WIDTH;
    this.canvas.height = this.canvas.height || SCREEN_HEIGHT;

    this.ctx = this.canvas.getContext('2d');

    this.story = null;
    this.sceneMap = new Map();
    this.chapterStartMap = new Map();
    this.storyStartSceneId = '';

    this.currentScene = null;
    this.currentPage = 0;
    this.pageLines = [];
    this.pageCount = 1;
    this.linesPerPage = 1;
    this.hitRegions = [];

    this.totalChoicesPicked = 0;
    this.visitedEndings = new Set();
    this.lastChoiceCheckpoint = null;
    this.failureRestartCheckpoint = null;

    this.handleTouch = this.handleTouch.bind(this);
    wx.onTouchStart(this.handleTouch);

    this.bootstrap();
  }

  bootstrap() {
    try {
      this.loadStoryData();
      this.startGame();
    } catch (error) {
      console.error('Failed to bootstrap story game:', error);
      this.currentScene = this.createFallbackScene('剧情数据加载失败，请确认 data/shenkuo_story_data.json 可访问。');
      this.preparePagination();
      this.render();
    }
  }

  loadStoryData() {
    const fs = wx.getFileSystemManager();
    const dataPaths = ['data/shenkuo_story_data.json', '/data/shenkuo_story_data.json'];

    let raw = '';
    let loaded = false;

    dataPaths.some((path) => {
      try {
        raw = fs.readFileSync(path, 'utf8');
        loaded = true;
        return true;
      } catch (error) {
        return false;
      }
    });

    if (!loaded) {
      throw new Error('Story JSON not found in data/shenkuo_story_data.json');
    }

    const parsed = JSON.parse(String(raw).replace(/^\uFEFF/, ''));

    if (!parsed || !Array.isArray(parsed.chapters) || !parsed.chapters.length) {
      throw new Error('Invalid story schema: chapters is required');
    }

    this.story = parsed;

    parsed.chapters.forEach((chapter) => {
      if (!chapter || !Array.isArray(chapter.scenes) || !chapter.scenes.length) {
        return;
      }

      const chapterStartSceneId = chapter.scenes[0].id;
      const chapterId = String(chapter.id);

      this.chapterStartMap.set(chapterId, chapterStartSceneId);
      this.chapterStartMap.set(`CHAPTER_${chapterId}`, chapterStartSceneId);

      chapter.scenes.forEach((scene) => {
        if (!scene || !scene.id) {
          return;
        }

        this.sceneMap.set(scene.id, {
          ...scene,
          chapterId,
          chapterTitle: chapter.title || '',
        });
      });
    });

    const firstChapter = parsed.chapters[0];
    this.storyStartSceneId = firstChapter && firstChapter.scenes && firstChapter.scenes[0]
      ? firstChapter.scenes[0].id
      : '';

    if (!this.storyStartSceneId || !this.sceneMap.has(this.storyStartSceneId)) {
      throw new Error('Cannot resolve initial story scene');
    }
  }

  createFallbackScene(message) {
    return {
      id: 'FALLBACK',
      chapterId: 'SYSTEM',
      chapterTitle: '系统提示',
      text: message,
      choices: [
        {
          id: 'restart',
          text: '重试加载剧情',
          next_scene: this.storyStartSceneId || 'CHAPTER_1',
        },
      ],
    };
  }

  resolveSceneId(rawTarget) {
    if (!rawTarget) {
      return '';
    }

    const normalized = String(rawTarget);

    if (this.sceneMap.has(normalized)) {
      return normalized;
    }

    if (this.chapterStartMap.has(normalized)) {
      return this.chapterStartMap.get(normalized);
    }

    const withoutWrongSuffix = normalized.replace(/_wrong$/i, '');
    if (withoutWrongSuffix !== normalized && this.sceneMap.has(withoutWrongSuffix)) {
      return withoutWrongSuffix;
    }

    const chapterMatch = /^CHAPTER_(.+)$/i.exec(normalized);
    if (chapterMatch && this.chapterStartMap.has(chapterMatch[1])) {
      return this.chapterStartMap.get(chapterMatch[1]);
    }

    return '';
  }

  startGame() {
    this.totalChoicesPicked = 0;
    this.visitedEndings.clear();
    this.lastChoiceCheckpoint = null;
    this.failureRestartCheckpoint = null;
    this.goToScene(this.storyStartSceneId);
  }

  isFailureEnding(scene) {
    return !!scene && (scene.ending_type === 'absurd' || scene.ending_type === 'bad');
  }

  goToScene(targetSceneId, options = {}) {
    const { pageMode = 'start' } = options;
    const resolvedSceneId = this.resolveSceneId(targetSceneId);

    if (!resolvedSceneId || !this.sceneMap.has(resolvedSceneId)) {
      this.currentScene = this.createFallbackScene(`无法跳转到场景：${targetSceneId}`);
      this.currentPage = 0;
      this.preparePagination();
      this.render();
      return;
    }

    this.currentScene = this.sceneMap.get(resolvedSceneId);

    if (this.currentScene.ending_type) {
      this.visitedEndings.add(this.currentScene.id);
    }

    if (this.isFailureEnding(this.currentScene) && this.lastChoiceCheckpoint) {
      this.failureRestartCheckpoint = { ...this.lastChoiceCheckpoint };
    } else if (!this.isFailureEnding(this.currentScene)) {
      this.failureRestartCheckpoint = null;
    }

    this.currentPage = 0;
    this.preparePagination();

    if (pageMode === 'choice') {
      this.currentPage = this.pageCount - 1;
    }

    this.render();
  }

  getLayout() {
    const width = this.canvas.width;
    const height = this.canvas.height;

    const sidePadding = Math.max(14, Math.round(width * 0.04));
    const panelRadius = 14;

    const safeTopInset = clamp(SAFE_AREA_TOP || 0, 0, 96);
    const safeBottomInset = clamp(SAFE_AREA_BOTTOM || 0, 0, 48);
    const topInset = safeTopInset > 0 ? safeTopInset + 6 : 0;
    const bottomInset = safeBottomInset > 0 ? safeBottomInset + 4 : 0;

    const contentTop = sidePadding + topInset;
    const contentBottom = sidePadding + bottomInset;
    const usableHeight = height - contentTop - contentBottom;

    const headerHeight = Math.max(88, Math.round(usableHeight * 0.14));
    let optionPanelHeight = Math.max(186, Math.round(usableHeight * 0.34));

    let textPanelHeight = usableHeight - headerHeight - optionPanelHeight - sidePadding * 2;
    if (textPanelHeight < 170) {
      const delta = 170 - textPanelHeight;
      optionPanelHeight = Math.max(150, optionPanelHeight - delta);
      textPanelHeight = usableHeight - headerHeight - optionPanelHeight - sidePadding * 2;
    }

    const headerRect = {
      x: sidePadding,
      y: contentTop,
      width: width - sidePadding * 2,
      height: headerHeight,
    };

    const textRect = {
      x: sidePadding,
      y: headerRect.y + headerRect.height + sidePadding,
      width: width - sidePadding * 2,
      height: textPanelHeight,
    };

    const optionRect = {
      x: sidePadding,
      y: textRect.y + textRect.height + sidePadding,
      width: width - sidePadding * 2,
      height: height - (textRect.y + textRect.height + sidePadding) - contentBottom,
    };

    const panelPadding = Math.max(12, Math.round(width * 0.032));
    const textFontSize = clamp(Math.round(width * 0.045), 16, 22);
    const textLineHeight = clamp(Math.round(textFontSize * 1.5), 24, 34);

    return {
      width,
      height,
      sidePadding,
      panelRadius,
      panelPadding,
      headerRect,
      textRect,
      optionRect,
      textFontSize,
      textLineHeight,
      headerTitleSize: clamp(Math.round(width * 0.055), 20, 30),
      headerMetaSize: clamp(Math.round(width * 0.032), 12, 16),
      buttonFontSize: clamp(Math.round(width * 0.041), 15, 20),
      buttonGap: 12,
    };
  }

  preparePagination() {
    if (!this.currentScene) {
      return;
    }

    const layout = this.getLayout();
    const contentWidth = layout.textRect.width - layout.panelPadding * 2;

    this.ctx.font = `${layout.textFontSize}px sans-serif`;

    const text = this.currentScene.text || '该场景暂无文本内容。';
    const lines = this.wrapTextToLines(text, contentWidth);

    const availableTextHeight = layout.textRect.height - layout.panelPadding * 2 - 24;
    this.linesPerPage = Math.max(3, Math.floor(availableTextHeight / layout.textLineHeight));

    this.pageLines = lines;
    this.pageCount = Math.max(1, Math.ceil(lines.length / this.linesPerPage));
    this.currentPage = clamp(this.currentPage, 0, this.pageCount - 1);
  }

  wrapTextToLines(text, maxWidth) {
    const lines = [];
    const paragraphs = String(text).split('\n');

    paragraphs.forEach((paragraph) => {
      if (!paragraph) {
        lines.push('');
        return;
      }

      let line = '';
      for (const char of paragraph) {
        const candidate = line + char;
        if (this.ctx.measureText(candidate).width <= maxWidth) {
          line = candidate;
        } else {
          if (line) {
            lines.push(line);
          }
          line = char;
        }
      }

      if (line) {
        lines.push(line);
      }
    });

    return lines.length ? lines : [''];
  }

  truncateLine(text, maxWidth) {
    if (this.ctx.measureText(text).width <= maxWidth) {
      return text;
    }

    const ellipsis = '...';
    let output = text;
    while (output.length > 0 && this.ctx.measureText(`${output}${ellipsis}`).width > maxWidth) {
      output = output.slice(0, -1);
    }

    return `${output}${ellipsis}`;
  }

  getActiveButtons() {
    if (!this.currentScene) {
      return [];
    }

    if (this.currentPage < this.pageCount - 1) {
      const buttons = [];

      if (this.currentPage > 0) {
        buttons.push({
          text: '上一页',
          action: { type: 'prev_page' },
          primary: false,
        });
      }

      buttons.push({
        text: '继续阅读',
        action: { type: 'next_page' },
        primary: true,
      });

      return buttons;
    }

    if (Array.isArray(this.currentScene.choices) && this.currentScene.choices.length) {
      return this.currentScene.choices.map((choice) => ({
        text: choice.text,
        action: {
          type: 'choose',
          choice,
        },
        primary: false,
      }));
    }

    const shouldRestartToLastChoice = this.isFailureEnding(this.currentScene)
      && this.failureRestartCheckpoint
      && this.failureRestartCheckpoint.sceneId;

    return [
      {
        text: '重新开始',
        action: {
          type: shouldRestartToLastChoice ? 'restart_latest' : 'restart',
        },
        primary: true,
      },
    ];
  }

  handleTouch(event) {
    const touch = (event.touches && event.touches[0])
      || (event.changedTouches && event.changedTouches[0]);

    if (!touch) {
      return;
    }

    const x = touch.clientX;
    const y = touch.clientY;

    const hit = this.hitRegions.find((region) => (
      x >= region.x
      && x <= region.x + region.width
      && y >= region.y
      && y <= region.y + region.height
    ));

    if (!hit) {
      return;
    }

    this.handleAction(hit.action);
  }

  handleAction(action) {
    if (!action) {
      return;
    }

    if (action.type === 'next_page') {
      this.currentPage = clamp(this.currentPage + 1, 0, this.pageCount - 1);
      this.render();
      return;
    }

    if (action.type === 'prev_page') {
      this.currentPage = clamp(this.currentPage - 1, 0, this.pageCount - 1);
      this.render();
      return;
    }

    if (action.type === 'restart') {
      this.startGame();
      return;
    }

    if (action.type === 'restart_latest') {
      if (this.failureRestartCheckpoint && this.failureRestartCheckpoint.sceneId) {
        this.goToScene(this.failureRestartCheckpoint.sceneId, { pageMode: 'choice' });
      } else {
        this.startGame();
      }
      return;
    }

    if (action.type === 'choose' && action.choice) {
      this.totalChoicesPicked += 1;
      this.lastChoiceCheckpoint = { sceneId: this.currentScene.id };
      this.goToScene(action.choice.next_scene);
    }
  }

  drawBackground(layout) {
    const { ctx } = this;

    const gradient = ctx.createLinearGradient(0, 0, 0, layout.height);
    gradient.addColorStop(0, '#f4efe4');
    gradient.addColorStop(1, '#e4d6be');

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, layout.width, layout.height);

    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.fillStyle = '#7e6242';
    ctx.beginPath();
    ctx.arc(layout.width * 0.83, layout.height * 0.18, 68, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(layout.width * 0.12, layout.height * 0.86, 92, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawHeader(layout) {
    const { ctx } = this;
    const { headerRect } = layout;

    ctx.save();
    drawRoundedRect(ctx, headerRect.x, headerRect.y, headerRect.width, headerRect.height, layout.panelRadius);
    ctx.fillStyle = '#fffaf2';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#d5c7b0';
    ctx.stroke();

    const title = this.story ? this.story.title : '剧情游戏';
    const chapterText = this.currentScene
      ? `章节 ${this.currentScene.chapterId} · ${this.currentScene.chapterTitle || '未命名章节'}`
      : '章节信息加载中';
    const stats = `已选 ${this.totalChoicesPicked} 次 · 已见结局 ${this.visitedEndings.size}`;

    ctx.fillStyle = '#2f261b';
    ctx.font = `bold ${layout.headerTitleSize}px sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(title, headerRect.x + layout.panelPadding, headerRect.y + layout.panelPadding);

    ctx.fillStyle = '#705a3f';
    ctx.font = `${layout.headerMetaSize}px sans-serif`;
    ctx.fillText(chapterText, headerRect.x + layout.panelPadding, headerRect.y + layout.panelPadding + layout.headerTitleSize + 8);
    ctx.fillText(stats, headerRect.x + layout.panelPadding, headerRect.y + headerRect.height - layout.panelPadding - layout.headerMetaSize);

    ctx.restore();
  }

  drawTextPanel(layout) {
    const { ctx } = this;
    const { textRect } = layout;

    ctx.save();
    drawRoundedRect(ctx, textRect.x, textRect.y, textRect.width, textRect.height, layout.panelRadius);
    ctx.fillStyle = '#fffdf8';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#dccfba';
    ctx.stroke();

    ctx.fillStyle = '#2b2014';
    ctx.font = `${layout.textFontSize}px sans-serif`;
    ctx.textBaseline = 'top';

    const startLine = this.currentPage * this.linesPerPage;
    const endLine = Math.min(startLine + this.linesPerPage, this.pageLines.length);

    let drawY = textRect.y + layout.panelPadding;
    for (let i = startLine; i < endLine; i += 1) {
      const line = this.pageLines[i];
      ctx.fillText(line, textRect.x + layout.panelPadding, drawY);
      drawY += layout.textLineHeight;
    }

    ctx.font = `${Math.max(12, layout.headerMetaSize)}px sans-serif`;
    ctx.fillStyle = '#8d7554';
    ctx.textAlign = 'right';
    ctx.fillText(
      `第 ${this.currentPage + 1} / ${this.pageCount} 页`,
      textRect.x + textRect.width - layout.panelPadding,
      textRect.y + textRect.height - layout.panelPadding - 2,
    );
    ctx.textAlign = 'left';

    ctx.restore();
  }

  drawButton(layout, x, y, width, height, label, primary, action) {
    const { ctx } = this;

    ctx.save();
    drawRoundedRect(ctx, x, y, width, height, 10);
    ctx.fillStyle = primary ? '#6b5134' : '#f6efe2';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = primary ? '#5b432a' : '#ccb999';
    ctx.stroke();

    const innerWidth = width - 22;
    ctx.font = `${layout.buttonFontSize}px sans-serif`;

    const rawLines = this.wrapTextToLines(label, innerWidth);
    let lines = rawLines;
    if (rawLines.length > 2) {
      const rest = rawLines.slice(1).join('');
      lines = [rawLines[0], this.truncateLine(`${rest}...`, innerWidth)];
    }

    ctx.fillStyle = primary ? '#fff8ec' : '#3d2f1d';
    ctx.textBaseline = 'middle';

    const lineHeight = Math.max(20, layout.buttonFontSize + 4);
    const totalTextHeight = lines.length * lineHeight;
    let textY = y + height / 2 - totalTextHeight / 2 + lineHeight / 2;

    lines.forEach((line) => {
      ctx.fillText(line, x + 12, textY);
      textY += lineHeight;
    });

    ctx.restore();

    this.hitRegions.push({
      x,
      y,
      width,
      height,
      action,
    });
  }

  drawOptionsPanel(layout) {
    const { ctx } = this;
    const { optionRect } = layout;

    ctx.save();
    drawRoundedRect(ctx, optionRect.x, optionRect.y, optionRect.width, optionRect.height, layout.panelRadius);
    ctx.fillStyle = '#fffaf2';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#d5c7b0';
    ctx.stroke();

    ctx.fillStyle = '#7a5f3f';
    ctx.font = `${layout.headerMetaSize}px sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText('请选择下一步行动', optionRect.x + layout.panelPadding, optionRect.y + layout.panelPadding - 2);

    const buttons = this.getActiveButtons();
    const buttonTop = optionRect.y + layout.panelPadding + layout.headerMetaSize + 8;
    const availableHeight = optionRect.height - (buttonTop - optionRect.y) - layout.panelPadding;

    const count = Math.max(1, buttons.length);
    let buttonGap = layout.buttonGap;
    let buttonHeight = Math.floor((availableHeight - buttonGap * (count - 1)) / count);

    // Keep buttons readable while ensuring they never overflow the option panel.
    buttonHeight = clamp(buttonHeight, 30, 72);

    while (buttonHeight * count + buttonGap * (count - 1) > availableHeight && buttonHeight > 24) {
      buttonHeight -= 1;
    }

    while (buttonHeight * count + buttonGap * (count - 1) > availableHeight && buttonGap > 4) {
      buttonGap -= 1;
    }

    const blockHeight = buttonHeight * count + buttonGap * (count - 1);
    const startY = buttonTop + Math.max(0, Math.floor((availableHeight - blockHeight) / 2));

    buttons.forEach((button, index) => {
      const x = optionRect.x + layout.panelPadding;
      const y = startY + index * (buttonHeight + buttonGap);
      const width = optionRect.width - layout.panelPadding * 2;

      this.drawButton(layout, x, y, width, buttonHeight, button.text, button.primary, button.action);
    });

    ctx.restore();
  }

  render() {
    if (!this.currentScene) {
      return;
    }

    const layout = this.getLayout();
    this.hitRegions = [];

    this.drawBackground(layout);
    this.drawHeader(layout);
    this.drawTextPanel(layout);
    this.drawOptionsPanel(layout);
  }
}

module.exports = Main;
