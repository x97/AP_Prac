const api = require("../../services/api");
const share = require("../../services/share");

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
const POSTER_WIDTH = 600;
const POSTER_HEIGHT = 840;
const POSTER_BAR_HEIGHT = 168;
const SHARE_WIDTH = 600;
const SHARE_HEIGHT = 480;
const SHARE_CANVAS_HEIGHT = 600;
const SHARE_TOP = (SHARE_CANVAS_HEIGHT - SHARE_HEIGHT) / 2;
const SHARE_FOOTER_HEIGHT = 88;
const QR_SRC = "/assets/images/miniapp-qr-circle.png";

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
  let monthStreak = 0;
  let run = 0;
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
    if (active) {
      activeDays += 1;
      run += 1;
      if (run > monthStreak) monthStreak = run;
    } else {
      run = 0;
    }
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
    bestStreak: monthStreak,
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
  },

  onLoad() {
    share.enable();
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
        this.qrPath = this.normalizeQrPath(res.path);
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
        this.qrPath = this.normalizeQrPath(res.path);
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
        });
        this.queueShareCover();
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
    this.queueShareCover();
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

  normalizeQrPath(path) {
    const value = String(path || "");
    if (!value) return "";
    if (/^(https?:|wxfile:|file:|\/)/.test(value)) return value;
    return `/${value}`;
  },

  drawPoster(done) {
    const ctx = wx.createCanvasContext("posterCanvas", this);
    const month = this.data.currentMonth;
    const streak = Number((month && month.bestStreak) || 0);
    const barTop = POSTER_HEIGHT - POSTER_BAR_HEIGHT;

    ctx.setFillStyle("#F7F6F2");
    ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

    ctx.setFillStyle("#EDF1FF");
    ctx.beginPath();
    ctx.arc(548, 76, 104, 0, Math.PI * 2);
    ctx.fill();

    ctx.setTextAlign("left");
    ctx.setFillStyle("#6B7280");
    ctx.setFontSize(18);
    ctx.fillText("PSYPRAC · AP PSYCHOLOGY", 44, 56);

    ctx.setFillStyle("#1C1F24");
    ctx.setFontSize(54);
    ctx.fillText(month ? `${month.month}月` : "", 42, 122);

    ctx.setFillStyle("#9AA1AC");
    ctx.setFontSize(18);
    ctx.fillText(`单词卡打卡 · ${month ? month.year : ""}`, 44, 152);

    ctx.setFillStyle("#5D78B8");
    ctx.setFontSize(17);
    ctx.fillText("连续打卡", 44, 198);
    ctx.fillText("打卡", 338, 198);

    ctx.setStrokeStyle("#E3E9F8");
    ctx.setLineWidth(1);
    ctx.beginPath();
    ctx.moveTo(308, 186);
    ctx.lineTo(308, 276);
    ctx.stroke();

    ctx.setFillStyle("#2F5BE8");
    ctx.setFontSize(72);
    const streakText = String(streak);
    const streakWidth = ctx.measureText(streakText).width;
    ctx.fillText(streakText, 42, 264);
    ctx.setFontSize(22);
    ctx.fillText("天", 42 + streakWidth + 10, 264);

    const monthDaysText = String(month ? month.activeDays : 0);
    ctx.setFontSize(72);
    const monthDaysWidth = ctx.measureText(monthDaysText).width;
    ctx.fillText(monthDaysText, 336, 264);
    ctx.setFontSize(22);
    ctx.fillText("天", 336 + monthDaysWidth + 10, 264);

    if (month) {
      ctx.setFillStyle("#9AA1AC");
      ctx.setFontSize(15);
      ctx.setTextAlign("center");
      const cellWidth = 68;
      const startX = 96;
      WEEKDAYS.forEach((label, index) => {
        ctx.fillText(label, startX + index * cellWidth, 372);
      });

      const rowHeight = 38;
      const gridTop = 394;
      month.cells.forEach((cell, index) => {
        if (cell.blank) return;
        const col = index % 7;
        const row = Math.floor(index / 7);
        const cx = startX + col * cellWidth;
        const cy = gridTop + row * rowHeight + 15;
        if (cell.active) {
          ctx.setFillStyle("#2F5BE8");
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
          ctx.setStrokeStyle("#2F5BE8");
          ctx.setLineWidth(1.5);
          ctx.beginPath();
          ctx.arc(cx, cy, 20, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
    }

    const gradient = ctx.createLinearGradient(0, POSTER_HEIGHT, 0, barTop);
    gradient.addColorStop(0, "#2F5BE8");
    gradient.addColorStop(0.55, "#4F7BF0");
    gradient.addColorStop(1, "#B7D0FF");
    ctx.setFillStyle(gradient);
    ctx.fillRect(0, barTop, POSTER_WIDTH, POSTER_BAR_HEIGHT);

    ctx.setFillStyle("rgba(255, 255, 255, 0.12)");
    ctx.beginPath();
    ctx.arc(56, barTop + 20, 78, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(420, barTop + 158, 64, 0, Math.PI * 2);
    ctx.fill();

    ctx.setShadow(0, 4, 12, "rgba(16, 42, 107, 0.2)");
    ctx.setFillStyle("#FFFFFF");
    ctx.beginPath();
    ctx.arc(504, barTop + 84, 65.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.setShadow(0, 0, 0, "rgba(0, 0, 0, 0)");

    const qrPath = this.qrPath || QR_SRC;
    if (qrPath) {
      try {
        ctx.drawImage(qrPath, 442, barTop + 22, 124, 124);
      } catch (e) {
        console.warn("poster QR draw failed", e);
      }
    }

    ctx.setTextAlign("left");
    ctx.setFillStyle("#102A6B");
    ctx.setFontSize(27);
    ctx.fillText("PsyPrac词汇助手", 44, barTop + 60);

    ctx.setFillStyle("#FFFFFF");
    ctx.font = "bold 17px sans-serif";
    ctx.fillText("专注心理学", 44, barTop + 88);

    ctx.setFillStyle("#102A6B");
    ctx.font = "normal 16px sans-serif";
    ctx.fillText("长按识别二维码开始学习", 44, barTop + 128);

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

  queueShareCover() {
    const month = this.data.currentMonth;
    if (!month || this.data.loading) return;
    const key = [
      month.key,
      month.activeDays,
      month.bestStreak,
      this.data.totalDays,
    ].join(":");
    if (key === this.shareCoverKey && this.shareCoverPath) return;
    if (this.shareCoverTimer) clearTimeout(this.shareCoverTimer);
    this.shareCoverTimer = setTimeout(() => {
      this.shareCoverTimer = null;
      this.drawShareCover(key);
    }, 120);
  },

  drawShareCover(key) {
    const month = this.data.currentMonth;
    if (!month) return;
    const token = (this.shareCoverToken || 0) + 1;
    this.shareCoverToken = token;
    this.shareCoverPath = "";
    this.shareTimelinePath = "";

    const ctx = wx.createCanvasContext("shareCanvas", this);
    const footerTop = SHARE_HEIGHT - SHARE_FOOTER_HEIGHT;

    ctx.setFillStyle("#F7F6F2");
    ctx.fillRect(0, 0, SHARE_WIDTH, SHARE_CANVAS_HEIGHT);
    ctx.save();
    ctx.translate(0, SHARE_TOP);

    ctx.setFillStyle("#EDF1FF");
    ctx.beginPath();
    ctx.arc(562, 52, 74, 0, Math.PI * 2);
    ctx.fill();

    ctx.setTextAlign("left");
    ctx.setFillStyle("#6B7280");
    ctx.setFontSize(15);
    ctx.fillText("PSYPRAC · AP PSYCHOLOGY", 32, 40);

    ctx.setFillStyle("#1C1F24");
    ctx.setFontSize(46);
    ctx.fillText(`${month.month}月`, 30, 96);

    ctx.setFillStyle("#9AA1AC");
    ctx.setFontSize(14);
    ctx.fillText(`单词卡打卡 · ${month.year}`, 32, 120);

    ctx.setStrokeStyle("#E3E9F8");
    ctx.setLineWidth(1);
    ctx.beginPath();
    ctx.moveTo(32, 138);
    ctx.lineTo(264, 138);
    ctx.stroke();

    const drawStat = (label, value, labelY, numberY) => {
      ctx.setFillStyle("#5D78B8");
      ctx.setFontSize(13);
      ctx.fillText(label, 32, labelY);
      ctx.setFillStyle("#2F5BE8");
      ctx.setFontSize(40);
      const text = String(value);
      ctx.fillText(text, 32, numberY);
      const width = ctx.measureText(text).width;
      ctx.setFillStyle("#3F5F9E");
      ctx.setFontSize(14);
      ctx.fillText("天", 32 + width + 8, numberY);
    };
    drawStat("连续打卡", month.bestStreak, 166, 206);
    drawStat("本月打卡", month.activeDays, 250, 290);

    ctx.setFillStyle("#9AA1AC");
    ctx.setFontSize(12);
    ctx.fillText(`累计打卡 ${Number(this.data.totalDays || 0)} 天`, 32, 322);

    const gridX = 300;
    const cellW = 39;
    const gridTop = 176;
    const rowH = 30;
    ctx.setTextAlign("center");
    ctx.setFillStyle("#9AA1AC");
    ctx.setFontSize(11);
    WEEKDAYS.forEach((label, index) => {
      ctx.fillText(label, gridX + cellW / 2 + index * cellW, 158);
    });

    month.cells.forEach((cell, index) => {
      if (cell.blank) return;
      const col = index % 7;
      const row = Math.floor(index / 7);
      const cx = gridX + col * cellW + cellW / 2;
      const cy = gridTop + row * rowH + 15;
      if (cell.active) {
        ctx.setFillStyle("#2F5BE8");
        ctx.beginPath();
        ctx.arc(cx, cy, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.setFillStyle("#FFFFFF");
        ctx.setFontSize(11);
        ctx.fillText(String(cell.day), cx, cy + 4);
      } else {
        ctx.setFillStyle(cell.future ? "#C9CDD4" : "#6B7280");
        ctx.setFontSize(11);
        ctx.fillText(String(cell.day), cx, cy + 4);
      }
      if (cell.today) {
        ctx.setStrokeStyle(cell.active ? "#FFFFFF" : "#2F5BE8");
        ctx.setLineWidth(1.5);
        ctx.beginPath();
        ctx.arc(cx, cy, cell.active ? 13.5 : 14, 0, Math.PI * 2);
        ctx.stroke();
      }
    });
    ctx.setTextAlign("left");

    const gradient = ctx.createLinearGradient(
      0,
      SHARE_HEIGHT,
      0,
      footerTop,
    );
    gradient.addColorStop(0, "#2F5BE8");
    gradient.addColorStop(0.55, "#4F7BF0");
    gradient.addColorStop(1, "#B7D0FF");
    ctx.setFillStyle(gradient);
    ctx.fillRect(0, footerTop, SHARE_WIDTH, SHARE_FOOTER_HEIGHT);

    ctx.setFillStyle("rgba(255, 255, 255, 0.12)");
    ctx.beginPath();
    ctx.arc(56, footerTop + 20, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(520, SHARE_HEIGHT - 8, 48, 0, Math.PI * 2);
    ctx.fill();

    ctx.setFillStyle("#102A6B");
    ctx.setFontSize(22);
    ctx.fillText("PsyPrac词汇助手", 32, footerTop + 38);

    ctx.font = "bold 14px sans-serif";
    ctx.setFillStyle("#FFFFFF");
    ctx.fillText("专注心理学", 32, footerTop + 62);

    ctx.setTextAlign("right");
    ctx.font = "normal 13px sans-serif";
    ctx.setFillStyle("#102A6B");
    ctx.fillText("打开小程序，一起打卡", 568, footerTop + 62);
    ctx.setTextAlign("left");
    ctx.restore();

    ctx.draw(false, () => {
      setTimeout(() => {
        wx.canvasToTempFilePath(
          {
            canvasId: "shareCanvas",
            x: 0,
            y: SHARE_TOP,
            width: SHARE_WIDTH,
            height: SHARE_HEIGHT,
            destWidth: SHARE_WIDTH * 2,
            destHeight: SHARE_HEIGHT * 2,
            success: (res) => {
              if (this.shareCoverToken !== token) return;
              this.shareCoverPath = res.tempFilePath;
              this.shareCoverKey = key;
            },
            fail: () => {
              if (this.shareCoverToken !== token) return;
              this.shareCoverPath = "";
            },
          },
          this,
        );
        wx.canvasToTempFilePath(
          {
            canvasId: "shareCanvas",
            x: 0,
            y: 0,
            width: SHARE_WIDTH,
            height: SHARE_CANVAS_HEIGHT,
            destWidth: SHARE_WIDTH * 2,
            destHeight: SHARE_CANVAS_HEIGHT * 2,
            success: (res) => {
              if (this.shareCoverToken !== token) return;
              this.shareTimelinePath = res.tempFilePath;
            },
            fail: () => {
              if (this.shareCoverToken !== token) return;
              this.shareTimelinePath = "";
            },
          },
          this,
        );
      }, 60);
    });
  },

  shareTitle(month) {
    if (!month) return "";
    return `${month.year}年${month.month}月打卡 ${month.activeDays} 天｜连续 ${month.bestStreak} 天`;
  },

  onUnload() {
    if (this.shareCoverTimer) clearTimeout(this.shareCoverTimer);
    if (this.monthTimer) clearTimeout(this.monthTimer);
  },

  onShareAppMessage() {
    const base = share.appMessage();
    const month = this.data.currentMonth;
    return {
      ...base,
      title: this.shareTitle(month) || base.title,
      imageUrl: this.shareCoverPath || base.imageUrl,
    };
  },

  onShareTimeline() {
    const base = share.timeline();
    const month = this.data.currentMonth;
    return {
      ...base,
      title: this.shareTitle(month) || base.title,
      imageUrl:
        this.shareTimelinePath || this.shareCoverPath || base.imageUrl,
    };
  },
});
