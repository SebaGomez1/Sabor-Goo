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

function buildDynamicHook(title: string, isEmergency = false): string {
  const t = title.toLowerCase();
  const loc = isEmergency ? " y estas en Maldonado o Punta del Este?" : " y estas en Maldonado?";
  if (t.includes("chivito")) return "Tenes ganas de un buen chivito el dia de hoy" + loc;
  if (t.includes("pizza") || t.includes("muzza") || t.includes("fugazzeta")) return "Tenes ganas de una buena pizza el dia de hoy" + loc;
  if (t.includes("hamburguesa") || t.includes("burger")) return "Tenes ganas de una buena hamburguesa el dia de hoy" + loc;
  if (t.includes("milanesa") || t.includes("napolitana")) return "Tenes ganas de una buena milanesa el dia de hoy" + loc;
  if (t.includes("empanada")) return "Tenes ganas de unas buenas empanadas el dia de hoy" + loc;
  return "Tenes ganas de comer algo bien rico el dia de hoy" + loc;
}

export async function renderMenuReelVideo(menu: MenuForReel, appBaseUrl: string, isEmergency = false): Promise<{ videoUrl: string; scriptText: string }> {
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
      buildDynamicHook(menu.title, isEmergency),
      'Mirá esto.',
      `En Sabor Goo, te traemos ${menu.title}:`,
      ...descSents,
      ...(priceStr ? [`Por solo ${priceStr} pesos.`] : []),
      "Toca el enlace de WhatsApp en la descripcion para pedir directo, o comenta la palabra PEDIR y te cae el link en automatico y al instante por privado.",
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
  const pangoFont = path.join(process.cwd(), 'public', 'fonts', 'impact.ttf');
  const escPango = (s: string) => Array.from(s).map(c => /[a-zA-Z0-9 ]/.test(c) ? c : String.fromCharCode(38) + String.fromCharCode(35) + c.charCodeAt(0) + String.fromCharCode(59)).join(String());

  const renderOverlayPng = async (outPng: string, subMarkup?: string) => {
    const layers: any[] = [];
    const topBuf = await sharp({
      text: {
        text: `<span foreground="#FACC15" size="68000" weight="bold">SABOR GOO</span>\n<span foreground="#FFFFFF" size="34000" weight="bold">MALDONADO</span>`,
        fontfile: pangoFont,
        rgba: true,
        align: 'center',
      },
    }).png().toBuffer();
    const topMeta = await sharp(topBuf).metadata();
    layers.push({ input: topBuf, top: 140, left: Math.max(0, Math.round((1080 - (topMeta.width || 600)) / 2)) });

    if (subMarkup) {
      const subBuf = await sharp({
        text: {
          text: subMarkup,
          fontfile: pangoFont,
          rgba: true,
          align: 'center',
          width: 960,
        },
      }).png().toBuffer();
      const subMeta = await sharp(subBuf).metadata();
      layers.push({ input: subBuf, top: 1320, left: Math.max(0, Math.round((1080 - (subMeta.width || 800)) / 2)) });
    }

    await sharp({
      create: { width: 1080, height: 1920, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    }).composite(layers).png().toFile(outPng);
  };

  const ffInputs: string[] = ['-y', '-loop', '1', '-i', imgPath, '-i', fullAudioPath];
  const complex: string[] = [
    '[0:v]scale=1080:720:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:460:color=#0B0F19[v0]',
  ];
  let prev = 'v0';

  if (blocks.length === 0) {
    const pngPath = path.join(workDir, 'ov_0.png');
    await renderOverlayPng(pngPath);
    ffInputs.push('-i', pngPath);
    complex.push(`[$prev][2:v]overlay=0:0[vout]`);
  } else {
    for (let bi = 0; bi < blocks.length; bi++) {
      const blk = blocks[bi];
      const startT = (blk[0]?.[0]?.start ?? 0).toFixed(3);
      const endT = (blocks[bi + 1]?.[0]?.[0]?.start ?? cursor + 1).toFixed(3);
      const markup = blk
        .map((lw) =>
          lw
            .map((wo, idx) => `<span foreground="${idx%2===0?'#FFFFFF':'#FACC15'}" size="48000" weight="bold">${escPango(wo.disp)}</span>`)
            .join(' ')
        )
        .join('\\n');
      const pngPath = path.join(workDir, `ov_${bi}.png`);
      await renderOverlayPng(pngPath, markup);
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

