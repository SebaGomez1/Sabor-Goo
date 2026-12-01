import { waitUntil } from '@vercel/functions';
export const maxDuration = 60;
import { renderMenuReelVideo } from '@/lib/reel-renderer';
import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabase';
import { verifyCronSecret } from '@/lib/auth';
import { getMontevideoNow } from '@/lib/logistics';

async function runEngine1Background() {
  try {
  const supabase = getSupabaseAdmin();
  const { data: settings } = await supabase.from('app_settings').select('*').eq('id', 1).single();

  if (!settings?.engines_enabled) {
    return NextResponse.json({ skipped: true, reason: 'engines_disabled' });
  }

  // Jitter seguro anti-baneo (1.5 a 4.5 segundos)
  const jitterMs = 1500 + Math.floor(Math.random() * 3000);
  await new Promise((r) => setTimeout(r, jitterMs));

  const uyNow = getMontevideoNow();
  const isNightWarmup = uyNow.hour >= 2 && uyNow.hour < 11;

  // Verificar si estamos en Modo Emergencia (13:00 a 21:00 hs UY sin alcanzar meta diaria)
  const { count: todayOrdersCount } = await supabase
    .from('orders')
    .select('*', { count: 'exact', head: true })
    .eq('delivery_date', uyNow.isoDate)
    .in('order_status', ['confirmed', 'preparing', 'on_the_way', 'delivered']);

  const isEmergency =
    settings.emergency_mode_forced ||
    ((uyNow.hour >= 17 && uyNow.hour < 24) &&
      (todayOrdersCount ?? 0) < (settings.daily_order_goal || 35));

  const batchLimit = isEmergency ? 2 : 1;

  // Asegurar que haya contenido listo en cola; si falta, invocar Cerebro Multimedia
  const { data: readyReels } = await supabase
    .from('media_reels_queue')
    .select('*')
    .eq('status', 'ready')
    .order('created_at', { ascending: true })
    .limit(batchLimit);

  let reelsToPublish = readyReels || [];

  if (reelsToPublish.length === 0) {
    const baseUrl = (process.env.NEXT_PUBLIC_APP_URL && !process.env.NEXT_PUBLIC_APP_URL.includes('localhost') ? process.env.NEXT_PUBLIC_APP_URL : 'https://sabor-goo.vercel.app').replace(/\/$/, '');
    const secret = process.env.CRON_SECRET || '';
    const genRes = await fetch(`${baseUrl}/api/media-brain/generate`, {
      method: 'POST',
      headers: { 'x-cron-secret': secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (genRes.ok) {
      const genData = await genRes.json();
      if (genData.reel) reelsToPublish = [genData.reel];
    }
  }
  const { data: activeMenus } = await supabase
    .from('menus')
    .select('id, title, price_uyu, description, image_url')
    .eq('is_active', true);

  const hashtags = [
    '#ChiviteriaMaldonado',
    '#ChivitoUruguayo',
    '#SaborGoo',
    '#MaldonadoUruguay',
    ...(isEmergency ? ['#PuntaDelEste', '#PlayaMansa'] : []),
    '#DeliveryMaldonado',
    '#ChivitoAlInstante',
  ];

  for (const reel of reelsToPublish) {
    const matchedMenu =
      (activeMenus || []).find((m) =>
        reel.script_text?.toLowerCase().includes((m.title || '').toLowerCase())
      ) ||
      (activeMenus && activeMenus.length > 0
        ? activeMenus[Math.floor(Math.random() * activeMenus.length)]
        : null);

        let renderedVideoUrl = ""; if (matchedMenu) { try { const r = await renderMenuReelVideo(matchedMenu, 'https://sabor-goo.vercel.app'); renderedVideoUrl = r.videoUrl; } catch (e: any) { return NextResponse.json({ error: e?.message || String(e) }, { status: 500 }); } }
    const waLink = "https://wa.me/59894820820?text=" + encodeURIComponent("Hola Sabor Goo! Quiero pedir " + (matchedMenu?.title || "un plato") + " (Captado en Redes)");
    const socialCaption = matchedMenu
      ? [
          matchedMenu.title + " ($" + matchedMenu.price_uyu + " UYU) - " + (matchedMenu.description || "Hecho al momento y directo a tu puerta en " + (isEmergency ? "Maldonado y Punta del Este" : "Maldonado") + "."),
          "",
          "Pedilo directo por WhatsApp tocando aca: " + waLink,
          "Comenta PEDIR y te llega el enlace directo a nuestro WhatsApp en automatico y al instante por privado.",
          "",
          hashtags.join(" "),
        ].join("\n")
      : reel.script_text + "\n\nPedilo directo por WhatsApp: " + waLink + "\nComenta PEDIR y te llega el link al instante por privado.\n\n" + hashtags.join(" ");


    // Si hay webhook/API de publicación social conectado, enviarlo con foto, precio y hashtags reales
    const socialWebhook = process.env.SOCIAL_PUBLISHER_WEBHOOK_URL;
    if (socialWebhook) {
      await fetch(socialWebhook, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brand: 'Sabor Goo · Chivetería Maldonado',
          reelId: reel.id,
          script: reel.script_text, videoUrl: renderedVideoUrl || (matchedMenu?.image_url ? "https://sabor-goo.vercel.app"+matchedMenu.image_url : "https://sabor-goo.vercel.app/menus/hamburguesa-clasica.jpg"),
          caption: socialCaption,
          hashtags,
          productTitle: matchedMenu?.title || 'Chivito Completo',
          productPriceUyu: matchedMenu?.price_uyu || null,
          productDescription: matchedMenu?.description || null,
          voiceUrl: `${'https://sabor-goo.vercel.app'}/api/media-brain/voice?reelId=${reel.id}`, productImageUrl: matchedMenu?.image_url || null,
          voiceoverSsml: reel.voiceover_ssml,
          subtitles: reel.subtitles_json,
          videoPrompt: reel.video_prompt,
          mode: isEmergency ? 'emergency_13h' : isNightWarmup ? 'night_warmup' : 'normal',
        }),
      }).catch(() => null);
    }

    await supabase
      .from('media_reels_queue')
      .update({ status: 'published', published_at: new Date().toISOString() })
      .eq('id', reel.id);
  }

  const mode = isEmergency ? 'emergency_13h' : isNightWarmup ? 'night_warmup' : 'normal';
  await supabase.from('engine_logs').insert({
    engine_name: 'Motor 1 · Publicador Multi-Red',
    mode,
    action_summary: `Publicados ${reelsToPublish.length} Reel(s) HD verticales (${mode}). Pedidos hoy: ${todayOrdersCount ?? 0}/${settings.daily_order_goal}.`,
    metadata: { publishedIds: reelsToPublish.map((r) => r.id), jitterMs },
  });

  return NextResponse.json({
    ok: true,
    mode,
    publishedCount: reelsToPublish.length,
  });
  } catch (err) { const sb = getSupabaseAdmin(); await sb.from("engine_logs").insert({ engine_name: "Motor 1 - Error", mode: "error", action_summary: String(err).slice(0, 240) }); return NextResponse.json({ error: String(err) }, { status: 500 }); }
}

export async function GET(req: NextRequest) { if (!verifyCronSecret(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); waitUntil(runEngine1Background()); return NextResponse.json({ ok: true, queued: true }); }
export async function POST(req: NextRequest) { return GET(req); }
