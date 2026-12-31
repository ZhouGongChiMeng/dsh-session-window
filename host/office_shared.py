# -*- coding: utf-8 -*-
"""Shared helpers for the session-window office importer (Word + PPT)."""
import json
import os
import re
import zipfile
import hashlib
import posixpath
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape as xml_escape

WARNINGS = []
MAX_IMAGE_BYTES = 20 * 1024 * 1024
TOTAL_IMAGE_BYTES = 160 * 1024 * 1024
IMAGE_BUDGET = [0]
IMAGE_COUNTER = [0]
IMAGE_DIR = None
IMAGE_CACHE = {}
MAX_MEDIA_BYTES = 80 * 1024 * 1024
TOTAL_MEDIA_BYTES = 240 * 1024 * 1024
MEDIA_BUDGET = [0]
MEDIA_COUNTER = [0]
MEDIA_CACHE = {}
PLAYABLE_TYPES = {
    'audio/wav': ('audio', '.wav'), 'audio/x-wav': ('audio', '.wav'), 'audio/wave': ('audio', '.wav'), 'audio/vnd.wave': ('audio', '.wav'),
    'audio/mpeg': ('audio', '.mp3'), 'audio/mp3': ('audio', '.mp3'), 'audio/x-mp3': ('audio', '.mp3'),
    'audio/mp4': ('audio', '.m4a'), 'audio/x-m4a': ('audio', '.m4a'), 'audio/m4a': ('audio', '.m4a'),
    'audio/ogg': ('audio', '.ogg'), 'audio/webm': ('audio', '.webm'),
    'video/mp4': ('video', '.mp4'), 'video/x-m4v': ('video', '.mp4'), 'video/webm': ('video', '.webm'),
    'video/quicktime': ('video', '.mov'), 'video/ogg': ('video', '.ogg'),
}

def warn(message):
    if message not in WARNINGS and len(WARNINGS) < 80:
        WARNINGS.append(message)

def image_ref(blob, content_type):
    """Save an embedded picture to the importer's private temp dir and return its path."""
    content_type = (content_type or '').lower()
    ctype = content_type if content_type in ('image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif', 'image/bmp') else None
    if ctype is None:
        warn('跳过了不支持的图片格式：' + (content_type or 'unknown'))
        return None
    digest = hashlib.sha256(blob).hexdigest()
    cached = IMAGE_CACHE.get(digest)
    if cached:
        return cached
    if len(blob) > MAX_IMAGE_BYTES:
        warn('跳过了超过 %d MB 的图片' % (MAX_IMAGE_BYTES // (1024 * 1024)))
        return None
    if IMAGE_BUDGET[0] + len(blob) > TOTAL_IMAGE_BYTES:
        warn('文档内嵌图片总量超过 %d MB，后续图片已跳过' % (TOTAL_IMAGE_BYTES // (1024 * 1024)))
        return None
    IMAGE_BUDGET[0] += len(blob)
    ext = {'image/png': '.png', 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/bmp': '.bmp'}[ctype]
    IMAGE_COUNTER[0] += 1
    target = os.path.join(IMAGE_DIR, 'image_%03d%s' % (IMAGE_COUNTER[0], ext))
    with open(target, 'wb') as stream:
        stream.write(blob)
    IMAGE_CACHE[digest] = target
    return target

def _sniff_playable(blob):
    """Best-effort audio/video container detection from magic bytes."""
    if not blob:
        return None
    head = bytes(blob[:16])
    if len(head) >= 12 and head[0:4] == b'RIFF' and head[8:12] == b'WAVE':
        return ('audio', '.wav')
    if head[0:4] == b'OggS':
        return ('audio', '.ogg')
    if head[0:3] == b'ID3' or (len(head) >= 2 and head[0] == 0xFF and (head[1] & 0xE0) == 0xE0):
        return ('audio', '.mp3')
    if len(head) >= 12 and head[4:8] == b'ftyp':
        brand = head[8:12]
        if brand in (b'M4A ', b'M4B '):
            return ('audio', '.m4a')
        if brand == b'qt  ':
            return ('video', '.mov')
        return ('video', '.mp4')
    if head[0:4] == b'\x1a\x45\xdf\xa3':
        return ('video', '.webm')
    return None

def playable_ref(blob, content_type):
    """Save an embedded audio/video blob to the importer's temp dir; returns (kind, path) or None."""
    ctype = (content_type or '').lower().split(';')[0].strip()
    info = PLAYABLE_TYPES.get(ctype) or _sniff_playable(blob)
    if not info:
        warn('跳过了不支持的音视频格式：' + (content_type or 'unknown'))
        return None
    kind, ext = info
    if len(blob) > MAX_MEDIA_BYTES:
        warn('跳过了超过 %d MB 的音视频' % (MAX_MEDIA_BYTES // (1024 * 1024)))
        return None
    digest = hashlib.sha256(blob).hexdigest()
    cached = MEDIA_CACHE.get(digest)
    if cached:
        return (kind, cached)
    if MEDIA_BUDGET[0] + len(blob) > TOTAL_MEDIA_BYTES:
        warn('文档内嵌音视频总量超过 %d MB，后续音视频已跳过' % (TOTAL_MEDIA_BYTES // (1024 * 1024)))
        return None
    MEDIA_BUDGET[0] += len(blob)
    MEDIA_COUNTER[0] += 1
    target = os.path.join(IMAGE_DIR, 'media_%03d%s' % (MEDIA_COUNTER[0], ext))
    with open(target, 'wb') as stream:
        stream.write(blob)
    MEDIA_CACHE[digest] = target
    return (kind, target)

# ---------------------------------------------------------------------------
# Charts (shared normalised shape from OOXML chart XML)
# ---------------------------------------------------------------------------

C_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart'

def c(tag):
    return '{' + C_NS + '}' + tag

def cached_points(node):
    if node is None:
        return []
    values = []
    for pt in node.findall('.//' + c('pt')):
        if pt.get('idx') is None:
            continue
        v = pt.find(c('v'))
        values.append('' if v is None or v.text is None else v.text)
    return values

def closest_number(value):
    try:
        number = float(value)
        if number == int(number):
            return int(number)
        return number
    except Exception:
        return 0

def chart_block_from_ooxml(xml_bytes):
    try:
        root = ET.fromstring(xml_bytes)
    except Exception as error:
        warn('无法解析一个 Word 图表：' + str(error))
        return None
    chart = root.find(c('chart'))
    plot_area = chart.find(c('plotArea')) if chart is not None else None
    if plot_area is None:
        return None
    container = None
    kind = None
    for child in list(plot_area):
        tag = child.tag.split('}')[-1]
        if tag in ('barChart', 'bar3DChart'):
            kind = 'bar'
        elif tag in ('lineChart', 'line3DChart'):
            kind = 'line'
        elif tag in ('areaChart', 'area3DChart'):
            kind = 'area'
        elif tag in ('pieChart', 'doughnutChart', 'pie3DChart'):
            kind = 'pie'
        elif tag in ('scatterChart', 'bubbleChart', 'radarChart', 'stockChart'):
            kind = 'unsupported'
        if kind:
            container = child
            break
    if container is None:
        return None
    series_nodes = container.findall(c('ser'))[:8]
    series = []
    labels = []
    for si, ser in enumerate(series_nodes):
        name_node = ser.find(c('tx'))
        name = ''
        if name_node is not None:
            v = name_node.find('.//' + c('v'))
            if v is not None and v.text:
                name = v.text
        if not name:
            name = '系列 ' + str(si + 1)
        cat_node = ser.find(c('cat'))
        if cat_node is None:
            cat_node = ser.find(c('xVal'))
        val_node = ser.find(c('val'))
        if val_node is None:
            val_node = ser.find(c('yVal'))
        cats = cached_points(cat_node)
        vals = cached_points(val_node)
        if not cats or not vals:
            continue
        if not labels:
            labels = [str(one) for one in cats]
        series.append((name, vals))
    if not series or not labels:
        return None
    if len(labels) > 80:
        labels = labels[:80]
        warn('一个图表超过 80 个分类，已截取前 80 项')
        series = [(name, vals[:80]) for name, vals in series]
    n = len(labels)
    if kind == 'pie':
        name, vals = series[0]
        items = []
        for i, label in enumerate(labels[:24]):
            value = closest_number(vals[i]) if i < len(vals) else 0
            items.append({'label': label or ('项目 ' + str(i + 1)), 'value': max(0, value)})
        if not any(item['value'] > 0 for item in items):
            return None
        return {'type': 'pie', 'items': items}
    chart_series = []
    for name, vals in series:
        if len(vals) < n:
            warn('一个图表的系列数据短于分类数，缺失值按 0 处理')
        values = []
        for i in range(n):
            raw = vals[i] if i < len(vals) else '0'
            values.append(closest_number(raw))
        chart_series.append({'name': name, 'values': values})
    if kind == 'unsupported' or kind is None:
        # Preserve the data even when the chart type itself has no native counterpart yet.
        warn('一个暂不支持的 Word 图表类型已转成数据表')
        columns = [{'key': 'label', 'label': '分类'}] + [{'key': 's' + str(i), 'label': one['name'], 'type': 'number'} for i, one in enumerate(chart_series)]
        rows = []
        for i, label in enumerate(labels):
            row = {'label': label}
            for si, one in enumerate(chart_series):
                row['s' + str(si)] = one['values'][i]
            rows.append(row)
        return {'type': 'table', 'columns': columns, 'rows': rows}
    return {'type': kind, 'labels': labels, 'series': chart_series}

W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
DGM_NS = 'http://schemas.openxmlformats.org/drawingml/2006/diagram'
P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main'
MATHML_NS = 'http://www.w3.org/1998/Math/MathML'

def m(tag):
    return '{' + M_NS + '}' + tag

def _mval(element, default=None):
    if element is None:
        return default
    return element.get(m('val')) or element.get('val') or default

def _mathml_children(element):
    if element is None:
        return ''
    parts = []
    for child in list(element):
        tag = child.tag.split('}')[-1]
        if tag.endswith('Pr'):
            continue
        value = omml_to_mathml(child)
        if value:
            parts.append(value)
    return ''.join(parts)

def _mrow(value):
    return '<mrow>' + value + '</mrow>'

def _plain_math_text(element):
    return ''.join(node.text or '' for node in element.iter(m('t')))

def omml_to_mathml(element):
    """Convert common OMML constructs into MathML Core (best-effort, structure preserved)."""
    tag = element.tag.split('}')[-1]
    if tag in ('oMath', 'oMathPara'):
        return _mathml_children(element)
    if tag == 'r':
        value = _plain_math_text(element)
        return ('<mtext>' + xml_escape(value) + '</mtext>') if value != '' else ''
    if tag == 'f':
        return '<mfrac>' + _mrow(_mathml_children(element.find(m('num')))) + _mrow(_mathml_children(element.find(m('den')))) + '</mfrac>'
    if tag in ('sSup', 'sSub', 'sSubSup'):
        base = _mrow(_mathml_children(element.find(m('e'))))
        sub = _mrow(_mathml_children(element.find(m('sub'))))
        sup = _mrow(_mathml_children(element.find(m('sup'))))
        if tag == 'sSup':
            return '<msup>' + base + sup + '</msup>'
        if tag == 'sSub':
            return '<msub>' + base + sub + '</msub>'
        return '<msubsup>' + base + sub + sup + '</msubsup>'
    if tag == 'sPre':
        base = _mrow(_mathml_children(element.find(m('e'))))
        sub_el = element.find(m('sub'))
        sup_el = element.find(m('sup'))
        sub = _mrow(_mathml_children(sub_el)) if sub_el is not None and _mathml_children(sub_el) else '<none/>'
        sup = _mrow(_mathml_children(sup_el)) if sup_el is not None and _mathml_children(sup_el) else '<none/>'
        return '<mmultiscripts>' + base + '<mprescripts/>' + sub + sup + '</mmultiscripts>'
    if tag == 'rad':
        body = _mrow(_mathml_children(element.find(m('e'))))
        degree = element.find(m('deg'))
        if degree is not None and _mathml_children(degree):
            return '<mroot>' + body + _mrow(_mathml_children(degree)) + '</mroot>'
        return '<msqrt>' + _mrow(_mathml_children(element.find(m('e')))) + '</msqrt>'
    if tag == 'd':
        props = element.find(m('dPr'))
        begin = _mval(props.find(m('begChr')) if props is not None else None, '(')
        end = _mval(props.find(m('endChr')) if props is not None else None, ')')
        parts = []
        for child in element.findall(m('e')):
            parts.append(_mrow(_mathml_children(child)))
        sep = _mval(props.find(m('sepChr')) if props is not None else None, ',') if props is not None else ','
        joined = ('<mo>' + xml_escape(sep) + '</mo>').join(parts)
        return _mrow('<mo>' + xml_escape(begin or '') + '</mo>' + joined + '<mo>' + xml_escape(end or '') + '</mo>')
    if tag == 'nary':
        props = element.find(m('naryPr'))
        char = _mval(props.find(m('chr')) if props is not None else None, '∫')
        sub = _mrow(_mathml_children(element.find(m('sub'))))
        sup = _mrow(_mathml_children(element.find(m('sup'))))
        op = '<mo>' + xml_escape(char) + '</mo>'
        return _mrow('<munderover>' + op + sub + sup + '</munderover>' + _mathml_children(element.find(m('e'))))
    if tag == 'func':
        return _mrow(_mathml_children(element.find(m('fName'))) + _mathml_children(element.find(m('e'))))
    if tag in ('limLow', 'limUpp'):
        base = _mrow(_mathml_children(element.find(m('e'))))
        limit = _mrow(_mathml_children(element.find(m('lim'))))
        return ('<munder>' if tag == 'limLow' else '<mover>') + base + limit + ('</munder>' if tag == 'limLow' else '</mover>')
    if tag == 'bar':
        props = element.find(m('barPr'))
        pos = _mval(props.find(m('pos')) if props is not None else None, 'top') if props is not None else 'top'
        body = _mrow(_mathml_children(element.find(m('e'))))
        return ('<mover>' if pos != 'bot' else '<munder>') + body + '<mo>' + ('‾' if pos != 'bot' else '‗') + '</mo>' + ('</mover>' if pos != 'bot' else '</munder>')
    if tag == 'acc':
        props = element.find(m('accPr'))
        char = _mval(props.find(m('chr')) if props is not None else None, '^')
        body = _mrow(_mathml_children(element.find(m('e'))))
        return '<mover>' + body + '<mo>' + xml_escape(char) + '</mo></mover>'
    if tag == 'groupChr':
        props = element.find(m('groupChrPr'))
        char = _mval(props.find(m('chr')) if props is not None else None, '⏟')
        pos = _mval(props.find(m('pos')) if props is not None else None, 'bot') if props is not None else 'bot'
        body = _mrow(_mathml_children(element.find(m('e'))))
        if pos == 'top':
            return '<mover>' + body + '<mo>' + xml_escape(char) + '</mo></mover>'
        return '<munder>' + body + '<mo>' + xml_escape(char) + '</mo></munder>'
    if tag == 'borderBox':
        return '<menclose notation="box">' + _mrow(_mathml_children(element.find(m('e')))) + '</menclose>'
    if tag == 'phant':
        return '<mphantom>' + _mrow(_mathml_children(element.find(m('e')))) + '</mphantom>'
    if tag in ('box', 'none'):
        return _mrow(_mathml_children(element.find(m('e'))))
    if tag == 'eqArr':
        rows = ''.join('<mtr><mtd>' + _mrow(_mathml_children(child)) + '</mtd></mtr>' for child in element.findall(m('e')))
        return '<mtable>' + rows + '</mtable>'
    if tag == 'm':
        rows = []
        for row in element.findall(m('mr')):
            cells = ''.join('<mtd>' + _mrow(_mathml_children(cell)) + '</mtd>' for cell in row.findall(m('e')))
            rows.append('<mtr>' + cells + '</mtr>')
        return '<mtable>' + ''.join(rows) + '</mtable>'
    if tag in ('e', 'num', 'den', 'sub', 'sup', 'deg', 'lim', 'fName'):
        return _mrow(_mathml_children(element))
    # Fallback for unknown/simple wrappers: preserve their children and text.
    inner = _mathml_children(element)
    if inner:
        return _mrow(inner)
    value = _plain_math_text(element)
    return ('<mtext>' + xml_escape(value) + '</mtext>') if value else ''

def formula_block_from_omml(element):
    try:
        inner = omml_to_mathml(element)
        text_value = _plain_math_text(element).strip()
        if not inner.strip():
            return None
        return {
            'type': 'formula',
            'mathml': '<math xmlns="' + MATHML_NS + '" display="block"><mrow>' + inner + '</mrow></math>',
            'text': text_value or inner[:500],
        }
    except Exception as error:
        warn('一个公式转换失败：' + str(error))
        return None

def w(tag):
    return '{' + W_NS + '}' + tag

def escape_md(text):
    return re.sub(r'([\\`*_\[\]])', r'\\\1', text)

def table_block_from_grid(grid, where='表格'):
    if not grid:
        return None
    grid = [row for row in grid if any(str(cell or '').strip() != '' for cell in row)]
    if not grid:
        return None
    ncols = max(len(row) for row in grid)
    if ncols > 30:
        warn(where + '超过 30 列，已截取前 30 列')
        ncols = 30
    if len(grid) > 500:
        warn(where + '超过 500 行，已截取前 500 行')
        grid = grid[:500]
    grid = [(list(row) + [''] * ncols)[:ncols] for row in grid]
    header = [str(cell or '').strip() or ('列 ' + str(i + 1)) for i, cell in enumerate(grid[0])]
    columns = [{'key': 'c' + str(i), 'label': label} for i, label in enumerate(header)]
    data = grid[1:]
    numeric_cols = []
    for ci in range(ncols):
        nonempty = [str(row[ci] or '').strip() for row in data if str(row[ci] or '').strip() != '']
        numeric_cols.append(bool(nonempty) and all(re.fullmatch(r'-?(?:\d+(?:\.\d+)?|\.\d+)', one.replace(',', '')) for one in nonempty))
    for ci in range(ncols):
        if numeric_cols[ci]:
            columns[ci]['type'] = 'number'
    rows = []
    for row in data:
        out = {}
        for ci in range(ncols):
            value = str(row[ci] or '')
            if numeric_cols[ci] and value.strip() != '':
                number = float(value.strip().replace(',', ''))
                out['c' + str(ci)] = int(number) if number == int(number) else number
            else:
                out['c' + str(ci)] = value
        rows.append(out)
    return {'type': 'table', 'columns': columns, 'rows': rows}

def image_block_from_rel(rel):
    if rel is None:
        return None
    ctype = getattr(rel, 'content_type', '')
    try:
        blob = rel.blob
    except Exception:
        return None
    src = image_ref(blob, ctype)
    return {'type': 'image', 'src': src} if src else None

def group_images_as_galleries(blocks):
    """Turn runs of 2+ adjacent image blocks into one native gallery (order preserved)."""
    result = []
    index = 0
    while index < len(blocks):
        if blocks[index].get('type') == 'image':
            end = index
            while end < len(blocks) and blocks[end].get('type') == 'image':
                end += 1
            if end - index >= 2:
                items = [{key: value for key, value in block.items() if key != 'type'} for block in blocks[index:end]]
                result.append({'type': 'gallery', 'items': items})
            else:
                result.append(blocks[index])
            index = end
        else:
            result.append(blocks[index])
            index += 1
    return result

GENERIC_PPT_TITLES = {
    'powerpoint 演示文稿', 'powerpoint 演示', 'powerpoint presentation', 'presentation',
    'presentation1', '演示文稿', '演示文稿1', '新建演示文稿', 'ppt', '空白演示', '空白演示文稿',
}

def first_slide_heading_or_text(slides_out):
    """Pick a human-readable title when the PPT core title is just the template default."""
    for slide in slides_out:
        title_value = (slide.get('title') or '').strip()
        if title_value:
            return title_value
        for block in slide.get('blocks', []):
            if block.get('type') == 'steps':
                items = block.get('items') or []
                if items and (items[0].get('title') or '').strip():
                    return str(items[0]['title']).strip()[:80]
            if block.get('type') == 'tree':
                label = ((block.get('root') or {}).get('label') or '').strip()
                if label and not label.startswith('SmartArt 图示（'):
                    return label[:80]
        for block in slide.get('blocks', []):
            if block.get('type') not in ('text', 'markdown', 'heading', 'quote', 'note'):
                continue
            for line in str(block.get('text', '')).splitlines():
                value = re.sub(r'^(?:[-*+]\s+|\d+[.)]\s+|#{1,6}\s+|\*\*|\*)', '', line.strip()).strip()
                if value:
                    return value[:80]
    return ''
def _dgm(tag):
    return '{' + DGM_NS + '}' + tag

def _smartart_label(pt):
    holder = pt.find(_dgm('t'))
    if holder is None:
        return ''
    paragraphs = []
    for paragraph in holder.findall('{' + A_NS + '}p'):
        value = ''.join(node.text or '' for node in paragraph.iter('{' + A_NS + '}t')).strip()
        if value:
            paragraphs.append(value)
    return ' / '.join(paragraphs)[:300]

def smartart_blocks_from_data(blob):
    """Turn a DrawingML diagram data part into native steps (linear) or tree (branched)."""
    try:
        root = ET.fromstring(blob)
    except Exception as error:
        warn('SmartArt 数据解析失败：' + str(error))
        return []
    nodes = {}
    for pt_index, pt in enumerate(root.iter(_dgm('pt'))):
        mtype = (pt.get('type') or '').strip()
        if mtype in ('parTrans', 'sibTrans'):
            continue
        model_id = pt.get('modelId')
        label = _smartart_label(pt)
        if not model_id or not label:
            continue
        if model_id not in nodes:
            nodes[model_id] = {'label': label, 'children': [], 'index': pt_index}
    root_order = {}
    child_orders = {}
    for cxn in root.iter(_dgm('cxn')):
        # In real Office/WPS diagram data the default cxn type is parOf and is often omitted.
        cxn_type = (cxn.get('type') or 'parOf').strip()
        if cxn_type != 'parOf':
            continue
        src = cxn.get('srcId')
        dst = cxn.get('destId')
        if dst not in nodes:
            continue
        try:
            order_value = int(cxn.get('srcOrd') or 0)
        except Exception:
            order_value = 0
        if src in nodes and src != dst:
            if dst not in nodes[src]['children']:
                nodes[src]['children'].append(dst)
                child_orders.setdefault(src, {})[dst] = order_value
        elif src != dst:
            # Sibling connected to a document/placeholder parent that carries no text (e.g. basic process).
            if dst not in root_order or order_value < root_order[dst]:
                root_order[dst] = order_value
    for src, orders in child_orders.items():
        nodes[src]['children'] = sorted(orders, key=lambda nid: (orders[nid], nodes[nid]['index']))
    if not nodes:
        return []
    child_ids = set()
    for item in nodes.values():
        child_ids.update(item['children'])
    roots = [nid for nid in nodes if nid not in child_ids]
    roots.sort(key=lambda nid: (root_order.get(nid, 10 ** 9), nodes[nid]['index']))
    if not roots:
        roots = [next(iter(nodes))]
    # Linear chain with a single root and no branching -> native steps (steps supports max 30 items).
    if len(roots) == 1:
        order = []
        seen = set()
        current = roots[0]
        while current in nodes and current not in seen and len(nodes[current]['children']) <= 1:
            order.append(current)
            seen.add(current)
            children = nodes[current]['children']
            if not children:
                break
            current = children[0]
        if len(order) == len(nodes) and 2 <= len(order) <= 30:
            return [{'type': 'steps', 'items': [{'title': nodes[nid]['label']} for nid in order]}]
    # Sibling content nodes only (basic process/list in real Office/WPS) -> ordered steps.
    if len(roots) >= 2 and len(roots) == len(nodes) and 2 <= len(nodes) <= 30:
        return [{'type': 'steps', 'items': [{'title': nodes[nid]['label']} for nid in roots]}]
    # Branched / deep / oversized structure -> native tree, bounded by tree schema limits.
    counter = [0]
    def build(nid, depth, path):
        if nid not in nodes or nid in path or depth > 5 or counter[0] >= 120:
            return None
        item = nodes[nid]
        counter[0] += 1
        built = {'label': item['label']}
        children = []
        for child_id in item['children']:
            if len(children) >= 60 or counter[0] >= 120:
                break
            child = build(child_id, depth + 1, path | {nid})
            if child is not None:
                children.append(child)
        if children:
            built['children'] = children
        return built
    if len(roots) == 1:
        tree_root = build(roots[0], 1, set())
        if tree_root:
            return [{'type': 'tree', 'root': tree_root}]
    children = []
    for nid in roots:
        if len(children) >= 60 or counter[0] >= 119:
            break
        built = build(nid, 2, set())
        if built is not None:
            children.append(built)
    if children:
        return [{'type': 'tree', 'root': {'label': 'SmartArt 图示（%d 项）' % len(nodes), 'children': children}}]
    return []

def read_docx_diagram_blocks(file_path):
    """Map dgm:relIds r:dm relationship ids to native diagram blocks in a docx."""
    result = {}
    try:
        with zipfile.ZipFile(file_path) as archive:
            names = set(archive.namelist())
            rel_name = 'word/_rels/document.xml.rels'
            doc_name = 'word/document.xml'
            if rel_name not in names or doc_name not in names:
                return result
            rel_root = ET.fromstring(archive.read(rel_name))
            targets = {}
            for relation in rel_root:
                if not (relation.get('Type') or '').endswith('/diagramData'):
                    continue
                rid = relation.get('Id')
                target = relation.get('Target') or ''
                if target.startswith('/'):
                    resolved = target.lstrip('/')
                else:
                    resolved = posixpath.normpath(posixpath.join('word', target))
                if rid and resolved in names:
                    targets[rid] = resolved
            if not targets:
                return result
            doc_root = ET.fromstring(archive.read(doc_name))
            for rel_ids in doc_root.iter(_dgm('relIds')):
                rid = rel_ids.get('{' + R_NS + '}dm') or rel_ids.get('{' + R_NS + '}id')
                if rid in targets:
                    blocks = smartart_blocks_from_data(archive.read(targets[rid]))
                    if blocks:
                        result.setdefault(rid, []).extend(blocks)
    except Exception as error:
        warn('读取 Word SmartArt 数据失败：' + str(error))
    return result

def read_pptx_diagram_blocks(file_path):
    """Map slide numbers to native blocks parsed from ppt/diagrams/data*.xml via slide relationships."""
    result = {}
    try:
        with zipfile.ZipFile(file_path) as archive:
            names = set(archive.namelist())
            rel_names = sorted(name for name in names if re.match(r'^ppt/slides/_rels/slide\d+\.xml\.rels$', name))
            for rel_name in rel_names:
                match = re.match(r'^ppt/slides/_rels/slide(\d+)\.xml\.rels$', rel_name)
                number = int(match.group(1))
                try:
                    rel_root = ET.fromstring(archive.read(rel_name))
                except Exception:
                    continue
                for relation in rel_root:
                    rtype = relation.get('Type') or ''
                    if not rtype.endswith('/diagramData'):
                        continue
                    target = relation.get('Target') or ''
                    if target.startswith('/'):
                        resolved = target.lstrip('/')
                    else:
                        resolved = posixpath.normpath(posixpath.join('ppt/slides', target))
                    if resolved not in names:
                        continue
                    blocks = smartart_blocks_from_data(archive.read(resolved))
                    if blocks:
                        result.setdefault(number, []).extend(blocks)
    except Exception as error:
        warn('读取 PPT SmartArt 数据失败：' + str(error))
    return result


def reset_state(image_dir=None):
    """Reset per-run mutable state (used when the importer is reused in-process)."""
    global IMAGE_DIR
    WARNINGS.clear()
    IMAGE_BUDGET[0] = 0
    IMAGE_COUNTER[0] = 0
    IMAGE_CACHE.clear()
    MEDIA_BUDGET[0] = 0
    MEDIA_COUNTER[0] = 0
    MEDIA_CACHE.clear()
    IMAGE_DIR = image_dir
