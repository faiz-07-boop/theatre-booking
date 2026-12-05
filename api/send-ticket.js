const nodemailer = require("nodemailer");
const QRCode = require("qrcode");
const { PDFDocument, StandardFonts, rgb } = require("pdf-lib");
const { createClient } = require("@supabase/supabase-js");

/* Keep these the same as in book.html */
const SHOW = { title: "വിധികാത്ത് നിൽക്കുന്നവർ", venue: "Majestic Multiplex", date: "Thu, 10 Dec", time: "7:15 PM" };
/* The PDF attachment can only print English letters, so give an English title for it */
const TITLE_EN = "Vidhikaathu Nilkkunnavar - People on Trial";

const pretty = id => id.replace("EX-", "Executive ").replace("EL-", "Elite ");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ascii = s => String(s || "").replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim();

function wrap(font, size, text, maxW) {
  const lines = []; let line = "";
  for (const w of text.split(" ").filter(Boolean)) {
    const t = line ? line + " " + w : w;
    if (font.widthOfTextAtSize(t, size) > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}
function fit(font, size, text, maxW) {
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > maxW) t = t.slice(0, -1);
  return t;
}

/* Same layout as the PDF people download on the booking page: 2 tickets per A4 page */
async function buildPdf(items) {
  const pdf = await PDFDocument.create();
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const reg = await pdf.embedFont(StandardFonts.Helvetica);
  const MM = 2.8346, PW = 595.28, PH = 841.89;
  const BW = 105 * MM, BH = 140 * MM;
  const dark = rgb(0.13, 0.13, 0.13), grey = rgb(0.4, 0.4, 0.4);
  const title = ascii(TITLE_EN);
  const details = ascii(`${SHOW.venue} | ${SHOW.date} | ${SHOW.time}`);
  let page;

  for (let i = 0; i < items.length; i++) {
    const slot = i % 2;
    if (slot === 0) page = pdf.addPage([PW, PH]);
    const x0 = 52.5 * MM;
    const y0 = PH - (4 + slot * 146) * MM - BH;
    const cx = x0 + BW / 2;
    const centered = (text, font, size, fromTop, color) => {
      const w = font.widthOfTextAtSize(text, size);
      page.drawText(text, { x: cx - w / 2, y: y0 + BH - fromTop, size, font, color });
    };

    page.drawRectangle({ x: x0 + 5, y: y0 + 5, width: BW - 10, height: BH - 10, borderColor: rgb(0.8, 0.8, 0.8), borderWidth: 1.2 });

    let y = 36;
    wrap(bold, 15, title, BW - 40).slice(0, 2).forEach(l => { centered(l, bold, 15, y, dark); y += 20; });
    wrap(reg, 10.5, details, BW - 40).slice(0, 2).forEach(l => { centered(l, reg, 10.5, y, grey); y += 14; });
    const nm = ascii(items[i].name);
    if (nm) centered(fit(bold, 13, nm, BW - 40), bold, 13, y + 8, dark);

    const img = await pdf.embedPng(items[i].png);
    const q = 178;
    page.drawImage(img, { x: cx - q / 2, y: y0 + BH - 134 - q, width: q, height: q });

    const seat = ascii(items[i].seat);
    if (seat) centered(seat, bold, 20, 342, dark);
    centered("Show this QR code at the entrance", reg, 10, 366, grey);
  }
  return Buffer.from(await pdf.save());
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const batchId = req.body && req.body.batchId;
  if (typeof batchId !== "string" || !/^[0-9a-f-]{36}$/i.test(batchId)) {
    return res.status(400).json({ error: "Bad request" });
  }

  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

  // Claim the rows first so one booking can never be emailed twice
  const { data: rows, error } = await db.from("bookings")
    .update({ emailed: true })
    .eq("booking_batch_id", batchId)
    .eq("emailed", false)
    .select();

  if (error) { console.error(error); return res.status(500).json({ error: "Database error" }); }
  if (!rows || !rows.length) return res.status(404).json({ error: "Nothing to send" });

  try {
    const items = [];
    for (const r of rows) {
      items.push({
        seat: pretty(r.seat),
        name: r.name,
        png: await QRCode.toBuffer(r.ticket_id, { width: 400, margin: 1 })
      });
    }

    const attachments = [];
    try {
      attachments.push({ filename: "tickets.pdf", content: await buildPdf(items), contentType: "application/pdf" });
    } catch (e) {
      console.error("PDF failed, sending email without it:", e); // the email still goes out
    }

    let cards = "";
    items.forEach((it, i) => {
      attachments.push({ filename: "qr-" + (i + 1) + ".png", content: it.png, cid: "qr" + i, contentDisposition: "inline" });
      cards += `
        <div style="display:inline-block;vertical-align:top;margin:10px;padding:16px;width:250px;border:1px solid #ddd;border-radius:12px;text-align:center;font-family:Arial,sans-serif">
          <div style="font-weight:bold;font-size:16px">${esc(SHOW.title)}</div>
          <div style="color:#555;font-size:13px;margin:4px 0 8px">${esc(SHOW.venue)}<br>${esc(SHOW.date)} · ${esc(SHOW.time)}</div>
          <div style="font-weight:bold;margin-bottom:8px">${esc(it.name)}</div>
          <img src="cid:qr${i}" width="180" height="180" alt="Ticket QR">
          <div style="font-size:20px;font-weight:bold;margin-top:8px">${esc(it.seat)}</div>
          <div style="color:#888;font-size:12px;margin-top:4px">Show this QR code at the entrance</div>
        </div>`;
    });

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#222">
        <h2>Your tickets are confirmed</h2>
        <p>Hi ${esc(rows[0].name)}, here ${items.length > 1 ? "are your tickets" : "is your ticket"}. Each QR code works once. The same tickets are attached as a PDF.</p>
        <div style="text-align:center">${cards}</div>
        <p style="color:#666;font-size:13px">Free entry.</p>
      </div>`;

    const text =
      "Hi " + rows[0].name + ",\n\n" +
      "Your booking is confirmed.\n" +
      SHOW.title + "\n" + SHOW.venue + ", " + SHOW.date + ", " + SHOW.time + "\n" +
      "Seats: " + items.map(it => it.seat).join(", ") + "\n\n" +
      "Your tickets are attached as a PDF. Show the QR code for each seat at the entrance.";

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD }
    });

    await transporter.sendMail({
      from: { name: "Show Tickets", address: process.env.GMAIL_USER },
      replyTo: process.env.GMAIL_USER,
      to: rows[0].email,
      subject: "Your tickets are confirmed",
      text,
      html,
      attachments
    });

    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error(e);
    // Un-claim so it can be retried
    await db.from("bookings").update({ emailed: false }).eq("booking_batch_id", batchId);
    return res.status(500).json({ error: "Email failed" });
  }
};