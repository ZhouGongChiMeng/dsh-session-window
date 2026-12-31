# -*- coding: utf-8 -*-
"""Word (.docx) import for the session-window office importer."""
from office_shared import *

def runs_markdown(container, part):
    """Convert direct run/hyperlink children to Markdown (bold, italic, links)."""
    parts = []
    for child in list(container):
        tag = child.tag.split('}')[-1]
        if tag == 'r':
            texts = []
            for node in child.iter():
                ntag = node.tag.split('}')[-1]
                if ntag == 't':
                    texts.append(node.text or '')
                elif ntag == 'tab':
                    texts.append('\t')
                elif ntag == 'br':
                    texts.append('\n')
            raw = ''.join(texts)
            if not raw:
                continue
            escaped = escape_md(raw)
            rPr = child.find(w('rPr'))
            def flag(name):
                node = rPr.find(w(name)) if rPr is not None else None
                return node is not None and node.get(w('val')) not in ('0', 'false', 'off')
            if flag('b') and flag('i'):
                escaped = '***' + escaped + '***'
            elif flag('b'):
                escaped = '**' + escaped + '**'
            elif flag('i'):
                escaped = '*' + escaped + '*'
            parts.append(escaped)
        elif tag == 'hyperlink':
            inner = runs_markdown(child, part)
            rid = child.get('{' + R_NS + '}id')
            address = None
            if rid:
                try:
                    rel = part.rels.get(rid)
                    if rel is not None and getattr(rel, 'is_external', False):
                        address = rel.target_ref
                except Exception:
                    address = None
            if inner and address:
                parts.append('[' + inner + '](' + address + ')')
            elif inner:
                parts.append(inner)
        elif tag in ('ins', 'smartTag', 'sdt', 'customXml'):
            parts.append(runs_markdown(child, part))
    return ''.join(parts)

def paragraph_markdown(p):
    try:
        return runs_markdown(p._p, p.part)
    except Exception:
        return escape_md(p.text)

def heading_level(style_name):
    lower = style_name.strip().lower()
    if lower in ('title', '标题'):
        return 1
    match = re.match(r'^(?:heading|标题)\s*(\d+)', lower)
    if match:
        return max(1, min(3, int(match.group(1))))
    return None

def is_list_style(style_name, p):
    lower = style_name.strip().lower()
    if 'list bullet' in lower or 'list number' in lower or '列表' in lower and '段落' not in lower:
        return True
    pPr = p._p.pPr
    return pPr is not None and pPr.numPr is not None

def is_numbered(style_name, p):
    lower = style_name.strip().lower()
    if 'number' in lower or '数字' in lower:
        return True
    try:
        pPr = p._p.pPr
        numPr = pPr.numPr if pPr is not None else None
        if numPr is not None and numPr.numId is not None and p.part.numbering_part is not None:
            num_id = str(numPr.numId.val)
            numbering = p.part.numbering_part.element
            for num in numbering.findall(w('num')):
                if num.get(w('numId')) == num_id:
                    abstract_id = num.find(w('abstractNumId'))
                    if abstract_id is None:
                        return False
                    aid = abstract_id.get(w('val'))
                    for abstract in numbering.findall(w('abstractNum')):
                        if abstract.get(w('abstractNumId')) == aid:
                            lvl = abstract.find(w('lvl'))
                            fmt = lvl.find(w('numFmt')) if lvl is not None else None
                            return fmt is not None and fmt.get(w('val')) not in ('bullet', 'none')
    except Exception:
        return False
    return False

def list_level(style_name, p):
    level = 0
    try:
        pPr = p._p.pPr
        numPr = pPr.numPr if pPr is not None else None
        if numPr is not None and numPr.ilvl is not None:
            level = int(numPr.ilvl.val)
    except Exception:
        level = 0
    if level == 0:
        match = re.search(r'(\d+)\s*$', style_name.strip())
        if match and 'list' in style_name.lower():
            level = max(0, int(match.group(1)) - 1)
    return max(0, min(level, 8))


def import_docx(file_path):
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    document = Document(file_path)
    blocks = []
    chart_blocks = {}
    docx_diagram_blocks = read_docx_diagram_blocks(file_path)
    try:
        for rid, rel in document.part.rels.items():
            if getattr(rel, 'is_external', False):
                continue
            if str(rel.reltype).endswith('/chart'):
                block = chart_block_from_ooxml(rel.target_part.blob)
                if block:
                    chart_blocks[rid] = block
    except Exception as error:
        warn('读取 Word 图表关系失败：' + str(error))

    footnotes = {}
    comments = {}
    try:
        with zipfile.ZipFile(file_path) as archive:
            names = set(archive.namelist())
            if 'word/footnotes.xml' in names:
                root = ET.fromstring(archive.read('word/footnotes.xml'))
                for note in root.findall(w('footnote')):
                    nid = note.get(w('id'))
                    if not nid or nid.startswith('-'):
                        continue
                    text_parts = []
                    for para in note.findall(w('p')):
                        value = ''.join(t.text or '' for t in para.iter(w('t'))).strip()
                        if value:
                            text_parts.append(value)
                    if text_parts:
                        footnotes[nid] = '\n'.join(text_parts)
            if 'word/comments.xml' in names:
                root = ET.fromstring(archive.read('word/comments.xml'))
                for comment in root.findall(w('comment')):
                    cid = comment.get(w('id'))
                    if not cid:
                        continue
                    text_parts = []
                    for para in comment.findall(w('p')):
                        value = ''.join(t.text or '' for t in para.iter(w('t'))).strip()
                        if value:
                            text_parts.append(value)
                    if text_parts:
                        comments[cid] = {'author': comment.get(w('author')) or '', 'text': '\n'.join(text_parts)}
    except Exception as error:
        warn('读取 Word 脚注/批注失败：' + str(error))

    def add_note_references(p):
        seen = set()
        for ref in p._p.iter(w('footnoteReference')):
            nid = ref.get(w('id'))
            if nid in footnotes and ('fn', nid) not in seen:
                blocks.append({'type': 'note', 'tone': 'info', 'text': '脚注：' + footnotes[nid]})
                seen.add(('fn', nid))
        for ref in p._p.iter(w('commentReference')):
            cid = ref.get(w('id'))
            if cid in comments and ('cm', cid) not in seen:
                item = comments[cid]
                prefix = '批注' + ('（' + item['author'] + '）' if item['author'] else '') + '：'
                blocks.append({'type': 'note', 'tone': 'info', 'text': prefix + item['text']})
                seen.add(('cm', cid))

    def add_text_boxes(p):
        seen_boxes = set()
        for box in p._p.iter(w('txbxContent')):
            texts = []
            for para in box.findall(w('p')):
                value = ''.join(t.text or '' for t in para.iter(w('t'))).strip()
                if value:
                    texts.append(value)
            if texts:
                joined = '\n'.join(texts)
                if joined not in seen_boxes:
                    seen_boxes.add(joined)
                    blocks.append({'type': 'note', 'tone': 'info', 'text': joined})

    def add_images_and_charts(p):
        part = document.part
        for blip in p._p.iter('{' + A_NS + '}blip'):
            rid = blip.get('{' + R_NS + '}embed') or blip.get('{' + R_NS + '}link')
            if not rid:
                continue
            rel = part.related_parts.get(rid)
            block = image_block_from_rel(rel)
            if block:
                blocks.append(block)
        for ref in p._p.iter('{' + C_NS + '}chart'):
            rid = ref.get('{' + R_NS + '}id')
            if rid in chart_blocks:
                blocks.append(chart_blocks.pop(rid))

    list_kind = None
    list_lines = []
    formula_count = 0
    smartart_count = 0
    def flush_list():
        nonlocal list_kind, list_lines
        if list_lines:
            blocks.append({'type': 'markdown', 'text': '\n'.join(list_lines)})
        list_kind = None
        list_lines = []

    for child in document.element.body.iterchildren():
        if child.tag == w('p'):
            p = Paragraph(child, document)
            style_name = p.style.name if p.style is not None else ''
            lower = style_name.strip().lower()
            text_value = p.text.strip()
            if is_list_style(style_name, p) and text_value != '':
                ordered = is_numbered(style_name, p)
                kind = 'ordered' if ordered else 'bullet'
                level = list_level(style_name, p)
                if level == 0 and list_kind is not None and list_kind != kind:
                    flush_list()
                if list_kind is None:
                    list_kind = kind
                prefix = ('1. ' if ordered else '- ')
                item_md = paragraph_markdown(p).strip() or escape_md(text_value)
                list_lines.append(('  ' * level) + prefix + item_md)
                add_images_and_charts(p)
                add_note_references(p)
                continue
            flush_list()
            level = heading_level(style_name) if text_value != '' else None
            if level is not None:
                blocks.append({'type': 'heading', 'level': level, 'text': text_value})
            elif text_value != '' and 'quote' in lower:
                blocks.append({'type': 'quote', 'text': text_value})
            elif text_value != '':
                md = paragraph_markdown(p).strip()
                if md and md != text_value:
                    blocks.append({'type': 'markdown', 'text': md})
                else:
                    blocks.append({'type': 'text', 'text': text_value})
            add_text_boxes(p)
            add_note_references(p)
            add_images_and_charts(p)
            for om in p._p.iter(m('oMath')):
                formula_block = formula_block_from_omml(om)
                if formula_block:
                    blocks.append(formula_block)
                else:
                    formula_count += 1
            for rel_ids in p._p.iter('{' + DGM_NS + '}relIds'):
                rid = rel_ids.get('{' + R_NS + '}dm') or rel_ids.get('{' + R_NS + '}id')
                parsed_diagram = docx_diagram_blocks.get(rid)
                if parsed_diagram:
                    blocks.extend(parsed_diagram)
                else:
                    smartart_count += 1
        elif child.tag == w('tbl'):
            flush_list()
            table = Table(child, document)
            grid = [[cell.text.strip() for cell in row.cells] for row in table.rows]
            block = table_block_from_grid(grid, 'Word 表格')
            if block:
                blocks.append(block)
    flush_list()
    # Word headers/footers: preserve useful repeated text once per unique label/content.
    seen_hf = set()
    try:
        for section in document.sections:
            for part, label in ((section.header, '页眉'), (section.footer, '页脚')):
                lines = []
                try:
                    for para in part.paragraphs:
                        value = para.text.strip()
                        if value:
                            lines.append(value)
                    for table in part.tables:
                        for row in table.rows:
                            values = [cell.text.strip() for cell in row.cells]
                            if any(values):
                                lines.append(' | '.join(values))
                except Exception:
                    pass
                value = '\n'.join(lines).strip()
                if value and (label, value) not in seen_hf:
                    seen_hf.add((label, value))
                    prefix = label + '：'
                    already_prefixed = value.startswith(prefix) or value.startswith(label + ':')
                    blocks.append({'type': 'note', 'tone': 'info', 'text': value if already_prefixed else prefix + value})
    except Exception as error:
        warn('读取 Word 页眉/页脚失败：' + str(error))
    if formula_count:
        warn('Word 文档中有 %d 处公式无法转成原生公式，可能缺失' % formula_count)
    if smartart_count:
        warn('Word 文档中有 %d 处 SmartArt/图示，暂未提取' % smartart_count)
    if chart_blocks:
        blocks.extend(chart_blocks.values())

    # Merge adjacent plain paragraphs to keep large documents under the 200-block limit.
    merged = []
    for block in blocks:
        if block['type'] == 'text' and merged and merged[-1]['type'] == 'text' and len(merged[-1]['text']) + len(block['text']) < 5000:
            merged[-1]['text'] += '\n\n' + block['text']
        else:
            merged.append(block)
    blocks = merged
    blocks = group_images_as_galleries(blocks)
    if len(blocks) > 200:
        raise ValueError('文档转换成 %d 个原生块，超过交互式视图 200 块上限；请拆分文档后重试' % len(blocks))
    core_title = ''
    try:
        core_title = (document.core_properties.title or '').strip()
    except Exception:
        pass
    first_heading = next((one['text'] for one in blocks if one.get('type') == 'heading'), '')
    title = core_title or first_heading or os.path.splitext(os.path.basename(file_path))[0]
    fallback = {}
    if formula_count or smartart_count:
        reasons = []
        if formula_count:
            reasons.append('公式')
        if smartart_count:
            reasons.append('SmartArt/图示')
        fallback = {'wordPages': True, 'reasons': reasons}
    return {'ok': True, 'kind': 'docx', 'title': title, 'subtitle': '', 'blocks': blocks, 'warnings': WARNINGS, 'fallback': fallback}
