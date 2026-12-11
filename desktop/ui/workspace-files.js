const maxOriginal = 8 * 1024 * 1024;
const originalTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

export function validOriginal(value) {
  if (typeof value !== 'string' || value.length > 32 + 4 * Math.ceil(maxOriginal / 3)) return false;
  return /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export async function originalFromFile(file) {
  if (!file.size || file.size > maxOriginal || !originalTypes.has(file.type)) throw Error('badImage');
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ascii = String.fromCharCode(...header);
  const mime = header[0] === 255 && header[1] === 216 && header[2] === 255 ? 'image/jpeg'
    : ascii.startsWith('RIFF') && ascii.endsWith('WEBP') ? 'image/webp'
    : ascii.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png' : '';
  if (mime !== file.type) throw Error('badImage');
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reader.onabort = () => reject(Error('badImage'));
    reader.readAsDataURL(file);
  });
  const source = new Image();
  try {
    await new Promise((resolve, reject) => {
      source.onload = resolve;
      source.onerror = () => reject(Error('badImage'));
      source.src = url;
    });
    const {naturalWidth: width, naturalHeight: height} = source;
    if (!width || !height || Math.max(width, height) > 16384 || width * height > 40_000_000) throw Error('badImage');
    await source.decode();
    return url;
  } finally { source.removeAttribute('src'); }
}
