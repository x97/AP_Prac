from __future__ import annotations

import logging
import smtplib
from email.message import EmailMessage
from html import escape

from app.core.config import Settings
from app.core.security import mask_email

logger = logging.getLogger("app.email")

SITE_URL = "https://www.psyprac.com"

PURPOSE_LABELS = {
    "register": "注册",
    "reset": "重置密码",
    "bind_email": "绑定邮箱",
}


def _plain_text(code: str, label: str) -> str:
    return (
        f"你正在完成 PsyPrac 的{label}操作，验证码是 {code}。\n\n"
        "验证码 5 分钟内有效，请勿转发给他人。\n"
        f"PsyPrac：{SITE_URL}\n"
        "如果不是你本人操作，请忽略这封邮件。"
    )


FONT_STACK = (
    "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC',"
    "'Noto Sans SC',sans-serif"
)
CARD_STYLE = (
    "max-width:520px;background:#fffdf9;border:1px solid #e6e2d9;"
    f"border-radius:20px;overflow:hidden;font-family:{FONT_STACK};"
)
CODE_BOX_STYLE = (
    "padding:18px 20px;border:1px solid #d9e1ff;border-radius:14px;"
    "background:#edf1ff;text-align:center;"
)
CODE_STYLE = (
    "font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;"
    "font-size:34px;font-weight:700;letter-spacing:.32em;color:#2f5be8;"
    "padding-left:.32em;"
)
BUTTON_STYLE = (
    "display:inline-block;padding:12px 22px;border-radius:10px;"
    "background:#2f5be8;color:#ffffff;font-size:14px;font-weight:600;"
    "text-decoration:none;"
)
FOOTER_STYLE = (
    "padding:18px 32px;border-top:1px solid #eee9df;background:#faf8f3;"
    "font-size:12px;line-height:1.8;color:#8b8f98;"
)


def _html(code: str, label: str) -> str:
    safe_label = escape(label)
    safe_code = escape(code)
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>PsyPrac {safe_label}验证码</title>
</head>
<body style="margin:0;padding:0;background:#f4f2ed;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
         style="background:#f4f2ed;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"
               style="{CARD_STYLE}">
          <tr>
            <td style="padding:30px 32px 0;">
              <div style="font-size:12px;font-weight:650;letter-spacing:.16em;
                          color:#6b7280;text-transform:uppercase;">PsyPrac</div>
              <div style="margin-top:10px;font-family:Georgia,'Songti SC',STSong,serif;
                          font-size:27px;font-weight:600;line-height:1.25;
                          color:#1c1f24;">
                {safe_label}验证码
              </div>
              <p style="margin:14px 0 0;font-size:14px;line-height:1.8;
                        color:#4b5563;">
                你正在完成 PsyPrac 的{safe_label}操作。请在页面输入下面的验证码：
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:22px 32px 0;">
              <div style="{CODE_BOX_STYLE}">
                <div style="{CODE_STYLE}">
                  {safe_code}
                </div>
              </div>
              <p style="margin:16px 0 0;font-size:13px;line-height:1.7;
                        color:#6b7280;">
                验证码 5 分钟内有效，请勿转发给他人。
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 32px 30px;">
              <a href="{SITE_URL}" style="{BUTTON_STYLE}">
                访问 PsyPrac
              </a>
              <div style="margin-top:14px;font-size:12px;line-height:1.6;
                          color:#8b8f98;">
                {SITE_URL}
              </div>
            </td>
          </tr>
          <tr>
            <td style="{FOOTER_STYLE}">
              如果不是你本人操作，请忽略这封邮件。<br>
              PsyPrac · AP Psychology 记忆卡片
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
"""


class EmailSender:
    def send_code(self, email: str, code: str, purpose: str) -> None:  # pragma: no cover
        raise NotImplementedError


class DevEmailSender(EmailSender):
    def send_code(self, email: str, code: str, purpose: str) -> None:
        logger.warning(
            "DEV email code for %s (%s): %s", mask_email(email), purpose, code
        )


class SmtpEmailSender(EmailSender):
    def __init__(self, settings: Settings):
        self.settings = settings

    def send_code(self, email: str, code: str, purpose: str) -> None:
        if not (self.settings.smtp_host and self.settings.smtp_from):
            raise RuntimeError("SMTP_HOST and SMTP_FROM are not configured")

        label = PURPOSE_LABELS.get(purpose, "验证")
        message = EmailMessage()
        message["Subject"] = f"PsyPrac {label}验证码"
        message["From"] = self.settings.smtp_from
        message["To"] = email
        message.set_content(_plain_text(code, label))
        message.add_alternative(_html(code, label), subtype="html")

        try:
            if self.settings.smtp_ssl:
                client = smtplib.SMTP_SSL(
                    self.settings.smtp_host, self.settings.smtp_port, timeout=15
                )
            else:
                client = smtplib.SMTP(
                    self.settings.smtp_host, self.settings.smtp_port, timeout=15
                )
            with client:
                client.ehlo()
                if self.settings.smtp_starttls and not self.settings.smtp_ssl:
                    client.starttls()
                    client.ehlo()
                if self.settings.smtp_username:
                    client.login(
                        self.settings.smtp_username, self.settings.smtp_password
                    )
                client.send_message(message)
        except (OSError, smtplib.SMTPException) as exc:
            logger.exception(
                "failed to send verification email to %s", mask_email(email)
            )
            raise RuntimeError("verification email delivery failed") from exc


def get_email_sender(settings: Settings) -> EmailSender:
    if settings.email_provider == "dev":
        return DevEmailSender()
    if settings.email_provider == "smtp":
        return SmtpEmailSender(settings)
    raise RuntimeError(f"unknown email provider: {settings.email_provider}")
