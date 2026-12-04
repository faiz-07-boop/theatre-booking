const nodemailer = require("nodemailer");
const QRCode = require("qrcode");
const { createClient } = require("@supabase/supabase-js");

/* Keep these the same as in book.html */
const SHOW = { title: "വിധികാത്ത് നിൽക്കുന്നവർ", venue: "Majestic Multiplex", date: "Thu, 10 Dec", time: "7:00 PM" };

const pretty = id => id.replace("EX-", "Executive ").replace("EL-", "Elite ");
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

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
    const attachments = [];
    let cards = "";

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const png = await QRCode.toBuffer(r.ticket_id, { width: 300, margin: 2 });
      attachments.push({
        filename: "ticket-" + pretty(r.seat).replace(/\s+/g, "-") + ".png",
        content: png,
        cid: "qr" + i
      });
      cards += `
        <div style="display:inline-block;margin:10px;padding:14px;border:1px solid #ddd;border-radius:12px;text-align:center">
          <img src="cid:qr${i}" width="180" height="180" alt="Ticket QR">
          <div style="font-weight:bold;margin-top:8px">${esc(pretty(r.seat))}</div>
        </div>`;
    }

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#222">
        <h2>${esc(SHOW.title)}</h2>
        <p>${esc(SHOW.venue)} · ${esc(SHOW.date)} · ${esc(SHOW.time)}</p>
        <p>Hi ${esc(rows[0].name)}, your booking is confirmed. Show the QR code for each seat at the entrance. Each code works once.</p>
        <div style="text-align:center">${cards}</div>
        <p style="color:#666;font-size:13px">Free entry. The QR codes are also attached as images.</p>
      </div>`;

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD }
    });

    await transporter.sendMail({
      from: { name: "Show Tickets", address: process.env.GMAIL_USER },
      replyTo: process.env.GMAIL_USER,
      to: rows[0].email,
      subject: "Your tickets are confirmed",
      text:
        "Hi " + rows[0].name + ",\n\n" +
        "Your booking is confirmed for " + SHOW.venue + ", " + SHOW.date + ", " + SHOW.time + ".\n" +
        "Seats: " + rows.map(r => pretty(r.seat)).join(", ") + "\n\n" +
        "Your QR codes are attached to this email. Show one at the entrance for each seat.",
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