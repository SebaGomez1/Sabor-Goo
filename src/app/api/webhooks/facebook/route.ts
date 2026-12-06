import { NextRequest, NextResponse } from 'next/server';
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  if (searchParams.get('hub.mode') === 'subscribe' && searchParams.get('hub.verify_token') === (process.env.WHATSAPP_VERIFY_TOKEN || 'SaborGooWa2026')) {
    return new NextResponse(searchParams.get('hub.challenge') || '', { status: 200 });
  }
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const token = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
    for (const e of body?.entry || []) {
      for (const ch of e?.changes || []) {
        const val = ch?.value;
        if (ch?.field !== 'feed' || val?.item !== 'comment' || val?.verb !== 'add') continue;
        const commentId = val?.comment_id;
        const msgText = String(val?.message || '').toUpperCase();
        if (!commentId || !msgText.includes('PEDIR') || !token) continue;
        const waUrl = 'https://wa.me/59892202882?text=' + encodeURIComponent('Hola Sabor Goo! Quiero hacer un pedido (Captado en Facebook)');
        const reply = 'Hola! Toca aca para pedir al instante por WhatsApp: ' + waUrl;
        await fetch('https://graph.facebook.com/v21.0/me/messages', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({ recipient: { comment_id: commentId }, message: { text: reply } }),
        });
      }
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 200 });
  }
}

