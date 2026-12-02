const SHARE_TITLE = "PsyPrac 词汇助手｜AP Psychology 记忆卡片";
const SHARE_PATH = "/pages/cards/index";
const SHARE_IMAGE = "/assets/brand/share-cover.png";

function enable() {
  if (typeof wx.showShareMenu !== "function") return;
  wx.showShareMenu({
    withShareTicket: true,
    menus: ["shareAppMessage", "shareTimeline"],
    fail: () => {},
  });
}

function appMessage() {
  return {
    title: SHARE_TITLE,
    path: SHARE_PATH,
    imageUrl: SHARE_IMAGE,
  };
}

function timeline() {
  return {
    title: SHARE_TITLE,
    query: "",
    imageUrl: SHARE_IMAGE,
  };
}

module.exports = {
  enable,
  appMessage,
  timeline,
};
