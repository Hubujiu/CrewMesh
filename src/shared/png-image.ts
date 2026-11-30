import { crc32, inflateSync } from 'node:zlib'
import { profileAvatarImageLimit, profileAvatarPrefix, profileAvatarSize } from './profile-avatar.js'

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const pngMetadata = new Map([['sRGB', 1], ['pHYs', 9], ['gAMA', 4], ['cHRM', 32]])

export function validPng(image: string, options: { prefix: string; limit: number; size: number; exactSquare?: boolean }): boolean {
  const { prefix, limit, size, exactSquare } = options
  if (image.length > prefix.length + Math.ceil(limit / 3) * 4 || !image.startsWith(prefix)) return false
  const base64 = image.slice(prefix.length)
  const file = Buffer.from(base64, 'base64')
  if (file.length < 45 || file.length > limit || file.toString('base64') !== base64 || !file.subarray(0, 8).equals(pngSignature)) return false
  if (file.readUInt32BE(8) !== 13 || file.toString('ascii', 12, 16) !== 'IHDR') return false
  const width = file.readUInt32BE(16), height = file.readUInt32BE(20), mode = file[25]
  if (!width || !height || width > size || height > size || (exactSquare && (width !== size || height !== size)) || file[24] !== 8 || (mode !== 2 && mode !== 6) || file[26] || file[27] || file[28]) return false
  const stride = width * (mode === 6 ? 4 : 3) + 1
  const chunks: Buffer[] = []
  const metadata = new Set<string>()
  for (let offset = 8; offset + 12 <= file.length;) {
    const length = file.readUInt32BE(offset), end = offset + 8 + length
    if (end + 4 > file.length || crc32(file.subarray(offset + 4, end)) !== file.readUInt32BE(end)) return false
    const type = file.toString('latin1', offset + 4, offset + 8)
    if (type === 'IDAT') chunks.push(file.subarray(offset + 8, end))
    else if (type === 'IEND') {
      if (length || end + 4 !== file.length || !chunks.length) return false
      try {
        const pixels = inflateSync(Buffer.concat(chunks), { maxOutputLength: stride * height })
        if (pixels.length !== stride * height) return false
        for (let row = 0; row < height; row++) if (pixels[row * stride] > 4) return false
        return true
      } catch { return false }
    } else if (offset !== 8 && (chunks.length || metadata.has(type) || pngMetadata.get(type) !== length)) return false
    else metadata.add(type)
    offset = end + 4
  }
  return false
}

export function validProfileAvatar(image: unknown): image is string {
  return typeof image === 'string' && validPng(image, {
    prefix: profileAvatarPrefix, limit: profileAvatarImageLimit, size: profileAvatarSize, exactSquare: true,
  })
}
