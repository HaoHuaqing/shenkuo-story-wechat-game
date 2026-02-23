const canvas = wx.createCanvas();
GameGlobal.canvas = canvas;

const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
const safeArea = windowInfo.safeArea || null;

const safeAreaTop = safeArea && typeof safeArea.top === 'number'
  ? safeArea.top
  : (typeof windowInfo.statusBarHeight === 'number' ? windowInfo.statusBarHeight : 0);

const safeAreaBottomInset = safeArea && typeof safeArea.bottom === 'number'
  ? Math.max(0, windowInfo.screenHeight - safeArea.bottom)
  : 0;

canvas.width = windowInfo.screenWidth;
canvas.height = windowInfo.screenHeight;

module.exports = {
  SCREEN_WIDTH: canvas.width,
  SCREEN_HEIGHT: canvas.height,
  SAFE_AREA_TOP: safeAreaTop,
  SAFE_AREA_BOTTOM: safeAreaBottomInset,
};
