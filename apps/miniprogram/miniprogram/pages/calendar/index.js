const api = require("../../services/api");

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];
const POSTER_WIDTH = 600;
const POSTER_HEIGHT = 840;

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

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function mondayIndex(year, month, day) {
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

function todayKey() {
  const now = new Date();
  return dayKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

function buildMonth(year, month, dayMap, today, index) {
  const total = daysInMonth(year, month);
  const lead = mondayIndex(year, month, 1);
  const cells = [];
  let activeDays = 0;
  let blankIndex = 0;

  for (let i = 0; i < lead; i += 1) {
    cells.push({ key: `blank-${index}-${blankIndex}`, blank: true });
    blankIndex += 1;
  }
  for (let day = 1; day <= total; day += 1) {
    const key = dayKey(year, month, day);
    const stat = dayMap[key];
    const reviews = stat ? Number(stat.reviews || 0) : 0;
    const answered = stat ? Number(stat.answered || 0) : 0;
    if (reviews || answered) activeDays += 1;
    cells.push({
      key,
      blank: false,
      day,
      reviews,
      answered,
      flashcard: reviews > 0,
      question: answered > 0,
      today: key === today,
      future: key > today,
    });
  }
  while (cells.length % 7 !== 0 || cells.length < 35) {
    cells.push({ key: `blank-${index}-${blankIndex}`, blank: true });
    blankIndex += 1;
  }

  return {
    key: `${year}-${pad2(month)}`,
    label: `${year}年${month}月`,
    year,
    month,
    cells,
    activeDays,
  };
}

function buildMonths(activity) {
  const today = (activity && activity.today) || todayKey();
  const todayParts = parseDay(today);
  const dayMap = {};
  (activity.days || []).forEach((item) => {
    if (item && item.day) dayMap[item.day] = item;
  });

  let earliest = today;
  Object.keys(dayMap).forEach((key) => {
    if (key < earliest) earliest = key;
  });
  const startParts = parseDay(earliest);

  const months = [];
  let year = todayParts.year;
  let month = todayParts.month;
  let guard = 0;
  while (
    guard < 120 &&
    (year > startParts.year || (year === startParts.year && month >= startParts.month))
  ) {
    months.push(buildMonth(year, month, dayMap, today, months.length));
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
    guard += 1;
  }
  return months;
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
    totalReviews: 0,
    totalAnswered: 0,
    months: [],
    weekdays: WEEKDAYS,
    savingPoster: false,
  },

  onLoad() {
    if (!api.hasToken()) {
      wx.redirectTo({ url: "/pages/login/index" });
      return;
    }
    this.loadActivity();
  },

  onShow() {
    if (!this.data.loading && api.hasToken()) this.loadActivity();
  },

  onPullDownRefresh() {
    this.loadActivity(true);
  },

  loadActivity(fromPull) {
    if (!api.hasToken()) {
      wx.redirectTo({ url: "/pages/login/index" });
      return;
    }
    if (!fromPull) this.setData({ loading: true, error: "" });
    api.getFlashcardActivity().then(
      (data) => {
        const activity = data || {};
        this.activity = activity;
        const months = buildMonths(activity);
        let totalReviews = 0;
        let totalAnswered = 0;
        (activity.days || []).forEach((item) => {
          totalReviews += Number(item.reviews || 0);
          totalAnswered += Number(item.answered || 0);
        });
        this.setData({
          loading: false,
          error: "",
          streakDays: Number(activity.streak_days || 0),
          bestStreak: Number(activity.best_streak || 0),
          totalDays: Number(activity.total_days || 0),
          totalReviews,
          totalAnswered,
          months,
          todayLabel: this.formatDayLabel(activity.today || todayKey()),
        });
        if (fromPull) wx.stopPullDownRefresh();
      },
      (err) => {
        if (fromPull) wx.stopPullDownRefresh();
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

  formatDayLabel(key) {
    const parts = parseDay(key);
    if (!parts.year) return "";
    return `${parts.year}年${parts.month}月${parts.day}日`;
  },

  onRetry() {
    this.loadActivity();
  },

  onShareAppMessage() {
    const streak = Number(this.data.streakDays || 0);
    return {
      title: streak
        ? `我在 PsyPrac 连续学习打卡 ${streak} 天，一起来学 AP Psychology`
        : "一起用 PsyPrac 学 AP Psychology",
      path: "/pages/cards/index",
    };
  },

  onShareTimeline() {
    const streak = Number(this.data.streakDays || 0);
    return {
      title: streak
        ? `PsyPrac 学习打卡 · 连续 ${streak} 天`
        : "PsyPrac 学习打卡",
    };
  },

  onSavePoster() {
    if (this.data.savingPoster || this.data.loading) return;
    if (!this.data.months.length) {
      wx.showToast({ title: "暂无打卡数据", icon: "none" });
      return;
    }
    this.setData({ savingPoster: true });
    wx.showLoading({ title: "正在生成海报", mask: true });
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
          success: (res) => this.savePosterFile(res.tempFilePath),
          fail: () => {
            wx.hideLoading();
            this.setData({ savingPoster: false });
            wx.showToast({ title: "海报生成失败，请重试", icon: "none" });
          },
        },
        this,
      );
    });
  },

  drawPoster(done) {
    const ctx = wx.createCanvasContext("posterCanvas", this);
    const month = this.data.months[0];
    const streak = Number(this.data.streakDays || 0);
    const total = Number(this.data.totalDays || 0);
    const best = Number(this.data.bestStreak || 0);

    ctx.setFillStyle("#F7F6F2");
    ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

    ctx.setFillStyle("#EEF4EA");
    ctx.beginPath();
    ctx.arc(548, 88, 132, 0, Math.PI * 2);
    ctx.fill();
    ctx.setFillStyle("#F3F0E8");
    ctx.beginPath();
    ctx.arc(42, 770, 116, 0, Math.PI * 2);
    ctx.fill();

    ctx.setFillStyle("#FFFFFF");
    drawRoundRect(ctx, 32, 32, 536, 776, 28);
    ctx.fill();
    ctx.setStrokeStyle("#E6E2D9");
    ctx.setLineWidth(1);
    ctx.stroke();

    ctx.setTextAlign("left");
    ctx.setFillStyle("#6B7280");
    ctx.setFontSize(18);
    ctx.fillText("PSYPRAC · AP PSYCHOLOGY", 68, 78);

    ctx.setFillStyle("#1C1F24");
    ctx.setFontSize(42);
    ctx.fillText("学习打卡", 66, 128);

    ctx.setFillStyle("#9AA1AC");
    ctx.setFontSize(17);
    ctx.fillText(this.data.todayLabel || "", 68, 158);

    ctx.setFillStyle("#EAF6EC");
    drawRoundRect(ctx, 64, 184, 472, 172, 24);
    ctx.fill();

    ctx.setFillStyle("#1F6B3A");
    ctx.setFontSize(18);
    ctx.fillText("连续打卡", 92, 222);

    ctx.setFillStyle("#1F6B3A");
    ctx.setFontSize(92);
    const streakText = String(streak);
    const streakWidth = ctx.measureText(streakText).width;
    ctx.fillText(streakText, 90, 310);
    ctx.setFontSize(26);
    ctx.fillText("天", 90 + streakWidth + 10, 310);

    ctx.setFillStyle("#4F8D64");
    ctx.setFontSize(17);
    ctx.fillText(`最长 ${best} 天  ·  累计 ${total} 天`, 92, 338);

    ctx.setStrokeStyle("#E6E2D9");
    ctx.setLineWidth(1);
    ctx.beginPath();
    ctx.moveTo(68, 382);
    ctx.lineTo(532, 382);
    ctx.stroke();

    ctx.setFillStyle("#1C1F24");
    ctx.setFontSize(24);
    ctx.fillText(month ? month.label : "", 68, 420);

    if (month) {
      ctx.setFillStyle("#9AA1AC");
      ctx.setFontSize(15);
      ctx.setTextAlign("center");
      const cellWidth = 66;
      const startX = 76 + cellWidth / 2;
      WEEKDAYS.forEach((label, index) => {
        ctx.fillText(label, startX + index * cellWidth, 458);
      });

      const rowHeight = 45;
      const gridTop = 486;
      month.cells.forEach((cell, index) => {
        if (cell.blank) return;
        const col = index % 7;
        const row = Math.floor(index / 7);
        const cx = startX + col * cellWidth;
        const cy = gridTop + row * rowHeight + 18;
        if (cell.flashcard) {
          ctx.setFillStyle("#2F7D4E");
          ctx.beginPath();
          ctx.arc(cx, cy, 17, 0, Math.PI * 2);
          ctx.fill();
          ctx.setFillStyle("#FFFFFF");
          ctx.setFontSize(16);
          ctx.fillText(String(cell.day), cx, cy + 6);
          if (cell.question) {
            ctx.setFillStyle("#8DB7FF");
            ctx.beginPath();
            ctx.arc(cx + 12, cy - 12, 5, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (cell.question) {
          ctx.setFillStyle("#E8F0FF");
          ctx.beginPath();
          ctx.arc(cx, cy, 17, 0, Math.PI * 2);
          ctx.fill();
          ctx.setFillStyle("#2F5BE8");
          ctx.setFontSize(16);
          ctx.fillText(String(cell.day), cx, cy + 6);
        } else {
          ctx.setFillStyle(cell.future ? "#C9CDD4" : "#6B7280");
          ctx.setFontSize(16);
          ctx.fillText(String(cell.day), cx, cy + 6);
        }
        if (cell.today) {
          ctx.setStrokeStyle("#2F7D4E");
          ctx.setLineWidth(1.5);
          ctx.beginPath();
          ctx.arc(cx, cy, 22, 0, Math.PI * 2);
          ctx.stroke();
        }
      });
    }

    ctx.setFillStyle("#9AA1AC");
    ctx.setFontSize(14);
    ctx.setTextAlign("center");
    ctx.fillText("绿色 单词卡 · 蓝色 做题 · 每天一点，记住更多", 300, 778);
    ctx.fillText("PsyPrac · psyprac.com", 300, 798);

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
