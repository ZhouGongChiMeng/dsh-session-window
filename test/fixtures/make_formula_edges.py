"""Build a synthetic DOCX containing less-common OMML constructs for importer regression tests."""
import os
import shutil
import sys
import zipfile

from docx import Document


OUT = sys.argv[1]
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
M = 'http://schemas.openxmlformats.org/officeDocument/2006/math'


def main():
    doc = Document()
    doc.core_properties.title = '公式边角测试'
    doc.add_heading('公式边角测试', level=1)
    doc.add_paragraph('下面的公式包含前置上下标、边框、隐藏和上括号：')
    doc.save(os.path.join(OUT, 'formula-edges.docx'))
    source = os.path.join(OUT, 'formula-edges.docx')
    temp = source + '.tmp'
    formula = f'''<w:p xmlns:w="{W}"><m:oMathPara xmlns:m="{M}"><m:oMath>
<m:sPre><m:sub><m:r><m:t>n</m:t></m:r></m:sub><m:sup><m:r><m:t>2</m:t></m:r></m:sup><m:e><m:r><m:t>X</m:t></m:r></m:e></m:sPre>
<m:r><m:t> + </m:t></m:r>
<m:borderBox><m:e><m:r><m:t>a+b</m:t></m:r></m:e></m:borderBox>
<m:r><m:t> + </m:t></m:r>
<m:phant><m:e><m:r><m:t>hidden</m:t></m:r></m:e></m:phant>
<m:r><m:t> + </m:t></m:r>
<m:groupChr><m:groupChrPr><m:chr m:val="⏞"/><m:pos m:val="top"/></m:groupChrPr><m:e><m:r><m:t>a+b</m:t></m:r></m:e></m:groupChr>
</m:oMath></m:oMathPara></w:p>'''
    with zipfile.ZipFile(source) as zin, zipfile.ZipFile(temp, 'w', zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            payload = zin.read(item.filename)
            if item.filename == 'word/document.xml':
                text = payload.decode('utf-8')
                payload = text.replace('</w:body>', formula + '</w:body>').encode('utf-8')
            zout.writestr(item, payload)
    shutil.move(temp, source)


if __name__ == '__main__':
    main()
