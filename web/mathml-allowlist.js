/** Single source of truth for the MathML tags/attributes accepted by both the
 *  client renderer (`window.js`) and the server-side HTML export sanitizer
 *  (`view-export.js`). Keep the two consumers importing this module. */
export const MATHML_NS = 'http://www.w3.org/1998/Math/MathML'

export const MATHML_TAGS = new Set([
  'math', 'mrow', 'mi', 'mn', 'mo', 'mtext', 'mspace', 'ms', 'mfrac', 'msqrt', 'mroot', 'msup', 'msub', 'msubsup',
  'munder', 'mover', 'munderover', 'mmultiscripts', 'mprescripts', 'none', 'mtable', 'mtr', 'mtd', 'mstyle', 'mpadded',
  'menclose', 'mphantom', 'semantics', 'annotation',
])

export const MATHML_ATTRS = new Set([
  'display', 'mathvariant', 'stretchy', 'fence', 'separator', 'lspace', 'rspace', 'accent', 'accentunder',
  'columnalign', 'rowspacing', 'columnspacing', 'linethickness', 'scriptlevel', 'displaystyle', 'open', 'close',
  'separators', 'alttext', 'encoding', 'width', 'height', 'depth', 'voffset', 'minsize', 'maxsize', 'symmetric', 'notation',
])
