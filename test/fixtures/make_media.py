"""Build a PPTX containing a tiny WAV audio and a minimal MP4-header video for importer tests."""
import os
import struct
import sys
import wave

from pptx import Presentation
from pptx.util import Inches


OUT = sys.argv[1]


def main():
    wav = os.path.join(OUT, 'tone.wav')
    with wave.open(wav, 'wb') as writer:
        writer.setnchannels(1)
        writer.setsampwidth(2)
        writer.setframerate(8000)
        writer.writeframes(b'\x00\x00' * 800)

    # Minimal ftyp header + padding is enough for the importer's magic-byte detection test.
    mp4 = os.path.join(OUT, 'clip.mp4')
    ftyp = struct.pack('>I', 24) + b'ftypisom' + b'\x00\x00\x02\x00' + b'isom' + b'mp41'
    with open(mp4, 'wb') as stream:
        stream.write(ftyp + b'\x00\x00\x00\x08mdat' + b'\x00' * 32)

    prs = Presentation()
    prs.core_properties.title = '音视频导入测试'
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    slide.shapes.add_textbox(Inches(0.5), Inches(0.3), Inches(8), Inches(0.6)).text_frame.text = '音视频页'
    slide.shapes.add_movie(wav, Inches(0.8), Inches(1.4), Inches(2.2), Inches(0.9), mime_type='audio/wav')
    slide.shapes.add_movie(mp4, Inches(4.2), Inches(1.2), Inches(3), Inches(2), mime_type='video/mp4')
    prs.save(os.path.join(OUT, 'media-av.pptx'))


if __name__ == '__main__':
    main()
