const api = require("../../services/api");

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
const POSTER_WIDTH = 600;
const POSTER_HEIGHT = 840;
const POSTER_BAR_HEIGHT = 168;
const QR_SRC = "/assets/images/miniapp-qr.jpg";

function pad2(value) {
  return String(value).padStart(2, "0");
}

function parseDay(key) {
  const parts = String(key || "").split("-").map(Number);
  return { year: parts[0] || 0, month: parts[1] || 0, day: parts[2] || 0 };
}

function dayKey(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function monthKey(year, month) {
  return `${year}-${pad2(month)}`;
}

function addMonths(year, month, delta) {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

function addMonthKey(key, delta) {
  const parts = String(key).split("-").map(Number);
  const next = addMonths(parts[0], parts[1] || 1, delta);
  return monthKey(next.year, next.month);
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function mondayIndex(year, month, day) {
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

function localToday() {
  const now = new Date();
  return dayKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function buildMonth(year, month, dayMap, today) {
  const total = daysInMonth(year, month);
  const lead = mondayIndex(year, month, 1);
  const key = monthKey(year, month);
  const cells = [];
  let activeDays = 0;
  let blankIndex = 0;

  const pushBlank = () => {
    cells.push({ key: `${key}-blank-${blankIndex}`, blank: true });
    blankIndex += 1;
  };

  for (let i = 0; i < lead; i += 1) pushBlank();
  for (let day = 1; day <= total; day += 1) {
    const dateKey = dayKey(year, month, day);
    const stat = dayMap[dateKey];
    const active = Boolean(stat);
    if (active) activeDays += 1;
    cells.push({
      key: dateKey,
      blank: false,
      day,
      active,
      today: dateKey === today,
      future: dateKey > today,
    });
  }
  while (cells.length % 7 !== 0 || cells.length < 35) pushBlank();

  return {
    key,
    label: `${year}年${month}月`,
    year,
    month,
    cells,
    activeDays,
  };
}

function drawRoundRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

Page({
  data: {
    loading: true,
    error: "",
    streakDays: 0,
    bestStreak: 0,
    totalDays: 0,
    currentMonth: null,
    outgoingMonth: null,
    monthAnim: "",
    monthEnterClass: "",
    monthLeaveClass: "",
    weekdays: WEEKDAYS,
    savingPoster: false,
    todayLabel: "",
  },

  onLoad() {
    if (!api.hasToken()) {
      wx.redirectTo({ url: "/pages/login/index" });
      return;
    }
    this.preloadQr();
    this.loadActivity();
  },

  preloadQr() {
    wx.getImageInfo({
      src: QR_SRC,
      success: (res) => {
        this.qrPath = res.path;
      },
      fail: () => {},
    });
  },

  ensureQr(done) {
    if (this.qrPath) {
      done();
      return;
    }
    wx.getImageInfo({
      src: QR_SRC,
      success: (res) => {
        this.qrPath = res.path;
        done();
      },
      fail: () => done(),
    });
  },

  loadActivity() {
    if (!api.hasToken()) {
      wx.redirectTo({ url: "/pages/login/index" });
      return;
    }
    this.setData({ loading: true, error: "" });
    api.getFlashcardActivity().then(
      (data) => {
        const activity = data || {};
        this.activity = activity;
        this.dayMap = {};
        (activity.days || []).forEach((item) => {
          if (item && item.day && Number(item.reviews || 0) > 0) {
            this.dayMap[item.day] = item;
          }
        });

        this.todayKey = activity.today || localToday();
        const todayParts = parseDay(this.todayKey);
        this.currentKey = monthKey(todayParts.year, todayParts.month);
        this.monthCache = {};

        let earliest = this.currentKey;
        Object.keys(this.dayMap).forEach((key) => {
          const keyMonth = key.slice(0, 7);
          if (keyMonth < earliest) earliest = keyMonth;
        });
        const floor = addMonths(todayParts.year, todayParts.month, -11);
        const floorKey = monthKey(floor.year, floor.month);
        this.minKey = earliest < floorKey ? earliest : floorKey;
        const ceiling = addMonths(todayParts.year, todayParts.month, 12);
        this.maxKey = monthKey(ceiling.year, ceiling.month);

        const currentMonth = this.getMonth(this.currentKey);
        this.setData({
          loading: false,
          error: "",
          streakDays: Number(
            activity.flashcard_streak_days != null
              ? activity.flashcard_streak_days
              : activity.streak_days || 0
          ),
          bestStreak: Number(
            activity.flashcard_best_streak != null
              ? activity.flashcard_best_streak
              : activity.best_streak || 0
          ),
          totalDays: Number(
            activity.flashcard_total_days != null
              ? activity.flashcard_total_days
              : activity.total_days || 0
          ),
          currentMonth,
          outgoingMonth: null,
          monthAnim: "",
          monthEnterClass: "",
          monthLeaveClass: "",
          todayLabel: this.formatDayLabel(this.todayKey),
        });
      },
      (err) => {
        if (err && err.authRequired) {
          api.clearSession();
          wx.redirectTo({ url: "/pages/login/index" });
          return;
        }
        this.setData({
          loading: false,
          error: (err && err.message) || "打卡记录加载失败",
        });
      },
    );
  },

  getMonth(key) {
    if (!this.monthCache) this.monthCache = {};
    if (this.monthCache[key]) return this.monthCache[key];
    const parts = String(key).split("-").map(Number);
    const month = buildMonth(
      parts[0],
      parts[1],
      this.dayMap || {},
      this.todayKey || localToday(),
    );
    this.monthCache[key] = month;
    return month;
  },

  formatDayLabel(key) {
    const parts = parseDay(key);
    if (!parts.year) return "";
    return `${parts.year}年${parts.month}月${parts.day}日`;
  },

  onMonthTouchStart(event) {
    const touch = event.touches[0];
    if (!touch) return;
    this.touchStartX = touch.clientX;
    this.touchStartY = touch.clientY;
  },

  onMonthTouchEnd(event) {
    if (this.animating || this.data.loading) return;
    const touch = event.changedTouches[0];
    if (!touch || this.touchStartY == null) return;
    const dx = touch.clientX - this.touchStartX;
    const dy = touch.clientY - this.touchStartY;
    this.touchStartY = null;
    if (Math.abs(dy) < 45 || Math.abs(dy) <= Math.abs(dx)) return;
    // Swipe up -> next month; swipe down -> previous month.
    this.shiftMonth(dy < 0 ? 1 : -1);
  },

  onMonthTouchMove() {},

  shiftMonth(delta) {
    if (this.animating || !this.currentKey) return;
    const targetKey = addMonthKey(this.currentKey, delta);
    if (targetKey < this.minKey) {
      wx.showToast({ title: "没有更早的背单词记录了", icon: "none" });
      return;
    }
    if (targetKey > this.maxKey) {
      wx.showToast({ title: "已经是最新月份了", icon: "none" });
      return;
    }

    this.animating = true;
    const outgoingMonth = this.data.currentMonth;
    const targetMonth = this.getMonth(targetKey);
    this.currentKey = targetKey;
    this.setData({
      outgoingMonth,
      currentMonth: targetMonth,
      monthAnim: delta > 0 ? "next" : "prev",
      monthEnterClass: delta > 0 ? "enter-next" : "enter-prev",
      monthLeaveClass: delta > 0 ? "leave-next" : "leave-prev",
    });
    if (this.monthTimer) clearTimeout(this.monthTimer);
    this.monthTimer = setTimeout(() => {
      this.monthTimer = null;
      this.animating = false;
      this.setData({
        outgoingMonth: null,
        monthAnim: "",
        monthEnterClass: "",
        monthLeaveClass: "",
      });
    }, 300);
  },

  onRetry() {
    this.loadActivity();
  },

  onShareAppMessage() {
    const streak = Number(this.data.streakDays || 0);
    return {
      title: streak
        ? `我在 PsyPrac 连续背单词 ${streak} 天，一起背 AP Psychology 单词卡`
        : "一起用 PsyPrac 背 AP Psychology 单词卡",
      path: "/pages/cards/index",
    };
  },

  onShareTimeline() {
    const streak = Number(this.data.streakDays || 0);
    return {
      title: streak
        ? `PsyPrac 单词卡打卡 · 连续 ${streak} 天`
        : "PsyPrac 单词卡打卡",
    };
  },

  onSavePoster() {
    if (this.data.savingPoster || this.data.loading) return;
    if (!this.data.currentMonth) {
      wx.showToast({ title: "暂无打卡数据", icon: "none" });
      return;
    }
    this.setData({ savingPoster: true });
    wx.showLoading({ title: "正在生成海报", mask: true });
    this.ensureQr(() => {
      this.drawPoster(() => {
        wx.canvasToTempFilePath(
          {
            canvasId: "posterCanvas",
            x: 0,
            y: 0,
            width: POSTER_WIDTH,
            height: POSTER_HEIGHT,
            destWidth: POSTER_WIDTH * 2,
            destHeight: POSTER_HEIGHT * 2,
            success: (res) => this.writeNamedPoster(res.tempFilePath),
            fail: () => {
              wx.hideLoading();
              this.setData({ savingPoster: false });
              wx.showToast({ title: "海报生成失败，请重试", icon: "none" });
            },
          },
          this,
        );
      });
    });
  },

  writeNamedPoster(tempFilePath) {
    let user = null;
    try {
      const app = getApp();
      user = app && app.globalData && app.globalData.user;
    } catch (e) {
      user = null;
    }
    const userPart =
      String((user && user.id) || "member")
        .replace(/[^A-Za-z0-9_-]/g, "")
        .slice(0, 12) || "member";
    const now = new Date();
    const stamp = [
      now.getFullYear(),
      pad2(now.getMonth() + 1),
      pad2(now.getDate()),
      "_",
      pad2(now.getHours()),
      pad2(now.getMinutes()),
      pad2(now.getSeconds()),
      "_",
      String(now.getMilliseconds()).padStart(3, "0"),
    ].join("");
    const target = `${wx.env.USER_DATA_PATH}/PsyPrac_${userPart}_${stamp}.png`;
    const fs = wx.getFileSystemManager();
    fs.readFile({
      filePath: tempFilePath,
      success: (res) => {
        fs.writeFile({
          filePath: target,
          data: res.data,
          success: () => this.savePosterFile(target),
          fail: () => this.savePosterFile(tempFilePath),
        });
      },
      fail: () => this.savePosterFile(tempFilePath),
    });
  },

  drawPoster(done) {
    const ctx = wx.createCanvasContext("posterCanvas", this);
    const month = this.data.currentMonth;
    const streak = Number(this.data.streakDays || 0);
    const total = Number(this.data.totalDays || 0);
    const best = Number(this.data.bestStreak || 0);
    const barTop = POSTER_HEIGHT - POSTER_BAR_HEIGHT;

    ctx.setFillStyle("#F7F6F2");
    ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

    ctx.setFillStyle("#EEF4EA");
    ctx.beginPath();
    ctx.arc(548, 88, 118, 0, Math.PI * 2);
    ctx.fill();

    ctx.setFillStyle("#FFFFFF");
    drawRoundRect(ctx, 28, 20, 544, 632, 28);
    ctx.fill();
    ctx.setStrokeStyle("#E6E2D9");
    ctx.setLineWidth(1);
    ctx.stroke();

    ctx.setTextAlign("left");
    ctx.setFillStyle("#6B7280");
    ctx.setFontSize(18);
    ctx.fillText("PSYPRAC · AP PSYCHOLOGY", 64, 64);

    ctx.setFillStyle("#1C1F24");
    ctx.setFontSize(42);
    ctx.fillText("单词卡打卡", 62, 108);

    ctx.setFillStyle("#9AA1AC");
    ctx.setFontSize(17);
    ctx.fillText(this.data.todayLabel || "", 64, 136);

    ctx.setFillStyle("#EAF6EC");
    drawRoundRect(ctx, 60, 154, 480, 138, 22);
    ctx.fill();

    ctx.setFillStyle("#1F6B3A");
    ctx.setFontSize(18);
    ctx.fillText("连续打卡", 88, 186);

    ctx.setFillStyle("#1F6B3A");
    ctx.setFontSize(82);
    const streakText = String(streak);
    const streakWidth = ctx.measureText(streakText).width;
    ctx.fillText(streakText, 86, 254);
    ctx.setFontSize(24);
    ctx.fillText("天", 86 + streakWidth + 10, 254);

    ctx.setFillStyle("#4F8D64");
    ctx.setFontSize(17);
    ctx.fillText(`最长 ${best} 天  ·  累计 ${total} 天`, 88, 280);

    ctx.setStrokeStyle("#E6E2D9");
    ctx.setLineWidth(1);
    ctx.beginPath();
    ctx.moveTo(64, 308);
    ctx.lineTo(536, 308);
    ctx.stroke();

    ctx.setFillStyle("#1C1F24");
    ctx.setFontSize(24);
    ctx.fillText(month ? month.label : "", 64, 344);

    if (month) {
      ctx.setFillStyle("#9AA1AC");
      ctx.setFontSize(15);
      ctx.setTextAlign("center");
      const cellWidth = 68;
      const startX = 96;
      WEEKDAYS.forEach((label, index) => {
        ctx.fillText(label, startX + index * cellWidth, 378);
      });

      const rowHeight = 37;
      const gridTop = 400;
      month.cells.forEach((cell, index) => {
        if (cell.blank) return;
        const col = index % 7;
        const row = Math.floor(index / 7);
        const cx = startX + col * cellWidth;
        const cy = gridTop + row * rowHeight + 15;
        if (cell.active) {
          ctx.setFillStyle("#2F7D4E");
          ctx.beginPath();
          ctx.arc(cx, cy, 15, 0, Math.PI * 2);
          ctx.fill();
          ctx.setFillStyle("#FFFFFF");
          ctx.setFontSize(15);
          ctx.fillText(String(cell.day), cx, cy + 5);
        } else {
          ctx.setFillStyle(cell.future ? "#C9CDD4" : "#6B7280");
          ctx.setFontSize(15);
          ctx.fillText(String(cell.day), cx, cy + 5);
        }
        if (cell.today) {
          ctx.setStrokeStyle("#2F7D4E");
          ctx.setLineWidth(1.5);
          ctx.beginPath();
          ctx.arc(cx, cy, 20, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
    }

    const gradient = ctx.createLinearGradient(0, barTop, POSTER_WIDTH, POSTER_HEIGHT);
    gradient.addColorStop(0, "#2F5BE8");
    gradient.addColorStop(0.55, "#2450D8");
    gradient.addColorStop(1, "#163A96");
    ctx.setFillStyle(gradient);
    ctx.fillRect(0, barTop, POSTER_WIDTH, POSTER_BAR_HEIGHT);

    ctx.setFillStyle("rgba(255, 255, 255, 0.08)");
    ctx.beginPath();
    ctx.arc(570, barTop + 16, 92, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(510, POSTER_HEIGHT + 12, 74, 0, Math.PI * 2);
    ctx.fill();

    ctx.setFillStyle("#FFFFFF");
    drawRoundRect(ctx, 32, barTop + 20, 128, 128, 20);
    ctx.fill();
    if (this.qrPath) {
      ctx.drawImage(this.qrPath, 42, barTop + 30, 108, 108);
    } else {
      ctx.setFillStyle("#2F5BE8");
      ctx.setFontSize(18);
      ctx.setTextAlign("center");
      ctx.fillText("PsyPrac", 96, barTop + 92);
    }

    ctx.setTextAlign("left");
    ctx.setFillStyle("#FFFFFF");
    ctx.setFontSize(27);
    ctx.fillText("PsyPrac词汇助手", 184, barTop + 60);

    ctx.setFillStyle("#C9D8FF");
    ctx.setFontSize(17);
    ctx.fillText("专注心理学", 184, barTop + 88);

    ctx.setFillStyle("#FFFFFF");
    ctx.setFontSize(16);
    ctx.fillText("长按识别二维码开始学习", 184, barTop + 128);

    ctx.draw(false, () => setTimeout(done, 80));
  },

  savePosterFile(filePath) {
    wx.saveImageToPhotosAlbum({
      filePath,
      success: () => {
        wx.hideLoading();
        this.setData({ savingPoster: false });
        wx.showToast({ title: "海报已保存到相册", icon: "success" });
      },
      fail: (err) => {
        wx.hideLoading();
        this.setData({ savingPoster: false });
        const message = String((err && err.errMsg) || "");
        if (message.indexOf("auth deny") >= 0 || message.indexOf("auth denied") >= 0) {
          wx.showModal({
            title: "需要相册权限",
            content: "请在设置中允许保存图片到相册，然后再试一次。",
            confirmText: "去设置",
            success: (res) => {
              if (res.confirm) wx.openSetting();
            },
          });
          return;
        }
        wx.showToast({ title: "保存失败，请重试", icon: "none" });
      },
    });
  },
});
