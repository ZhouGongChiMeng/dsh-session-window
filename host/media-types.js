/** Shared media filename patterns and MIME map for images and playable audio/video. */
export const MEDIA_FILE_PATTERN = /^[a-f0-9]{64}\.(png|jpeg|jpg|webp|gif|bmp)$/
export const MEDIA_PLAYABLE_PATTERN = /^[a-f0-9]{64}\.(mp3|wav|m4a|ogg|mp4|webm|mov)$/
export const MEDIA_ANY_PATTERN = /^[a-f0-9]{64}\.(png|jpeg|jpg|webp|gif|bmp|mp3|wav|m4a|ogg|mp4|webm|mov)$/
export const MEDIA_REF_RE = /\/media\/([a-f0-9]{64}\.(?:png|jpe?g|webp|gif|bmp|mp3|wav|m4a|ogg|mp4|webm|mov))/gi
export const MEDIA_NAME_RE = /^[a-f0-9]{64}\.(?:png|jpe?g|webp|gif|bmp|mp3|wav|m4a|ogg|mp4|webm|mov)$/i

export const MEDIA_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
}
