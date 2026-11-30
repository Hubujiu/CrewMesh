import { profileAvatarImageLimit, profileAvatarPrefix, profileAvatarSize, profileAvatarUploadLimit } from '../../shared/profile-avatar'

// Inspect dimensions before decoding, avoiding very large image allocations.
export async function normalizeProfileAvatar(file: File): Promise<string> {
  const bitmap = await readProfileImage(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = profileAvatarSize
    const context = canvas.getContext('2d')
    if (!context) throw new Error('无法处理此图片。')
    const side = Math.min(bitmap.width, bitmap.height)
    context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, profileAvatarSize, profileAvatarSize)
    return encodeProfileAvatar(canvas)
  } finally { bitmap.close() }
}

export function encodeProfileAvatar(canvas: HTMLCanvasElement): string {
  const image = canvas.toDataURL('image/png')
  if (!image.startsWith(profileAvatarPrefix) || image.length > profileAvatarPrefix.length + Math.ceil(profileAvatarImageLimit / 3) * 4) throw new Error('处理后的头像过大。')
  return image
}

export async function readProfileImage(file: File): Promise<ImageBitmap> {
  if (!file.size || file.size > profileAvatarUploadLimit) throw new Error('请选择不超过 5 MB 的 PNG、JPEG 或 WebP 图片。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let width = 0, height = 0
  let mime = ''
  const ascii = (offset: number, length: number) => String.fromCharCode(...bytes.subarray(offset, offset + length))
  if (bytes.length >= 24 && ascii(0, 8) === '\x89PNG\r\n\x1a\n' && ascii(12, 4) === 'IHDR') {
    mime = 'image/png'; width = view.getUint32(16); height = view.getUint32(20)
  } else if (bytes.length >= 30 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
    mime = 'image/webp'
    const chunk = ascii(12, 4)
    if (chunk === 'VP8X') { width = 1 + view.getUint8(24) + (view.getUint8(25) << 8) + (view.getUint8(26) << 16); height = 1 + view.getUint8(27) + (view.getUint8(28) << 8) + (view.getUint8(29) << 16) }
    else if (chunk === 'VP8 ' && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) { width = view.getUint16(26, true) & 0x3fff; height = view.getUint16(28, true) & 0x3fff }
    else if (chunk === 'VP8L' && bytes[20] === 0x2f) { const bits = view.getUint32(21, true); width = (bits & 0x3fff) + 1; height = ((bits >>> 14) & 0x3fff) + 1 }
  } else if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    mime = 'image/jpeg'
    let offset = 2
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 0xff) break
      while (offset < bytes.length && bytes[offset] === 0xff) offset++
      const marker = bytes[offset++]
      if (marker === 0xd9 || marker === 0xda) break
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue
      if (offset + 2 > bytes.length) break
      const length = view.getUint16(offset)
      if (length < 2 || offset + length > bytes.length) break
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7) { height = view.getUint16(offset + 3); width = view.getUint16(offset + 5); break }
      offset += length
    }
  }
  if (!width || !height) throw new Error('请选择有效的 PNG、JPEG 或 WebP 图片。')
  if (width > 4096 || height > 4096 || width * height > 16_000_000) throw new Error('图片尺寸不能超过 4096 像素或 1600 万像素。')
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }))
  if (!bitmap.width || !bitmap.height || bitmap.width > 4096 || bitmap.height > 4096 || bitmap.width * bitmap.height > 16_000_000) {
    bitmap.close()
    throw new Error('图片尺寸过大。')
  }
  return bitmap
}
