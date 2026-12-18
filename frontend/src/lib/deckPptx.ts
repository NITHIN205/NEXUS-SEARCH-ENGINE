import pptxgen from 'pptxgenjs';
import type { DesignedSlide, El } from './deck';

/** Writes designed slides to a real PowerPoint (.pptx) file. `images` maps a picture ref to a data: URL. */
export async function deckToPptx(slides: DesignedSlide[], images: Map<string, string>, title: string): Promise<Blob> {
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 × 7.5 in, 16:9
  pptx.title = title;
  pptx.company = 'NEXUS';
  pptx.author = 'NEXUS AI';

  for (const s of slides) {
    const slide = pptx.addSlide();
    slide.background = { color: s.bg };
    for (const el of s.els) add(pptx, slide, el, images);
    if (s.notes) slide.addNotes(s.notes);
  }
  return (await pptx.write({ outputType: 'blob' })) as Blob;
}

type Slide = ReturnType<pptxgen['addSlide']>;

function add(pptx: pptxgen, slide: Slide, el: El, images: Map<string, string>) {
  switch (el.kind) {
    case 'rect':
    case 'ellipse': {
      const shape = el.kind === 'ellipse' ? pptx.ShapeType.ellipse : el.radius ? pptx.ShapeType.roundRect : pptx.ShapeType.rect;
      slide.addShape(shape, {
        x: el.x, y: el.y, w: el.w, h: el.h,
        fill: { color: el.fill, transparency: el.alpha ?? 0 },
        line: el.line ? { color: el.line, width: 1 } : { type: 'none' },
        ...(el.kind === 'rect' && el.radius ? { rectRadius: el.radius } : {}),
      });
      break;
    }
    case 'line':
      slide.addShape(pptx.ShapeType.line, { x: el.x, y: el.y, w: el.w, h: el.h, line: { color: el.color, width: el.width } });
      break;
    case 'image': {
      const data = images.get(el.ref);
      if (data) slide.addImage({ data, x: el.x, y: el.y, w: el.w, h: el.h });
      break;
    }
    case 'text': {
      const paras = el.paras.filter((p) => p.trim());
      if (!paras.length) break;
      const base = {
        x: el.x, y: el.y, w: el.w, h: el.h, margin: 0,
        fontFace: el.font, fontSize: el.size, color: el.color, bold: el.bold, italic: el.italic,
        align: el.align ?? 'left', valign: el.valign ?? 'top',
        lineSpacingMultiple: el.spacing ?? 1.05,
        ...(el.letter ? { charSpacing: el.letter } : {}),
        ...(el.alpha ? { transparency: el.alpha } : {}),
      } as const;
      if (el.bullet) {
        slide.addText(
          paras.map((p) => ({ text: p, options: { bullet: { code: '25A0', indent: el.size * 1.3 }, breakLine: true, paraSpaceAfter: el.size * 0.55 } })),
          base,
        );
      } else if (paras.length > 1) {
        slide.addText(paras.map((p) => ({ text: p, options: { breakLine: true } })), base);
      } else {
        slide.addText(paras[0], base);
      }
      break;
    }
  }
}
