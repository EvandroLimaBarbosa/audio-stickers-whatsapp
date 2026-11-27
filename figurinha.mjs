import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';

const run = promisify(execFile);
const MAX_DURATION = 5;
const seconds = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const imageExtensions = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.avif']);
const cropAnchors = new Map([
  ['centro', [0.5, 0.5]],
  ['esquerda', [0, 0.5]],
  ['direita', [1, 0.5]],
  ['topo', [0.5, 0]],
  ['baixo', [0.5, 1]],
]);
const help = `Uso: node figurinha.mjs "video.mp4" [opções]
     node figurinha.mjs "foto.jpg" --audio "fala.mp3" [opções]

  --inicio SEGUNDOS   Início do vídeo ou, com uma foto, do áudio (padrão: 0)
  --duracao SEGUNDOS  Duração de 0,5 a ${MAX_DURATION} segundos (padrão: ${MAX_DURATION})
  --audio ARQUIVO     Som para a foto ou substituto do áudio do vídeo
  --formato MODO      quadrado (recortado, padrão) ou normal (proporção original)
  --alinhar POSIÇÃO   centro (padrão), esquerda, direita, topo, baixo ou 0 a 100
  --enviar            Envia a figurinha com som para a sua própria conversa
  --ajuda             Mostra esta ajuda`;

async function mediaTool(command, args) {
  try {
    return (await run(command, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024 })).stdout;
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Instale ${command} e adicione-o ao PATH.`);
    throw new Error(`${command}: ${error.stderr?.trim() || error.message}`);
  }
}

async function probe(path) {
  if (!(await stat(path)).isFile()) throw new Error(`Escolha um arquivo local: ${path}`);
  return JSON.parse(await mediaTool('ffprobe', [
    '-v', 'error', '-show_streams', '-show_format', '-of', 'json', path,
  ]));
}

async function openAnimation(path, extension) {
  if (extension !== '.webp' && extension !== '.gif') return null;
  let sharp;
  try {
    ({ default: sharp } = await import('sharp'));
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error('Para abrir WebP e GIF, execute npm ci na pasta do projeto.');
    }
    throw error;
  }
  const image = sharp(path, { animated: true });
  const { pages } = await image.metadata();
  return pages > 1 ? image : null;
}

function getFramingFilters(format, alignment) {
  if (format === 'normal') {
    if (alignment !== undefined) throw new Error('--alinhar só funciona com o formato quadrado.');
    return ['scale=512:512:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1'];
  }

  const anchor = (alignment ?? 'centro').trim().toLowerCase();
  const percent = Number(anchor.replace(/%$/, '').replace(',', '.'));
  const position = cropAnchors.get(anchor) ?? (
    /^\d+(?:[.,]\d+)?%?$/.test(anchor) && percent <= 100 ? [percent / 100, percent / 100] : null
  );
  if (!position) throw new Error('--alinhar deve ser centro, esquerda, direita, topo, baixo ou um número de 0 a 100.');

  const [x, y] = position;
  // Account for non-square input pixels so the cut is square on display.
  return [
    `crop=w='max(1,min(iw,ih/sar))':h='max(1,min(ih,iw*sar))':x=(iw-ow)*${x}:y=(ih-oh)*${y}:exact=1`,
    'scale=512:512',
    'setsar=1',
  ];
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      inicio: { type: 'string', default: '0' },
      duracao: { type: 'string', default: String(MAX_DURATION) },
      audio: { type: 'string' },
      formato: { type: 'string', default: 'quadrado' },
      alinhar: { type: 'string' },
      enviar: { type: 'boolean' },
      ajuda: { type: 'boolean', short: 'h' },
    },
  });
  if (values.ajuda || process.argv.length === 2) {
    console.log(help);
    return;
  }
  if (positionals.length !== 1) throw new Error('Informe um vídeo ou uma imagem. Use --ajuda para ver as opções.');
  if (values.formato !== 'quadrado' && values.formato !== 'normal') {
    throw new Error('--formato deve ser quadrado ou normal.');
  }
  const framingFilters = getFramingFilters(values.formato, values.alinhar);

  const start = Number(values.inicio.replace(',', '.'));
  const length = Number(values.duracao.replace(',', '.'));
  if (!values.inicio.trim() || !Number.isFinite(start) || start < 0) {
    throw new Error('--inicio precisa ser um número maior ou igual a zero.');
  }
  if (!Number.isFinite(length) || length < 0.5 || length > MAX_DURATION) {
    throw new Error(`--duracao precisa ficar entre 0,5 e ${MAX_DURATION} segundos.`);
  }

  const visualPath = resolve(positionals[0]);
  const extension = extname(visualPath).toLowerCase();
  const isImage = imageExtensions.has(extension);
  const audioPath = values.audio === undefined ? null : resolve(values.audio);
  if (isImage && !audioPath) throw new Error('Para usar uma foto, informe o som com --audio.');

  const animation = await openAnimation(visualPath, extension);
  const visual = animation ? null : await probe(visualPath);
  const picture = animation ? { index: 0 } : visual.streams.find(
    stream => stream.codec_type === 'video' && !stream.disposition?.attached_pic,
  );
  if (!picture) throw new Error('O arquivo precisa conter imagem ou vídeo.');

  const audioSource = audioPath ? await probe(audioPath) : visual;
  const sound = audioSource.streams.find(stream => stream.codec_type === 'audio');
  if (!sound) throw new Error('O arquivo não tem faixa de áudio. Informe um arquivo com som usando --audio.');

  const sourceLength = Number(isImage
    ? sound.duration ?? audioSource.format.duration
    : picture.duration ?? visual.format.duration);
  const mediaType = isImage ? 'áudio' : 'vídeo';
  const available = Number.isFinite(sourceLength) ? sourceLength - start : length;
  const duration = Math.min(length, available);
  if (duration < 0.5) throw new Error(`O trecho precisa ter pelo menos 0,5 segundo de ${mediaType}. Escolha outro início.`);
  if (available > MAX_DURATION) {
    console.warn(`Aviso: há ${seconds.format(available)} s de ${mediaType} a partir do início escolhido. O máximo é ${MAX_DURATION} s por figurinha. Vou usar de ${seconds.format(start)} s a ${seconds.format(start + duration)} s.`);
  }

  const audioInput = audioPath ? ['-ss', String(isImage ? start : 0), '-i', audioPath] : [];
  const filters = [
    ...(isImage && !animation ? ['trim=end_frame=1', `tpad=stop_mode=clone:stop_duration=${duration}`] : []),
    'fps=20', ...framingFilters,
  ];
  const outputRoot = resolve('saida');
  await mkdir(outputRoot, { recursive: true });
  const name = basename(visualPath, extname(visualPath)).slice(0, 40);
  const folder = await mkdtemp(join(outputRoot, `${name}-`));
  const output = join(folder, 'clipe-com-som.mp4');
  const animationPath = join(folder, 'animacao-temporaria.gif');
  try {
    let visualInput = isImage ? ['-i', visualPath] : ['-ss', String(start), '-i', visualPath];
    if (animation) {
      await animation.gif({ loop: 0, effort: 3 }).toFile(animationPath);
      visualInput = ['-ignore_loop', '0', '-i', animationPath];
    }
    await mediaTool('ffmpeg', [
      '-v', 'error', '-nostdin', ...visualInput, ...audioInput,
      '-map', `0:${picture.index}`, '-map', `${audioPath ? 1 : 0}:${sound.index}`,
      '-vf', filters.join(','),
      '-af', 'apad', '-shortest', '-t', String(duration),
      '-map_metadata', '-1', '-map_chapters', '-1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '1', '-ar', '48000', '-movflags', '+faststart', output,
    ]);
    const clip = await probe(output);
    if (!clip.streams.some(stream => stream.codec_type === 'video') ||
        !clip.streams.some(stream => stream.codec_type === 'audio')) {
      throw new Error('O trecho escolhido precisa conter imagem e áudio. Tente outro trecho ou use --audio.');
    }
    if (animation) await rm(animationPath);
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }

  console.log(`Clipe com som: ${output}`);
  if (values.enviar) {
    const { sendToSelf } = await import('./whatsapp.mjs');
    await sendToSelf(output);
  } else {
    console.log('No WhatsApp, vá em Figurinhas → Criar, escolha o clipe e mantenha o áudio original.');
  }
}

main().catch(error => {
  console.error(`Erro: ${error.message}`);
  process.exitCode = 1;
});
