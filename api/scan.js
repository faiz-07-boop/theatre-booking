const { createClient } = require("@supabase/supabase-js");
const crypto = require("crypto");

/* Must match SHOW.id in book.html */
const SHOW_ID = "Screen 2";

const pretty = id => id.replace("EX-", "Executive ").replace("EL-", "Elite ");
const same = (a, b) => {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!process.env.STAFF_PASSWORD) return res.status(500).json({ error: "Server not set up" });

  const { password, ticketId, mode } = req.body || {};
  if (!same(password || "", process.env.STAFF_PASSWORD)) return res.status(401).json({ error: "Wrong password" });
  if (mode === "login") return res.status(200).json({ ok: true });

  const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);

  // Booking numbers for the scanner screen
  if (mode === "stats") {
    const base = () => db.from("bookings").select("ticket_id", { count: "exact", head: true }).eq("show_id", SHOW_ID);
    const [all, used] = await Promise.all([base(), base().eq("status", "used")]);
    if (all.error || used.error) { console.error(all.error || used.error); return res.status(500).json({ error: "Database error" }); }
    return res.status(200).json({ total: all.count, used: used.count, pending: all.count - used.count });
  }

  if (typeof ticketId !== "string" || !/^[0-9a-f-]{36}$/i.test(ticketId.trim())) {
    return res.status(200).json({ result: "invalid" });
  }
  const id = ticketId.trim().toLowerCase();

  // One atomic step: only an unused ticket can be marked used
  const { data, error } = await db.from("bookings")
    .update({ status: "used", used_at: new Date().toISOString() })
    .eq("ticket_id", id).eq("show_id", SHOW_ID).eq("status", "unused")
    .select("seat,name");
  if (error) { console.error(error); return res.status(500).json({ error: "Database error" }); }

  if (data && data.length) {
    return res.status(200).json({ result: "valid", seat: pretty(data[0].seat), name: data[0].name });
  }

  const { data: found } = await db.from("bookings")
    .select("seat,name,status,used_at,show_id").eq("ticket_id", id).limit(1);
  if (!found || !found.length || found[0].show_id !== SHOW_ID) return res.status(200).json({ result: "invalid" });
  return res.status(200).json({
    result: "used", seat: pretty(found[0].seat), name: found[0].name, usedAt: found[0].used_at
  });
};