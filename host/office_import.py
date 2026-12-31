#!/usr/bin/env python3
"""Convert a modern Word/PPT document into session-window native blocks.

Reads only; never modifies the source. Output is one JSON object on stdout.
Word: headings/paragraphs (inline emphasis as Markdown)/lists/quotes/tables/
images/charts. PowerPoint: a native slides block with titles, body text,
pictures, tables, charts and speaker notes.
"""
import json
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import office_shared as shared
from office_shared import *  # noqa: F401,F403  (re-export shared names for callers)
from office_word import import_docx  # noqa: F401
from office_pptx import import_pptx  # noqa: F401


def main():
    if len(sys.argv) < 2:
        print(json.dumps({'ok': False, 'error': 'missing input path'}))
        return 1
    file_path = sys.argv[1]
    ext = os.path.splitext(file_path)[1].lower()
    try:
        image_dir = sys.argv[2].strip() if len(sys.argv) > 2 and sys.argv[2].strip() else tempfile.mkdtemp(prefix='session-window-office-images-')
        os.makedirs(image_dir, exist_ok=True)
        shared.reset_state(image_dir)
        if not os.path.isfile(file_path):
            raise ValueError('文件不存在：' + file_path)
        if ext == '.docx':
            result = import_docx(file_path)
        elif ext == '.pptx':
            result = import_pptx(file_path)
        else:
            raise ValueError('只支持 .docx 或 .pptx（老式 .doc/.ppt 请先另存为新格式）')
        if not result.get('blocks'):
            raise ValueError('文档里没有可导入的内容')
        print(json.dumps(result, ensure_ascii=True, separators=(',', ':')))
        return 0
    except Exception as error:
        print(json.dumps({'ok': False, 'error': str(error)}, ensure_ascii=True, separators=(',', ':')))
        return 0


if __name__ == '__main__':
    sys.exit(main())
