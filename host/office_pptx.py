# -*- coding: utf-8 -*-
"""PowerPoint (.pptx) import for the session-window office importer."""
from office_shared import *

def first_text_shape_text(shape):
    if not getattr(shape, 'has_text_frame', False):
        return ''
    return shape.text_frame.text.strip()

def ppt_paragraph_markdown(paragraph):
    parts = []
    try:
        runs = list(paragraph.runs)
    except Exception:
        runs = []
    for run in runs:
        raw = run.text
        if not raw:
            continue
        escaped = escape_md(raw)
        address = None
        try:
            address = run.hyperlink.address
        except Exception:
            address = None
        if address:
            escaped = '[' + escaped + '](' + address + ')'
        try:
            bold = bool(run.font.bold)
            italic = bool(run.font.italic)
        except Exception:
            bold = False
            italic = False
        if bold and italic:
            escaped = '***' + escaped + '***'
        elif bold:
            escaped = '**' + escaped + '**'
        elif italic:
            escaped = '*' + escaped + '*'
        parts.append(escaped)
    return ''.join(parts)

def ppt_runs_formatted(paragraphs):
    for paragraph in paragraphs:
        try:
            for run in paragraph.runs:
                try:
                    if run.font.bold or run.font.italic or run.hyperlink.address:
                        return True
                except Exception:
                    pass
        except Exception:
            pass
    return False

def process_ppt_shape(shape, blocks, slide_label):
    try:
        if hasattr(shape, 'shapes') and not getattr(shape, 'has_text_frame', False):
            for sub in shape.shapes:
                process_ppt_shape(sub, blocks, slide_label)
            return
        if getattr(shape, 'has_table', False):
            table = shape.table
            grid = [[cell.text.strip() for cell in row.cells] for row in table.rows]
            block = table_block_from_grid(grid, 'PPT 表格 ' + slide_label)
            if block:
                blocks.append(block)
            return
        if getattr(shape, 'has_chart', False):
            blocks.extend(ppt_chart_blocks(shape.chart, slide_label))
            return
        if str(getattr(shape, 'shape_type', '')).startswith('MEDIA'):
            element = getattr(shape, '_element', None)
            if element is None:
                return
            seen_rids = set()
            for tag_name in ('videoFile', 'audioFile'):
                for node in element.iter('{' + A_NS + '}' + tag_name):
                    rid = node.get('{' + R_NS + '}link') or node.get('{' + R_NS + '}embed') or node.get('{' + R_NS + '}id')
                    if not rid or rid in seen_rids:
                        continue
                    seen_rids.add(rid)
                    try:
                        relation = shape.part.rels[rid]
                        target_part = relation.target_part
                        ref = playable_ref(target_part.blob, target_part.content_type)
                        if ref:
                            kind, src = ref
                            block = {'type': kind, 'src': src}
                            name = getattr(shape, 'name', '') or ''
                            if name and not re.match(r'^(?:Movie|Video|Audio|Media|Film|Clip|影片|视频|音频|媒体|动画)\s*\d*$', name, re.I):
                                block['title'] = name
                            blocks.append(block)
                    except Exception as error:
                        warn(slide_label + '：一个音视频处理失败（' + str(error) + '）')
            return
        if str(getattr(shape, 'shape_type', '')).startswith('PICTURE') or hasattr(shape, 'image'):
            try:
                image = shape.image
                src = image_ref(image.blob, image.content_type)
                if src:
                    block = {'type': 'image', 'src': src}
                    name = getattr(shape, 'name', '') or ''
                    if name and not re.match(r'^(Picture|图片|图片 \d+|Picture \d+)$', name, re.I):
                        block['alt'] = name
                    blocks.append(block)
            except Exception as error:
                warn(slide_label + '：跳过一张无法读取的图片（' + str(error) + '）')
            return
        if getattr(shape, 'has_text_frame', False):
            text_frame = shape.text_frame
            paragraphs = [p for p in text_frame.paragraphs if p.text.strip() != '']
            if not paragraphs:
                return
            bulletish = False
            for p in paragraphs:
                if p.level and p.level > 0:
                    bulletish = True
                try:
                    pPr = p._p.pPr
                    if pPr is not None:
                        if pPr.find('{http://schemas.openxmlformats.org/drawingml/2006/main}buChar') is not None or pPr.find('{http://schemas.openxmlformats.org/drawingml/2006/main}buAutoNum') is not None:
                            bulletish = True
                except Exception:
                    pass
            if bulletish or (len(paragraphs) > 1 and getattr(shape, 'is_placeholder', False)):
                lines = []
                for p in paragraphs:
                    level = p.level or 0
                    value = ppt_paragraph_markdown(p).strip() or escape_md(p.text.strip())
                    lines.append(('  ' * min(level, 3)) + '- ' + value)
                blocks.append({'type': 'markdown', 'text': '\n'.join(lines)})
            else:
                text_value = '\n'.join(p.text.strip() for p in paragraphs)
                if ppt_runs_formatted(paragraphs):
                    md_value = '\n'.join((ppt_paragraph_markdown(p).strip() or escape_md(p.text.strip())) for p in paragraphs)
                    blocks.append({'type': 'markdown', 'text': md_value})
                else:
                    blocks.append({'type': 'text', 'text': text_value})
            return
        if 'DIAGRAM' in str(getattr(shape, 'shape_type', '')).upper():
            warn(slide_label + '：SmartArt/图示暂未提取')
    except Exception as error:
        warn(slide_label + '：一个形状处理失败（' + str(error) + '）')

def ppt_chart_blocks(chart, slide_label):
    try:
        chart_type = str(chart.chart_type).upper()
        plot = chart.plots[0] if len(chart.plots) else None
        if plot is None:
            return []
        categories = []
        try:
            categories = [str(cat) for cat in plot.categories]
        except Exception:
            pass
        series = list(plot.series)[:8]
        if not series:
            return []
        values_list = []
        for one in series:
            try:
                vals = [float(v) if v is not None else 0.0 for v in one.values]
            except Exception:
                vals = []
            values_list.append(vals)
        n = max((len(vals) for vals in values_list), default=0)
        if n == 0:
            return []
        if len(categories) < n:
            categories = categories + [str(i + 1) for i in range(len(categories), n)]
        categories = categories[:n]
        if len(categories) > 80:
            categories = categories[:80]
            values_list = [vals[:80] for vals in values_list]
            n = 80
            warn(slide_label + '：图表分类超过 80 项，已截取前 80 项')
        names = []
        for i, one in enumerate(series):
            try:
                name = one.name
            except Exception:
                name = None
            names.append(name if isinstance(name, str) and name.strip() else '系列 ' + str(i + 1))
        kind = None
        if 'PIE' in chart_type or 'DOUGHNUT' in chart_type:
            kind = 'pie'
        elif 'LINE' in chart_type:
            kind = 'line'
        elif 'AREA' in chart_type:
            kind = 'area'
        elif 'BAR' in chart_type or 'COLUMN' in chart_type:
            kind = 'bar'
        if kind == 'pie':
            vals = values_list[0] if values_list else []
            items = []
            for i, label in enumerate(categories[:24]):
                value = vals[i] if i < len(vals) else 0.0
                items.append({'label': label or ('项目 ' + str(i + 1)), 'value': max(0.0, value)})
            if not any(item['value'] > 0 for item in items):
                return []
            return [{'type': 'pie', 'items': items}]
        chart_series = []
        for i, name in enumerate(names):
            vals = values_list[i] if i < len(values_list) else []
            chart_series.append({'name': name, 'values': [vals[j] if j < len(vals) else 0.0 for j in range(n)]})
        if kind is None:
            warn(slide_label + '：图表类型 ' + chart_type + ' 暂未原生支持，已转成数据表')
            columns = [{'key': 'label', 'label': '分类'}] + [{'key': 's' + str(i), 'label': name, 'type': 'number'} for i, name in enumerate(names)]
            rows = []
            for j, label in enumerate(categories):
                row = {'label': label}
                for i, one in enumerate(chart_series):
                    row['s' + str(i)] = one['values'][j]
                rows.append(row)
            return [{'type': 'table', 'columns': columns, 'rows': rows}]
        return [{'type': kind, 'labels': categories, 'series': chart_series}]
    except Exception as error:
        warn(slide_label + '：图表读取失败（' + str(error) + '）')
        return []


def import_pptx(file_path):
    from pptx import Presentation
    from pptx.enum.shapes import MSO_SHAPE_TYPE
    presentation = Presentation(file_path)
    slides_out = []
    fallback_slides = []
    transition_count = 0
    timing_count = 0
    diagram_blocks_by_slide = read_pptx_diagram_blocks(file_path)
    for number, slide in enumerate(presentation.slides, 1):
        label = '第 ' + str(number) + ' 页'
        try:
            if any(True for _ in slide._element.iter('{' + P_NS + '}transition')):
                transition_count += 1
            if any(True for _ in slide._element.iter('{' + P_NS + '}timing')):
                timing_count += 1
        except Exception:
            pass
        diagram_blocks = diagram_blocks_by_slide.get(number, [])
        smartart_reasons = []
        try:
            if any(True for _ in slide._element.iter('{' + DGM_NS + '}relIds')) and not diagram_blocks:
                smartart_reasons.append('SmartArt/图示')
        except Exception:
            pass
        title_shape = None
        try:
            title_shape = slide.shapes.title
        except Exception:
            title_shape = None
        subtitle_shape = None
        for shape in slide.shapes:
            try:
                if not shape.is_placeholder:
                    continue
                ptype = str(shape.placeholder_format.type).upper()
                if 'SUBTITLE' in ptype and (title_shape is None or shape.shape_id != title_shape.shape_id):
                    subtitle_shape = shape
                    break
            except Exception:
                pass
        slide_title = ''
        slide_subtitle = ''
        if title_shape is not None and getattr(title_shape, 'has_text_frame', False):
            slide_title = title_shape.text_frame.text.strip()
        if subtitle_shape is not None and getattr(subtitle_shape, 'has_text_frame', False):
            slide_subtitle = subtitle_shape.text_frame.text.strip()
        blocks = []
        for shape in slide.shapes:
            try:
                if title_shape is not None and shape.shape_id == title_shape.shape_id:
                    continue
                if subtitle_shape is not None and shape.shape_id == subtitle_shape.shape_id:
                    continue
                if getattr(shape, 'is_placeholder', False):
                    ptype = str(shape.placeholder_format.type).upper()
                    if any(token in ptype for token in ('SLIDE_NUMBER', 'DATE', 'FOOTER')):
                        continue
                process_ppt_shape(shape, blocks, label)
            except Exception as error:
                warn(label + '：一个形状处理失败（' + str(error) + '）')
        if diagram_blocks:
            blocks.extend(diagram_blocks)
        formula_failed = 0
        for om in slide._element.iter(m('oMath')):
            formula_block = formula_block_from_omml(om)
            if formula_block:
                blocks.append(formula_block)
            else:
                formula_failed += 1
        blocks = group_images_as_galleries(blocks)
        reasons = list(smartart_reasons)
        if formula_failed:
            reasons.append('公式')
        if reasons:
            fallback_slides.append({'number': number, 'reasons': reasons})
            warn(label + '：' + ' / '.join(reasons) + ' 暂未原生提取，将尝试原版页面快照兜底')
        notes = ''
        try:
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
                notes = slide.notes_slide.notes_text_frame.text.strip()
        except Exception:
            notes = ''
        slide_out = {}
        if slide_title:
            slide_out['title'] = slide_title
        if slide_subtitle:
            slide_out['subtitle'] = slide_subtitle
        if blocks:
            if len(blocks) > 60:
                warn(label + '：块数超过 60，已截取前 60 个')
                blocks = blocks[:60]
            slide_out['blocks'] = blocks
        if notes:
            slide_out['notes'] = notes
        if not slide_out:
            slide_out['title'] = label
        slides_out.append(slide_out)
    if not slides_out:
        raise ValueError('PPT 文件里没有幻灯片')
    core_title = ''
    try:
        core_title = (presentation.core_properties.title or '').strip()
    except Exception:
        pass
    first_title = next((one.get('title') for one in slides_out if one.get('title')), '')
    meaningful_core_title = core_title if core_title.strip().lower() not in GENERIC_PPT_TITLES else ''
    title = meaningful_core_title or first_slide_heading_or_text(slides_out) or os.path.splitext(os.path.basename(file_path))[0]
    deck_blocks = []
    chunk_size = 80
    for start in range(0, len(slides_out), chunk_size):
        chunk = slides_out[start:start + chunk_size]
        deck_blocks.append({'type': 'slides', 'title': title if start == 0 else title + '（续）', 'slides': chunk})
    if len(deck_blocks) > 1:
        warn('演示文稿共 %d 页，已拆成 %d 个幻灯片块（每块最多 80 页）' % (len(slides_out), len(deck_blocks)))
    if transition_count:
        warn('PPT 中有 %d 页包含切换效果（transition），导入后为静态内容，不保留切换动画' % transition_count)
    if timing_count:
        warn('PPT 中有 %d 页包含动画/媒体计时（timing），动画与自动播放时序不保留（音视频改由原生播放器按需播放）' % timing_count)
    return {'ok': True, 'kind': 'pptx', 'title': title, 'subtitle': str(len(slides_out)) + ' 页幻灯片', 'blocks': deck_blocks, 'warnings': WARNINGS, 'fallback': ({'slides': fallback_slides} if fallback_slides else {})}
