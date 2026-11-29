# 图片选项拆分（2026-11-29）

- 数据库备份：`data/content/psychology/psychology_exam.db.bak-20261129-231445-option-split`
- 图片选项题：7 道 × 4 = 28 张选项图
- 文本选项补全：2 道
- 排除项：17 → 8

| 题目 | 页面 | 正确项 | 选项资源 |
|---|---:|---|---|
| `psychology-cb26-u2-0198` | 175 | D | `assets/psychology/images/cb2026/options/cb26-u2-0198-A.png`, `assets/psychology/images/cb2026/options/cb26-u2-0198-B.png`, `assets/psychology/images/cb2026/options/cb26-u2-0198-C.png`, `assets/psychology/images/cb2026/options/cb26-u2-0198-D.png` |
| `psychology-cb26-u2-0252` | 197 | A | `assets/psychology/images/cb2026/options/cb26-u2-0252-A.png`, `assets/psychology/images/cb2026/options/cb26-u2-0252-B.png`, `assets/psychology/images/cb2026/options/cb26-u2-0252-C.png`, `assets/psychology/images/cb2026/options/cb26-u2-0252-D.png` |
| `psychology-cb26-u3-0090` | 261 | C | `assets/psychology/images/cb2026/options/cb26-u3-0090-A.png`, `assets/psychology/images/cb2026/options/cb26-u3-0090-B.png`, `assets/psychology/images/cb2026/options/cb26-u3-0090-C.png`, `assets/psychology/images/cb2026/options/cb26-u3-0090-D.png` |
| `psychology-cb26-u3-0101` | 265 | B | `assets/psychology/images/cb2026/options/cb26-u3-0101-A.png`, `assets/psychology/images/cb2026/options/cb26-u3-0101-B.png`, `assets/psychology/images/cb2026/options/cb26-u3-0101-C.png`, `assets/psychology/images/cb2026/options/cb26-u3-0101-D.png` |
| `psychology-cb26-u4-0289` | 449 | A | `assets/psychology/images/cb2026/options/cb26-u4-0289-A.png`, `assets/psychology/images/cb2026/options/cb26-u4-0289-B.png`, `assets/psychology/images/cb2026/options/cb26-u4-0289-C.png`, `assets/psychology/images/cb2026/options/cb26-u4-0289-D.png` |
| `psychology-cb26-u4-0343` | 467 | A | `assets/psychology/images/cb2026/options/cb26-u4-0343-A.png`, `assets/psychology/images/cb2026/options/cb26-u4-0343-B.png`, `assets/psychology/images/cb2026/options/cb26-u4-0343-C.png`, `assets/psychology/images/cb2026/options/cb26-u4-0343-D.png` |
| `psychology-cb26-u5-0220` | 558 | D | `assets/psychology/images/cb2026/options/cb26-u5-0220-A.png`, `assets/psychology/images/cb2026/options/cb26-u5-0220-B.png`, `assets/psychology/images/cb2026/options/cb26-u5-0220-C.png`, `assets/psychology/images/cb2026/options/cb26-u5-0220-D.png` |

正确选项的绿色背景是 PDF 页面层的标注，不在嵌入图片内；提取后背景为白色。
脚本另外清除了少数残留的绿色像素。

文本选项补全：

- `psychology-cb26-u2-0025`: A=-0.15, B=0.88, C=1.00, D=1.30
- `psychology-cb26-u4-0045`: A=-3, B=0, C=3, D=6

另清除了 `psychology-cb26-u4-0289` 选项 B 的残留 OCR 文本 `X`，避免它显示在图片上方。
