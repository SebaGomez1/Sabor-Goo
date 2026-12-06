import { NextRequest, NextResponse } from 'next/server';
import { sendPushToAllAdmins } from '@/lib/push';

export async function GET(req: NextRequest) {
  const {searchParams} = new URL(req.url);
  const mode = searchParams.get('hub.mode');
  const token = searchParams.get('hub.verify_token');
  const challenge = searchParams.get('hub.challenge');
  const expected = process.env.WHATSAPP_VERIFY_TOKEN || 'SaborGooWa2026';
  if (mode === 'subscribe' && token === expected) {
    return new NextResponse(challenge || '', { status: 200 });
  }
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const entries = body?.entry || [];
    for (const entry of entries) {
      const changes = entry?.changes || [];
      for (const ch of changes) {
        const val = ch?.value;
        const messages = val?.messages || [];
        const contacts = val?.contacts || [];
        for (const msg of messages) {
          const text = String(msg?.text?.body || '');
          const from = String(msg?.from || '');
          const name = contacts[0]?.profile?.name || from || 'Cliente';
          const low = text.toLowerCase();
          let source = 'WhatsApp';
          if (low.includes('instagram')) source = 'Instagram';
          else if (low.includes('facebook')) source = 'Facebook';
          else if (low.includes('youtube')) source = 'YouTube';
          else if (low.includes('sabor goo') || low.includes('web')) source = 'Web Sabor Goo';
          else if (low.includes('redes')) source = 'Redes Sociales';

          await sendPushToAllAdmins({
            title: `Mensaje WhatsApp desde ${source}`,
            body: `${name} (${from}): ${text.slice(0, 120)}`,
            url: '/admin',
            playAlertSound: true,
            tag: `wa-${msg?.id || Date.now()}`,
          });
        }
      }
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 200 });
  }
}

