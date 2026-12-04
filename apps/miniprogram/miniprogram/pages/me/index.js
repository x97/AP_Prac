const api = require("../../services/api");
const share = require("../../services/share");
const { OFFICIAL_ACCOUNT_ID } = require("../../config");

const FULL_VERSION_URL = "https://www.psyprac.com";

Page({
  data: {
    loggedIn: false,
    nickname: "",
    heroSub: "AP Psychology 记忆卡片",
    streakDays: 0,
    vocabularyLabel: "—",
    myCardsLabel: "—",
    notesLabel: "—",
    syncLabel: "—",
    emailLabel: "未绑定",
    aboutOpen: false,
    fullVersionOpen: false,
    aboutStats: [
      { value: "5", label: "Units" },
      { value: "45", label: "Topics" },
      { value: "3,000+", label: "题目" },
      { value: "12", label: "套卷" },
    ],
    aboutFeatures: [
      {
        index: "01",
        title: "按 Unit 练习",
        desc: "按 CED 的 Unit / Topic 拆开练，做完即时判分，解析和本题概念同步显示。",
      },
      {
        index: "02",
        title: "真题与模拟",
        desc: "12 套真题与模拟，支持 MCQ、FRQ 和混合模式，考前练节奏。",
      },
      {
        index: "03",
        title: "错题自动回炉",
        desc: "答错自动进入错题本，连续答对两次才算真正掌握。",
      },
      {
        index: "04",
        title: "卡片反复记",
        desc: "按概念权重出卡，根据复习间隔安排下次出现时间。",
      },
      {
        index: "05",
        title: "知识图谱",
        desc: "Unit 结构 → 章节思维导图 → 概念定义、教材关系与真题易混。",
      },
      {
        index: "06",
        title: "学习日历",
        desc: "把计划拆到每一天，完成的题会推进下一项，逾期任务醒目标记。",
      },
    ],
  },

  onShow() {
    share.enable();
    if (typeof this.getTabBar === "function" && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
    const signedIn = api.hasToken();
    this.setData({
      loggedIn: signedIn,
      syncLabel: signedIn ? "已开启" : "体验模式",
    });
    if (!signedIn) {
      this.setData({
        nickname: "",
        heroSub: "AP Psychology 记忆卡片",
        streakDays: 0,
        emailLabel: "未绑定",
        vocabularyLabel: "—",
        myCardsLabel: "—",
        notesLabel: "—",
      });
      return;
    }
    this.loadProfile();
    this.loadActivity();
    this.loadVocabularyCount();
    this.loadMyCardsCount();
    this.loadNotesCount();
  },

  loadActivity() {
    if (!api.hasToken()) return;
    api.getFlashcardActivity().then(
      (data) => {
        const streak =
          data && data.flashcard_streak_days != null
            ? data.flashcard_streak_days
            : data && data.streak_days;
        this.setData({ streakDays: Number(streak || 0) });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
        }
      },
    );
  },

  loadProfile() {
    if (!api.hasToken()) return;
    const stored = getApp().globalData.user;
    if (stored) this.applyUser(stored);
    api.getMe().then(
      (res) => this.applyUser((res && res.user) || null),
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
        }
      },
    );
  },

  applyUser(user) {
    if (!user) return;
    const nickname = String(user.nickname || "").trim();
    const maskedEmail = String(user.email_masked || "").trim();
    this.setData({
      nickname,
      heroSub: maskedEmail || "微信账号",
      emailLabel: maskedEmail || "未绑定",
    });
  },

  onCalendar() {
    if (!api.hasToken()) {
      this.onLogin();
      return;
    }
    wx.navigateTo({ url: "/pages/calendar/index" });
  },

  isDevtools() {
    try {
      const info = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync();
      return info && info.platform === "devtools";
    } catch (e) {
      return false;
    }
  },

  onOfficialAccount() {
    if (typeof wx.openOfficialAccountProfile !== "function") {
      if (this.isDevtools()) {
        wx.showToast({ title: "开发者工具不支持跳转公众号", icon: "none" });
        return;
      }
      this.copyOfficialAccount();
      return;
    }
    try {
      wx.openOfficialAccountProfile({
        username: OFFICIAL_ACCOUNT_ID,
        fail: (err) => {
          console.warn("openOfficialAccountProfile failed", err);
          if (this.isDevtools()) {
            wx.showToast({ title: "开发者工具不支持跳转公众号", icon: "none" });
            return;
          }
          this.copyOfficialAccount();
        },
      });
    } catch (err) {
      console.warn("openOfficialAccountProfile threw", err);
      this.copyOfficialAccount();
    }
  },

  copyOfficialAccount() {
    wx.showModal({
      title: "关注公众号",
      content: `公众号 ID：${OFFICIAL_ACCOUNT_ID}\n\n复制后可在微信搜索并关注。`,
      confirmText: "复制 ID",
      cancelText: "取消",
      success: (res) => {
        if (!res.confirm) return;
        wx.setClipboardData({
          data: OFFICIAL_ACCOUNT_ID,
          success: () => {
            wx.showToast({ title: "公众号 ID 已复制", icon: "none" });
          },
        });
      },
    });
  },

  onBindEmail() {
    wx.navigateTo({ url: "/pages/bind-email/index" });
  },

  loadVocabularyCount() {
    if (!api.hasToken()) {
      this.setData({ vocabularyLabel: "—" });
      return;
    }
    this.setData({ vocabularyLabel: "…" });
    api.getVocabulary("all", 1, 0).then(
      (data) => {
        const total = Number(data.total || 0);
        this.setData({ vocabularyLabel: `${total} 张` });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        this.setData({ vocabularyLabel: "—" });
      },
    );
  },

  onVocabulary() {
    wx.navigateTo({ url: "/pages/vocabulary/index" });
  },

  loadMyCardsCount() {
    if (!api.hasToken()) {
      this.setData({ myCardsLabel: "—" });
      return;
    }
    this.setData({ myCardsLabel: "…" });
    api.getMyCards().then(
      (data) => {
        this.setData({ myCardsLabel: `${Number(data.total || 0)} 张` });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        this.setData({ myCardsLabel: "—" });
      },
    );
  },

  onMyCards() {
    wx.navigateTo({ url: "/pages/my-cards/index" });
  },

  loadNotesCount() {
    if (!api.hasToken()) {
      this.setData({ notesLabel: "—" });
      return;
    }
    this.setData({ notesLabel: "…" });
    api.getNoteCounts().then(
      (data) => {
        this.setData({ notesLabel: `${Number(data.concept || 0)} 条` });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.reLaunch({ url: "/pages/login/index" });
          return;
        }
        this.setData({ notesLabel: "—" });
      },
    );
  },

  onNotes() {
    wx.navigateTo({ url: "/pages/notes/index" });
  },

  onAbout() {
    this.setData({ aboutOpen: true });
  },

  onCloseAbout() {
    this.setData({ aboutOpen: false });
  },

  onFullVersion() {
    this.setData({ fullVersionOpen: true });
  },

  onCloseFullVersion() {
    this.setData({ fullVersionOpen: false });
  },

  onCopyFullVersion() {
    wx.setClipboardData({
      data: FULL_VERSION_URL,
      success: () => {
        this.setData({ fullVersionOpen: false });
        wx.showToast({
          title: "链接已复制，请在浏览器打开",
          icon: "none",
        });
      },
    });
  },

  noop() {},

  onLogin() {
    wx.navigateTo({ url: "/pages/login/index" });
  },

  onLogout() {
    api.logout().then(() => {
      wx.reLaunch({ url: "/pages/cards/index" });
    });
  },

  onShareAppMessage() {
    return share.appMessage();
  },

  onShareTimeline() {
    return share.timeline();
  },
});
