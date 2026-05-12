const admin = require("firebase-admin");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const nodemailer = require("nodemailer");
const { defineSecret } = require("firebase-functions/params");

admin.initializeApp();

const SMTP_URI = defineSecret("SMTP_URI");
const MAIL_FROM = defineSecret("MAIL_FROM");
const TELEGRAM_BOT_TOKEN = defineSecret("TELEGRAM_BOT_TOKEN");

exports.processMailQueue = onDocumentCreated(
  {
    document: "mail/{mailId}",
    database: "ai-studio-29bd88d2-1dae-419a-8767-e44f6e06f753",
    region: "asia-southeast1",
    secrets: [SMTP_URI, MAIL_FROM],
    retry: false,
  },
  async (event) => {
    if (!event.data) {
      logger.warn("No document payload in event.");
      return;
    }

    const mail = event.data.data() || {};
    const recipients = Array.isArray(mail.to) ? mail.to.filter(Boolean) : [];
    const message = mail.message || {};
    const subject = typeof message.subject === "string" ? message.subject : "";
    const text = typeof message.text === "string" ? message.text : "";
    const html = typeof message.html === "string" ? message.html : undefined;
    const replyTo = typeof mail.replyTo === "string" && mail.replyTo ? mail.replyTo : undefined;

    if (recipients.length === 0) {
      logger.error("Skipping email: missing 'to' recipients.", { mailId: event.params.mailId });
      return;
    }
    if (!subject || (!text && !html)) {
      logger.error("Skipping email: missing subject/body.", { mailId: event.params.mailId });
      return;
    }

    const transporter = nodemailer.createTransport(SMTP_URI.value());
    await transporter.sendMail({
      from: MAIL_FROM.value(),
      to: recipients.join(","),
      replyTo,
      subject,
      text,
      html,
    });

    logger.info("Email sent.", { mailId: event.params.mailId, recipients: recipients.length });
  }
);

exports.processTelegramQueue = onDocumentCreated(
  {
    document: "telegram/{telegramId}",
    database: "ai-studio-29bd88d2-1dae-419a-8767-e44f6e06f753",
    region: "asia-southeast1",
    secrets: [TELEGRAM_BOT_TOKEN],
    retry: false,
  },
  async (event) => {
    if (!event.data) {
      logger.warn("No telegram payload in event.");
      return;
    }

    const payload = event.data.data() || {};
    const chatId = typeof payload.chatId === "string" || typeof payload.chatId === "number"
      ? String(payload.chatId).trim()
      : "";
    const text = typeof payload.text === "string" ? payload.text : "";

    if (!chatId) {
      logger.error("Skipping telegram: missing chatId.", { telegramId: event.params.telegramId });
      return;
    }
    if (!text) {
      logger.error("Skipping telegram: missing text.", { telegramId: event.params.telegramId });
      return;
    }

    const token = TELEGRAM_BOT_TOKEN.value();
    const endpoint = `https://api.telegram.org/bot${token}/sendMessage`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });

    const body = await res.text();
    if (!res.ok) {
      logger.error("Telegram send failed.", {
        telegramId: event.params.telegramId,
        status: res.status,
        body,
      });
      return;
    }

    logger.info("Telegram sent.", { telegramId: event.params.telegramId, chatId });
  }
);
