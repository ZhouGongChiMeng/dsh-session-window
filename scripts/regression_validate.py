"""Validate synthetic + optional real fixtures with the production office importer."""
import importlib.util
import os
import sys
import traceback


BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMPORTER = os.path.join(BASE, 'host', 'office_import.py')
DIR = sys.argv[1]


def importer():
    spec = importlib.util.spec_from_file_location('sw_office_import_' + str(id(object())), IMPORTER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    image_dir = os.path.join(DIR, 'pyimg')
    os.makedirs(image_dir, exist_ok=True)
    module.reset_state(image_dir)
    return module


def path(name):
    return os.path.join(DIR, name)


def blocks_of_slide(result, index=0):
    return result['blocks'][0]['slides'][index].get('blocks', [])


def check_synthetic():
    result = importer().import_pptx(path('smartart.pptx'))
    assert not result['fallback'], result['fallback']
    assert not [w for w in result['warnings'] if 'SmartArt' in w], result['warnings']
    chain = [b for b in blocks_of_slide(result, 0) if b['type'] == 'steps'][0]
    assert [i['title'] for i in chain['items']] == ['识别问题', '辨证分析', '施治用药'], chain
    branch = [b for b in blocks_of_slide(result, 1) if b['type'] == 'tree'][0]
    assert branch['root']['label'] == '辨证总纲' and len(branch['root'].get('children', [])) == 2, branch

    flat = importer().import_pptx(path('smartart-flat.pptx'))
    assert flat['title'] == '第一步', flat['title']
    steps = [b for b in blocks_of_slide(flat, 0) if b['type'] == 'steps'][0]
    assert [i['title'] for i in steps['items']] == ['第一步', '第二步', '第三步'], steps
    assert not flat['fallback']

    word = importer().import_docx(path('smartart.docx'))
    tree = [b for b in word['blocks'] if b['type'] == 'tree'][0]
    assert tree['root']['label'] == 'Word 总纲' and not word['fallback'], tree

    edges = importer().import_docx(path('formula-edges.docx'))
    formula = [b for b in edges['blocks'] if b['type'] == 'formula'][0]
    for token in ('<mmultiscripts>', '<mprescripts/>', '<menclose notation="box">', '<mphantom>', '<mover>', '⏞'):
        assert token in formula['mathml'], 'missing ' + token
    assert not edges['fallback'] and not [w for w in edges['warnings'] if '公式' in w], edges['warnings']

    media = importer().import_pptx(path('media-av.pptx'))
    media_blocks = blocks_of_slide(media, 0)
    audio = [b for b in media_blocks if b['type'] == 'audio'][0]
    video = [b for b in media_blocks if b['type'] == 'video'][0]
    assert audio['title'] == 'tone.wav' and audio['src'].endswith('.wav'), audio
    assert video['title'] == 'clip.mp4' and video['src'].endswith('.mp4'), video
    assert not [w for w in media['warnings'] if '跳过' in w or '不支持' in w], media['warnings']
    print('OK synthetic: smartart / flat-smartart / word-smartart / formula-edges / media-av')


def check_real_wps():
    checked = 0
    flow = path('real-smartart-flow.pptx')
    if os.path.exists(flow):
        result = importer().import_pptx(flow)
        steps = [b for b in blocks_of_slide(result, 0) if b['type'] == 'steps'][0]
        assert [i['title'] for i in steps['items']] == ['识别问题', '辨证分析', '施治用药'], steps
        assert not result['fallback'] and not result['warnings'], (result['fallback'], result['warnings'])
        checked += 1
    hier = path('real-smartart-hier.pptx')
    if os.path.exists(hier):
        result = importer().import_pptx(hier)
        tree = [b for b in blocks_of_slide(result, 0) if b['type'] == 'tree'][0]
        assert tree['root']['label'] == '中医辨证', tree
        assert [c['label'] for c in tree['root']['children']] == ['八纲辨证', '卫气营血'], tree
        assert not result['fallback'] and not result['warnings'], (result['fallback'], result['warnings'])
        checked += 1
    word = path('real-word-smartart-hier.docx')
    if os.path.exists(word):
        result = importer().import_docx(word)
        tree = [b for b in result['blocks'] if b['type'] == 'tree'][0]
        assert tree['root']['label'] == '中医辨证', tree
        text = '\n'.join(b.get('text', '') for b in result['blocks'] if b['type'] == 'text')
        assert '中医辨证层次图测试' in text and '以上是 SmartArt 图后的说明文字' in text, text
        assert not result['fallback'] and not result['warnings'], (result['fallback'], result['warnings'])
        checked += 1
    if checked:
        print('OK real-wps: %d SmartArt files' % checked)
    else:
        print('SKIP real-wps: no WPS fixtures generated')


def check_real_media():
    media = path('real-media.pptx')
    if not os.path.exists(media):
        print('SKIP real-media: no ffmpeg fixtures generated')
        return
    result = importer().import_pptx(media)
    media_blocks = blocks_of_slide(result, 0)
    audio = [b for b in media_blocks if b['type'] == 'audio'][0]
    video = [b for b in media_blocks if b['type'] == 'video'][0]
    assert audio['title'] == 'tone-2s.mp3' and audio['src'].endswith('.mp3'), audio
    assert video['title'] == 'clip-2s.mp4' and video['src'].endswith('.mp4'), video
    assert not [w for w in result['warnings'] if '跳过' in w or '不支持' in w], result['warnings']
    assert not result['fallback']
    print('OK real-media: MP3 + MP4 extracted as audio/video blocks')


def main():
    try:
        check_synthetic()
        check_real_wps()
        check_real_media()
    except Exception:
        traceback.print_exc()
        sys.exit(1)


if __name__ == '__main__':
    main()
