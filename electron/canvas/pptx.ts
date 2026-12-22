import { zipSync, strToU8 } from 'fflate'

// A minimal .pptx from slide images: one full-bleed picture per slide, speaker
// notes in notesSlides. Pure (no electron, no fs) so it is unit-tested; the
// export op renders the PNGs and hands them in. Follows the OOXML minimum
// PowerPoint and Keynote both open: content types, package and presentation
// rels, one master + layout + theme, and for notes a notes master + theme.

export interface PptxSlide {
  png: Uint8Array
  width: number
  height: number
  notes?: string
  name?: string
}

const EMU_PER_PX = 9525
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

export function xmlEscape(text: string): string {
  // Control characters other than tab/newline are not allowed in XML 1.0.
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function rels(items: Array<{ id: string; type: string; target: string }>): string {
  return (
    XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    items.map((r) => `<Relationship Id="${r.id}" Type="${REL}/${r.type}" Target="${r.target}"/>`).join('') +
    '</Relationships>'
  )
}

const GROUP_PROPS =
  '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'

function theme(name: string): string {
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  const line = (w: number) => `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>`
  return (
    XML + `<a:theme xmlns:a="${NS_A}" name="${name}"><a:themeElements>` +
    '<a:clrScheme name="vIDE"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' +
    '<a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>' +
    '<a:accent1><a:srgbClr val="3B6FD4"/></a:accent1><a:accent2><a:srgbClr val="D4533B"/></a:accent2>' +
    '<a:accent3><a:srgbClr val="3BAA6E"/></a:accent3><a:accent4><a:srgbClr val="D4A63B"/></a:accent4>' +
    '<a:accent5><a:srgbClr val="8B5CF6"/></a:accent5><a:accent6><a:srgbClr val="0EA5E9"/></a:accent6>' +
    '<a:hlink><a:srgbClr val="3B6FD4"/></a:hlink><a:folHlink><a:srgbClr val="8B5CF6"/></a:folHlink></a:clrScheme>' +
    '<a:fontScheme name="vIDE"><a:majorFont><a:latin typeface="Helvetica"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>' +
    '<a:minorFont><a:latin typeface="Helvetica"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    '<a:fmtScheme name="vIDE"><a:fillStyleLst>' + fill + fill + fill + '</a:fillStyleLst>' +
    '<a:lnStyleLst>' + line(6350) + line(12700) + line(19050) + '</a:lnStyleLst>' +
    '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>' +
    '<a:bgFillStyleLst>' + fill + fill + fill + '</a:bgFillStyleLst></a:fmtScheme>' +
    '</a:themeElements></a:theme>'
  )
}

function slideMaster(): string {
  return (
    XML + `<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">` +
    '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' +
    `<p:spTree>${GROUP_PROPS}</p:spTree></p:cSld>` + CLR_MAP +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>' +
    '<p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="4400"/></a:lvl1pPr></p:titleStyle>' +
    '<p:bodyStyle><a:lvl1pPr><a:defRPr sz="2800"/></a:lvl1pPr></p:bodyStyle>' +
    '<p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>'
  )
}

function slideLayout(): string {
  return (
    XML + `<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="blank" preserve="1">` +
    `<p:cSld name="Blank"><p:spTree>${GROUP_PROPS}</p:spTree></p:cSld>` +
    '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'
  )
}

// A notes master with the two placeholders a notes page needs.
function notesMaster(): string {
  const ph = (id: number, name: string, type: string, idx: string, x: number, y: number, cx: number, cy: number, extra = '') =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"${type === 'sldImg' ? ' noRot="1" noChangeAspect="1"' : ''}/></p:cNvSpPr>` +
    `<p:nvPr><p:ph type="${type}"${idx ? ` idx="${idx}"` : ''}/></p:nvPr></p:nvSpPr>` +
    `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${extra}</p:spPr>` +
    (type === 'body' ? '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>' : '') +
    '</p:sp>'
  return (
    XML + `<p:notesMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">` +
    '<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>' +
    `<p:spTree>${GROUP_PROPS}` +
    ph(2, 'Slide Image Placeholder 1', 'sldImg', '2', 685800, 1143000, 5486400, 3086100, '<a:noFill/><a:ln w="12700"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln>') +
    ph(3, 'Notes Placeholder 2', 'body', '3', 685800, 4400550, 5486400, 3600450) +
    `</p:spTree></p:cSld>${CLR_MAP}` +
    '<p:notesStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1200"/></a:lvl1pPr></p:notesStyle></p:notesMaster>'
  )
}

function notesSlide(text: string): string {
  const paragraphs = text.split(/\r?\n/).map((line) => (line ? `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xmlEscape(line)}</a:t></a:r></a:p>` : '<a:p><a:endParaRPr lang="en-US"/></a:p>')).join('')
  return (
    XML + `<p:notes xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${GROUP_PROPS}` +
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>' +
    `<p:txBody><a:bodyPr/><a:lstStyle/>${paragraphs}</p:txBody></p:sp>` +
    '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>'
  )
}

// The picture fills the slide; a slide of another size than the deck's is
// scaled to fit and centered.
function slideXml(slide: PptxSlide, i: number, deck: { cx: number; cy: number }): string {
  const sw = slide.width * EMU_PER_PX
  const sh = slide.height * EMU_PER_PX
  const k = Math.min(deck.cx / sw, deck.cy / sh)
  const cx = Math.round(sw * k)
  const cy = Math.round(sh * k)
  const x = Math.round((deck.cx - cx) / 2)
  const y = Math.round((deck.cy - cy) / 2)
  const name = xmlEscape(slide.name || `Slide ${i + 1}`)
  return (
    XML + `<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${GROUP_PROPS}` +
    `<p:pic><p:nvPicPr><p:cNvPr id="2" name="${name}" descr="${name}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>` +
    '<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
    `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>` +
    '</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>'
  )
}

export function buildPptx(slides: PptxSlide[], options: { title?: string } = {}): Uint8Array {
  if (slides.length === 0) throw new Error('A presentation needs at least one slide')
  const hasNotes = slides.some((s) => s.notes?.trim())
  const deck = { cx: slides[0].width * EMU_PER_PX, cy: slides[0].height * EMU_PER_PX }
  const title = xmlEscape(options.title ?? 'Presentation')
  const files: Record<string, Uint8Array> = {}
  const add = (path: string, text: string) => { files[path] = strToU8(text) }
  const notesOf = (i: number) => slides[i].notes?.trim() ?? ''

  const overrides = [
    ['/ppt/presentation.xml', 'presentationml.presentation.main'],
    ['/ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster'],
    ['/ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout'],
    ['/ppt/theme/theme1.xml', 'theme'],
    ...slides.map((_, i) => [`/ppt/slides/slide${i + 1}.xml`, 'presentationml.slide']),
    ...(hasNotes ? [['/ppt/notesMasters/notesMaster1.xml', 'presentationml.notesMaster'], ['/ppt/theme/theme2.xml', 'theme']] : []),
    ...slides.flatMap((_, i) => (notesOf(i) ? [[`/ppt/notesSlides/notesSlide${i + 1}.xml`, 'presentationml.notesSlide']] : [])),
  ]
  const ctype = (kind: string) => (kind === 'theme' ? 'application/vnd.openxmlformats-officedocument.theme+xml' : `application/vnd.openxmlformats-officedocument.${kind}+xml`)
  add('[Content_Types].xml',
    XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
    overrides.map(([part, kind]) => `<Override PartName="${part}" ContentType="${ctype(kind)}"/>`).join('') +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>')
  add('_rels/.rels', rels([
    { id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' },
    { id: 'rId2', type: 'extended-properties', target: 'docProps/app.xml' },
  ]).replace('</Relationships>',
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'))
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z')
  add('docProps/core.xml',
    XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
    'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
    `<dc:title>${title}</dc:title><dc:creator>vIDE Canvas</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`)
  add('docProps/app.xml',
    XML + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
    `<Application>vIDE Canvas</Application><Slides>${slides.length}</Slides><Notes>${slides.filter((_, i) => notesOf(i)).length}</Notes></Properties>`)

  // presentation.xml: rId1 master, rId2 theme, rId3.. slides, then notes master.
  const slideRel = (i: number) => `rId${i + 3}`
  const notesMasterRel = `rId${slides.length + 3}`
  add('ppt/presentation.xml',
    XML + `<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" saveSubsetFonts="1">` +
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    (hasNotes ? `<p:notesMasterIdLst><p:notesMasterId r:id="${notesMasterRel}"/></p:notesMasterIdLst>` : '') +
    `<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="${slideRel(i)}"/>`).join('')}</p:sldIdLst>` +
    `<p:sldSz cx="${deck.cx}" cy="${deck.cy}"/><p:notesSz cx="6858000" cy="9144000"/>` +
    '<p:defaultTextStyle><a:lvl1pPr marL="0" algn="l"><a:defRPr sz="1800"/></a:lvl1pPr></p:defaultTextStyle></p:presentation>')
  add('ppt/_rels/presentation.xml.rels', rels([
    { id: 'rId1', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' },
    { id: 'rId2', type: 'theme', target: 'theme/theme1.xml' },
    ...slides.map((_, i) => ({ id: slideRel(i), type: 'slide', target: `slides/slide${i + 1}.xml` })),
    ...(hasNotes ? [{ id: notesMasterRel, type: 'notesMaster', target: 'notesMasters/notesMaster1.xml' }] : []),
  ]))

  add('ppt/slideMasters/slideMaster1.xml', slideMaster())
  add('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([
    { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
    { id: 'rId2', type: 'theme', target: '../theme/theme1.xml' },
  ]))
  add('ppt/slideLayouts/slideLayout1.xml', slideLayout())
  add('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]))
  add('ppt/theme/theme1.xml', theme('vIDE'))

  if (hasNotes) {
    add('ppt/notesMasters/notesMaster1.xml', notesMaster())
    add('ppt/notesMasters/_rels/notesMaster1.xml.rels', rels([{ id: 'rId1', type: 'theme', target: '../theme/theme2.xml' }]))
    add('ppt/theme/theme2.xml', theme('vIDE Notes'))
  }

  slides.forEach((slide, i) => {
    const n = i + 1
    add(`ppt/slides/slide${n}.xml`, slideXml(slide, i, deck))
    files[`ppt/media/image${n}.png`] = slide.png
    add(`ppt/slides/_rels/slide${n}.xml.rels`, rels([
      { id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' },
      { id: 'rId2', type: 'image', target: `../media/image${n}.png` },
      ...(notesOf(i) ? [{ id: 'rId3', type: 'notesSlide', target: `../notesSlides/notesSlide${n}.xml` }] : []),
    ]))
    if (notesOf(i)) {
      add(`ppt/notesSlides/notesSlide${n}.xml`, notesSlide(notesOf(i)))
      add(`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`, rels([
        { id: 'rId1', type: 'notesMaster', target: '../notesMasters/notesMaster1.xml' },
        { id: 'rId2', type: 'slide', target: `../slides/slide${n}.xml` },
      ]))
    }
  })

  // [Content_Types].xml first, as Office writes it; PNGs are already compressed.
  const ordered: Record<string, [Uint8Array, { level: 0 | 6 }]> = {}
  const names = ['[Content_Types].xml', ...Object.keys(files).filter((f) => f !== '[Content_Types].xml')]
  for (const name of names) ordered[name] = [files[name], { level: name.endsWith('.png') ? 0 : 6 }]
  return zipSync(ordered)
}
