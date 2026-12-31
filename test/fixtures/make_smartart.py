"""Build a synthetic SmartArt-bearing PPTX fixture for importer tests.

The diagram parts follow the DrawingML diagram data model shape (dgm:ptLst /
dgm:cxnLst with parOf connections) so the importer's zip-level parser and native
steps/tree mapping can be exercised without depending on a real Office install.
"""
import os
import shutil
import sys
import zipfile

from pptx import Presentation
from pptx.util import Inches as PInches
from docx import Document


OUT = sys.argv[1]
D = 'http://schemas.openxmlformats.org/drawingml/2006/diagram'
A = 'http://schemas.openxmlformats.org/drawingml/2006/main'


def diagram_data(nodes, edges):
    points = ''.join(
        f'<dgm:pt modelId="{node_id}" type="node"><dgm:t><a:p><a:r><a:t>{label}</a:t></a:r></a:p></dgm:t></dgm:pt>'
        for node_id, label in nodes
    )
    connections = ''.join(
        f'<dgm:cxn modelId="c{i}" srcId="{src}" destId="{dst}" srcOrd="0" destOrd="0" type="parOf"/>'
        for i, (src, dst) in enumerate(edges)
    )
    return (
        f'<dgm:dataModel xmlns:dgm="{D}" xmlns:a="{A}">'
        f'<dgm:ptLst>{points}</dgm:ptLst><dgm:cxnLst>{connections}</dgm:cxnLst>'
        '<dgm:bg/><dgm:whole/></dgm:dataModel>'
    )


def main():
    prs = Presentation()
    prs.core_properties.title = 'SmartArt 原生测试'
    for title in ('SmartArt 流程图', 'SmartArt 分支图'):
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        slide.shapes.add_textbox(PInches(0.6), PInches(0.4), PInches(8), PInches(0.8)).text_frame.text = title
    prs.save(os.path.join(OUT, 'smartart.pptx'))

    source = os.path.join(OUT, 'smartart.pptx')
    temp = source + '.tmp'
    data1 = diagram_data(
        [('n1', '识别问题'), ('n2', '辨证分析'), ('n3', '施治用药')],
        [('n1', 'n2'), ('n2', 'n3')],
    )
    data2 = diagram_data(
        [('r', '辨证总纲'), ('a', '寒证'), ('b', '热证'), ('a1', '温中散寒'), ('b1', '清热泻火')],
        [('r', 'a'), ('r', 'b'), ('a', 'a1'), ('b', 'b1')],
    )
    rel_type = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/diagramData'
    content_type = 'application/vnd.openxmlformats-officedocument.drawingml.diagramData+xml'
    with zipfile.ZipFile(source) as zin, zipfile.ZipFile(temp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            payload = zin.read(item.filename)
            if item.filename == '[Content_Types].xml':
                text = payload.decode('utf-8')
                extra = (
                    f'<Override PartName="/ppt/diagrams/data1.xml" ContentType="{content_type}"/>'
                    f'<Override PartName="/ppt/diagrams/data2.xml" ContentType="{content_type}"/>'
                )
                payload = text.replace('</Types>', extra + '</Types>').encode('utf-8')
            elif item.filename == 'ppt/slides/_rels/slide1.xml.rels':
                text = payload.decode('utf-8')
                extra = f'<Relationship Id="rId9001" Type="{rel_type}" Target="../diagrams/data1.xml"/>'
                payload = text.replace('</Relationships>', extra + '</Relationships>').encode('utf-8')
            elif item.filename == 'ppt/slides/_rels/slide2.xml.rels':
                text = payload.decode('utf-8')
                extra = f'<Relationship Id="rId9002" Type="{rel_type}" Target="../diagrams/data2.xml"/>'
                payload = text.replace('</Relationships>', extra + '</Relationships>').encode('utf-8')
            elif item.filename in ('ppt/slides/slide1.xml', 'ppt/slides/slide2.xml'):
                text = payload.decode('utf-8')
                text = text.replace('</p:sld>', f'<dgm:relIds xmlns:dgm="{D}"/></p:sld>')
                payload = text.encode('utf-8')
            zout.writestr(item, payload)
        zout.writestr('ppt/diagrams/data1.xml', data1)
        zout.writestr('ppt/diagrams/data2.xml', data2)
    shutil.move(temp, source)

    # Flat sibling SmartArt (real Office/WPS basic-process shape): doc point -> 3 nodes,
    # connections omit type (default parOf), ordering comes from srcOrd.
    flat = Presentation()
    flat.core_properties.title = '空白演示'
    flat.slides.add_slide(flat.slide_layouts[6])
    flat.save(os.path.join(OUT, 'smartart-flat.pptx'))
    source = os.path.join(OUT, 'smartart-flat.pptx')
    temp = source + '.tmp'
    flat_nodes = ''.join(
        f'<dgm:pt modelId="{node_id}" type="node"><dgm:t><a:p><a:r><a:t>{label}</a:t></a:r></a:p></dgm:t></dgm:pt>'
        for node_id, label in [('f1', '第一步'), ('f2', '第二步'), ('f3', '第三步')]
    )
    flat_connections = ''.join(
        f'<dgm:cxn modelId="fc{i}" srcId="f-doc" destId="{node_id}" srcOrd="{i}" destOrd="0"/>'
        for i, node_id in enumerate(('f1', 'f2', 'f3'))
    )
    flat_data = (
        f'<dgm:dataModel xmlns:dgm="{D}" xmlns:a="{A}"><dgm:ptLst>'
        f'<dgm:pt modelId="f-doc" type="doc"><dgm:t><a:p><a:endParaRPr/></a:p></dgm:t></dgm:pt>'
        f'{flat_nodes}</dgm:ptLst><dgm:cxnLst>{flat_connections}</dgm:cxnLst>'
        '<dgm:bg/><dgm:whole/></dgm:dataModel>'
    )
    with zipfile.ZipFile(source) as zin, zipfile.ZipFile(temp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            payload = zin.read(item.filename)
            if item.filename == '[Content_Types].xml':
                text = payload.decode('utf-8')
                extra = f'<Override PartName="/ppt/diagrams/data1.xml" ContentType="{content_type}"/>'
                payload = text.replace('</Types>', extra + '</Types>').encode('utf-8')
            elif item.filename == 'ppt/slides/_rels/slide1.xml.rels':
                text = payload.decode('utf-8')
                extra = f'<Relationship Id="rId9003" Type="{rel_type}" Target="../diagrams/data1.xml"/>'
                payload = text.replace('</Relationships>', extra + '</Relationships>').encode('utf-8')
            elif item.filename == 'ppt/slides/slide1.xml':
                text = payload.decode('utf-8')
                text = text.replace('</p:sld>', f'<dgm:relIds xmlns:dgm="{D}"/></p:sld>')
                payload = text.encode('utf-8')
            zout.writestr(item, payload)
        zout.writestr('ppt/diagrams/data1.xml', flat_data)
    shutil.move(temp, source)

    doc = Document()
    doc.core_properties.title = 'SmartArt Word 原生测试'
    doc.add_heading('Word SmartArt 测试', level=1)
    doc.add_paragraph('普通正文段落。')
    doc.save(os.path.join(OUT, 'smartart.docx'))
    source = os.path.join(OUT, 'smartart.docx')
    temp = source + '.tmp'
    doc_data = diagram_data(
        [('d', 'Word 总纲'), ('d1', '分支一'), ('d2', '分支二'), ('d11', '子项一')],
        [('d', 'd1'), ('d', 'd2'), ('d1', 'd11')],
    )
    with zipfile.ZipFile(source) as zin, zipfile.ZipFile(temp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            payload = zin.read(item.filename)
            if item.filename == '[Content_Types].xml':
                text = payload.decode('utf-8')
                extra = f'<Override PartName="/word/diagrams/data1.xml" ContentType="{content_type}"/>'
                payload = text.replace('</Types>', extra + '</Types>').encode('utf-8')
            elif item.filename == 'word/_rels/document.xml.rels':
                text = payload.decode('utf-8')
                extra = f'<Relationship Id="rId9101" Type="{rel_type}" Target="diagrams/data1.xml"/>'
                payload = text.replace('</Relationships>', extra + '</Relationships>').encode('utf-8')
            elif item.filename == 'word/document.xml':
                text = payload.decode('utf-8')
                paragraph = (
                    '<w:p xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
                    f'xmlns:dgm="{D}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                    '<w:r><w:t>含 SmartArt 的段落</w:t></w:r>'
                    '<dgm:relIds r:dm="rId9101" r:lo="" r:qs="" r:cs=""/>'
                    '</w:p>'
                )
                payload = text.replace('</w:body>', paragraph + '</w:body>').encode('utf-8')
            zout.writestr(item, payload)
        zout.writestr('word/diagrams/data1.xml', doc_data)
    shutil.move(temp, source)


if __name__ == '__main__':
    main()
