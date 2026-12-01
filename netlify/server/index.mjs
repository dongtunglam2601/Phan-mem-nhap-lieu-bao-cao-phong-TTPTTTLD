// Máy chủ Netlify: phân tích thông tin thị trường lao động bằng AI (Netlify AI Gateway).
// Chỉ nhận yêu cầu từ người dùng đã đăng nhập: mã phiên được kiểm tra lại với máy chủ dữ liệu Apps Script.
import Anthropic from "@anthropic-ai/sdk";

const anthropic = new Anthropic();
const DATA_API =
  "https://script.google.com/macros/s/AKfycbwleji4DDA34LjJZW3BlZ9erDReTSTEYBZ2P-eLYpNNfW0JHoSe52ireUj3HxOA5rdMGA/exec";
const MODEL = "claude-sonnet-5-5";

const json = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// cache ngắn để không phải gọi Apps Script mỗi lần bấm
const okTokens = new Map();
async function verifyToken(t) {
  const hit = okTokens.get(t);
  if (hit && hit > Date.now()) return true;
  try {
    const r = await fetch(DATA_API, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ a: "get", t, c: "settings", id: "cfg" }),
      signal: AbortSignal.timeout(12000),
    });
    const j = await r.json();
    if (j && j.ok) {
      okTokens.set(t, Date.now() + 10 * 60e3);
      if (okTokens.size > 500) okTokens.delete(okTokens.keys().next().value);
      return true;
    }
  } catch (e) {
    console.error("verifyToken", e);
  }
  return false;
}

const SYSTEM = `Bạn là chuyên gia phân tích, dự báo thị trường lao động của Phòng Thông tin và Phân tích thị trường lao động, Trung tâm Dịch vụ việc làm Quảng Trị (Việt Nam).
Nhiệm vụ: đọc số liệu tổng hợp (JSON) do hệ thống nhập liệu cung cấp và viết phần phân tích bằng tiếng Việt, văn phong hành chính – báo cáo, ngắn gọn, có số liệu dẫn chứng.
Quy ước: năm báo cáo tính từ 08/12 năm trước đến 07/12; tháng báo cáo tính từ ngày 08 tháng trước đến ngày 07 tháng đó (ký hiệu T{tháng}/{năm}). "Cầu" = nhu cầu tuyển dụng doanh nghiệp thu thập được; "Cung" = người lao động đăng ký tìm việc qua Trung tâm. Dự báo trong dữ liệu được tính bằng phương pháp làm trơn hàm mũ Holt kết hợp mùa vụ.
Yêu cầu:
- Chỉ dựa trên số liệu được cung cấp, không bịa số. Nếu dữ liệu ít hoặc thiếu, nói rõ hạn chế.
- Có thể nêu yếu tố mùa vụ phổ biến ở Việt Nam (trước/sau Tết Nguyên đán, mùa tốt nghiệp, cuối năm) như giả thiết cần kiểm chứng.
- Trình bày dạng văn bản thuần, dùng tiêu đề bắt đầu bằng "## " và gạch đầu dòng "- ", không dùng bảng.
Cấu trúc:
## 1. Đánh giá chung
## 2. Cầu lao động
## 3. Cung lao động
## 4. Hiệu quả kết nối cung – cầu
## 5. Dự báo 3 tháng tới
## 6. Khả năng hoàn thành kế hoạch năm
## 7. Khuyến nghị, giải pháp`;

async function analyze(req) {
  if (req.method !== "POST") return json({ ok: false, msg: "Chỉ hỗ trợ POST" }, 405);
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, msg: "Dữ liệu gửi lên không hợp lệ" }, 400);
  }
  const t = body && body.t;
  if (typeof t !== "string" || !t || t.length > 300 || !body.data || typeof body.data !== "object")
    return json({ ok: false, msg: "Thiếu thông tin phiên đăng nhập hoặc số liệu" }, 400);
  if (!(await verifyToken(t)))
    return json({ ok: false, msg: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại rồi thử lại." }, 401);

  const data = JSON.stringify(body.data);
  if (data.length > 120000) return json({ ok: false, msg: "Số liệu gửi lên quá lớn" }, 413);

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const s = await anthropic.messages.create({
          model: MODEL,
          max_tokens: 3000,
          system: SYSTEM,
          messages: [
            {
              role: "user",
              content: `Số liệu tổng hợp thị trường lao động (JSON):\n${data}\n\nHãy phân tích và dự báo theo cấu trúc đã nêu.`,
            },
          ],
          stream: true,
        });
        for await (const ev of s) {
          if (ev.type === "content_block_delta" && ev.delta.type === "text_delta")
            controller.enqueue(enc.encode(ev.delta.text));
        }
      } catch (e) {
        console.error("AI error", e);
        controller.enqueue(enc.encode("\n\n[Không hoàn tất được phân tích AI, vui lòng thử lại sau.]"));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export default async (req) => {
  const { pathname } = new URL(req.url);
  if (pathname === "/api/ai/phan-tich") return analyze(req);
  return json({ ok: false, msg: "Không tìm thấy" }, 404);
};

export const config = { path: "/api/*" };
