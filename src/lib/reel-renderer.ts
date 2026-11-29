import sharp from 'sharp';
// @ts-nocheck
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFileSync, spawnSync } from 'child_process';
import ffmpegPath from 'ffmpeg-static';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { getSupabaseAdmin } from '@/lib/supabase';

export interface MenuForReel {
  id?: string | number;
  title: string;
  description?: string | null;
  price_uyu?: number | string | null;
  image_url?: string | null;
}

function buildDynamicHook(title: string): string {
  const t = title.toLowerCase();
  if (t.includes('chivito')) return '¿Tenés ganas de un buen chivito el día de hoy?';
  if (t.includes('pizza') || t.includes('muzza') || t.includes('fugazzeta')) return '¿Tenés ganas de una buena pizza el día de hoy?';
  if (t.includes('hamburguesa') || t.includes('burger')) return '¿Tenés ganas de una buena hamburguesa el día de hoy?';
  if (t.includes('milanesa') || t.includes('napolitana')) return '¿Tenés ganas de una buena milanesa el día de hoy?';
  if (t.includes('empanada')) return '¿Tenés ganas de unas buenas empanadas el día de hoy?';
  return '¿Tenés ganas de comer algo bien rico el día de hoy?';
}

export async function renderMenuReelVideo(menu: MenuForReel, appBaseUrl: string): Promise<{ videoUrl: string; scriptText: string }> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sabor-reel-'));
  try {
    const rawImg = menu.image_url || '/menus/chivito-pan.jpg';
    const imgUrl = rawImg.startsWith('http') ? rawImg : `${appBaseUrl.replace(/\/$/, '')}${rawImg.startsWith('/') ? '' : '/'}${rawImg}`;
    const imgPath = path.join(workDir, 'dish.jpg');
    const imgRes = await fetch(imgUrl);
    if (!imgRes.ok) throw new Error(`No se pudo descargar imagen: ${imgUrl}`);
    fs.writeFileSync(imgPath, Buffer.from(await imgRes.arrayBuffer()));

    const cleanDesc = (menu.description || 'Preparado al momento con ingredientes frescos').trim();
    const descSents = cleanDesc.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
    const priceStr = menu.price_uyu ? String(menu.price_uyu) : '';
    const sents = [
      buildDynamicHook(menu.title),
      'Mirá esto.',
      `En Sabor Goo, te traemos ${menu.title}:`,
      ...descSents,
      ...(priceStr ? [`Por solo ${priceStr} pesos.`] : []),
      '¡Entrá ya a nuestra web y pedilo ahora!',
    ];
    const scriptText = sents.join(' ');
    const ffmpeg = ffmpegPath || 'ffmpeg';
    const fontFile = path.resolve(process.cwd(), 'public/fonts/impact.ttf').replace(/\\/g, '/').replace(':', '\\:');

    const words: { text: string; disp: string; start: number; end: number }[] = [];
    let cursor = 0;
    const concatList: string[] = [];

    for (let si = 0; si < sents.length; si++) {
      const sub = path.join(workDir, `s${si}`);
      fs.mkdirSync(sub, { recursive: true });
      const tts = new MsEdgeTTS();
      await tts.setMetadata('es-ES-AlvaroNeural', OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const spoken = sents[si].replace(/Sabor\s*Goo/gi, 'Sabor Gou');
      const { audioFilePath } = await tts.toFile(sub, spoken, { rate: '-8%', pitch: '+4Hz' });
      const trimPath = path.join(sub, 'trim.mp3').replace(/\\/g, '/');
      execFileSync(ffmpeg, ['-y', '-i', audioFilePath, '-af', 'silenceremove=start_periods=1:start_silence=0.02:start_threshold=-40dB:stop_periods=-1:stop_duration=0.35:stop_threshold=-40dB', trimPath]);
      const probe = spawnSync(ffmpeg, ['-i', trimPath], { encoding: 'utf8' }).stderr || '';
      const m = probe.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
      const dur = m ? (+(m?.[1]||0)*3600 + +(m?.[2]||0)*60 + +(m?.[3]||0)) : 1.8;
      const ws = sents[si].split(/\s+/).filter(Boolean);
      const syl = (w: string) => (/^\d+$/.test(w) ? 5 : Math.max(2, w.replace(/[^a-zA-Z0-9\u00C0-\u017F]/g, '').length)) + (w.endsWith(',') ? 2 : 0);
      const totC = ws.reduce((a, w) => a + syl(w), 0);
      let cur = cursor;
      const tailTrim = si >= sents.length - 2 ? 0.42 : 0.25;
      const span = Math.max(0.25, dur - tailTrim);
      ws.forEach((w) => {
        const d = (syl(w) / totC) * span;
        const disp = w.toUpperCase().replace(/^PESOS/, '$');
        words.push({ text: w, disp, start: cur, end: cur + d });
        cur += d;
      });
      cursor += dur;
      concatList.push(`file '${trimPath}'`);
    }

    const listPath = path.join(workDir, 'list.txt');
    const fullAudioPath = path.join(workDir, 'full.mp3');
    fs.writeFileSync(listPath, concatList.join('\n'));
    execFileSync(ffmpeg, ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c:a', 'libmp3lame', '-q:a', '2', fullAudioPath]);

    const lines: typeof words[] = [];
    let curLine: typeof words = [];
    words.forEach((w) => {
      const curLen = curLine.map((x) => x.disp).join(' ').length;
      if (curLen + w.disp.length > 18 && curLine.length > 0) { lines.push(curLine); curLine = []; }
      curLine.push(w);
    });
    if (curLine.length) lines.push(curLine);

    const blocks: typeof lines[] = [];
    for (let i = 0; i < lines.length; i += 3) blocks.push(lines.slice(i, i + 3));

      const outVideoPath = path.join(workDir, 'reel.mp4');
  const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ffInputs: string[] = ['-y', '-loop', '1', '-i', imgPath, '-i', fullAudioPath];
  const complex: string[] = [
    '[0:v]scale=1080:720:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:460:color=#0B0F19[v0]',
  ];
  let prev = 'v0';

    const fontB64 = fs.existsSync(path.join(process.cwd(), 'public/fonts/impact.ttf'))
    ? fs.readFileSync(path.join(process.cwd(), 'public/fonts/impact.ttf')).toString('base64')
    : '';

  const makeSvg = (blk?: typeof lines) => {
    let body = fontB64
      ? `<defs><style>@font-face{font-family:'Imp';src:url('data:font/ttf;base64,${fontB64}');}</style></defs>`
      : '';
    body += `<text x="540" y="215" text-anchor="middle" font-family="Imp, sans-serif" font-size="115" fill="#FACC15" stroke="#000000" stroke-width="10" paint-order="stroke">SABOR GOO</text>`;
    body += `<text x="540" y="295" text-anchor="middle" font-family="Imp, sans-serif" font-size="56" fill="#FFFFFF" stroke="#000000" stroke-width="7" paint-order="stroke">MALDONADO</text>`;
    (blk || []).forEach((lineWords, li) => {
      const baseY = 1360 + li * 165;
      const tspans = lineWords
        .map((wo, idx) => `<tspan fill="${idx % 2 === 0 ? '#FFFFFF' : '#FACC15'}">${escXml(wo.disp)}</tspan>`)
        .join(' ');
      body += `<text x="540" y="${baseY}" text-anchor="middle" font-family="Imp, sans-serif" font-size="76" stroke="#000000" stroke-width="12" paint-order="stroke">${tspans}</text>`;
    });
    return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://w3.org" width="1080" height="1920" viewBox="0 0 1080 1920">${body}</svg>`, 'utf8');
  };


  if (blocks.length === 0) {
    const pngPath = path.join(workDir, 'ov_0.png');
    await sharp(makeSvg()).png().toFile(pngPath);
    ffInputs.push('-i', pngPath);
    complex.push(`[${prev}][2:v]overlay=0:0[vout]`);
  } else {
    for (let bi = 0; bi < blocks.length; bi++) {
      const blk = blocks[bi];
      const startT = (blk[0]?.[0]?.start ?? 0).toFixed(3);
      const endT = (blocks[bi + 1]?.[0]?.[0]?.start ?? cursor + 1).toFixed(3);
      const pngPath = path.join(workDir, `ov_${bi}.png`);
      await sharp(makeSvg(blk)).png().toFile(pngPath);
      const inIdx = bi + 2;
      const next = bi === blocks.length - 1 ? 'vout' : `v${bi + 1}`;
      ffInputs.push('-i', pngPath);
      complex.push(`[${prev}][${inIdx}:v]overlay=0:0:enable='between(t,${startT},${endT})'[${next}]`);
      prev = next;
    }
  }

  execFileSync(ffmpeg, [
    ...ffInputs,
    '-filter_complex', complex.join(';'),
    '-map', '[vout]',
    '-map', '1:a',
    '-c:v', 'libx264',
    '-tune', 'stillimage',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-shortest',
    outVideoPath,
  ]);

    const supabase = getSupabaseAdmin();
    await supabase.storage.createBucket('reels-videos', { public: true }).catch(() => null);
    const fileName = `reel-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp4`;
    const videoBuffer = fs.readFileSync(outVideoPath);
    const { error: upErr } = await supabase.storage.from('reels-videos').upload(fileName, videoBuffer, { contentType: 'video/mp4', upsert: true });
    if (upErr) throw upErr;
    const { data: pub } = supabase.storage.from('reels-videos').getPublicUrl(fileName);
    return { videoUrl: pub.publicUrl, scriptText };
  } finally { fs.rmSync(workDir, { recursive: true, force: true }); }
}
