import { describe, expect, it } from 'vitest';
import { parseGunInfo, parseGunSvg, parseLimberedSide } from '../src/counters';

/** A 5/8" Gun counter face as VASL draws it: the MA, ROF, B#, type, M# (with its ring) and the 360° mount ring. */
const face = (o: { ma: string; rof?: number; b?: number; m: number; ring?: 'none' | 'stroked' | 'white'; turret?: boolean; limbered?: boolean }) => `<svg>
<!-- MA --><svg><text x="1">${o.ma}</text></svg>
<!-- ROF --><svg>${o.rof ? `<text x="1"><tspan>${o.rof}</tspan></text>\n<rect/>` : ''}</svg>
${o.b ? `<text x="2"><tspan>B${o.b}</tspan></text>` : ''}
<!-- Gun Type --><svg><text x="3">AT</text></svg>
<!-- Fast Turret --><svg><circle style="${o.turret ? 'stroke:white' : 'stroke:none'}"></circle></svg>
<!-- Manhandling # --><svg>${o.ring === 'stroked' ? '<circle r="4.20" style="display:inline;fill:none;fill-opacity:1;stroke:black;stroke-width:0.36"></circle>' : o.ring === 'white' ? '<circle r="4.20" style="display:inline;fill:white;stroke:none"></circle>' : ''}<text x="4">${o.m}</text></svg>
<!-- Manhandling --><svg><text x="5">M</text></svg>
${o.limbered ? '<text x="6">Limbered</text>' : ''}
</svg>`;

describe('Gun movement data (ASLRB C10.11, C10.24-C10.26; Ordnance Listing key)', () => {
  it('reads NM, RFNM, LF, h-d and Tow NA from the counter notes', () => {
    expect(parseGunInfo('s8,H6,NM').movement).toEqual({ nm: true });
    expect(parseGunInfo('AP6,No IF,RFNM').movement).toEqual({ rfnm: true });
    expect(parseGunInfo('s8,LF').movement).toEqual({ lf: true });
    expect(parseGunInfo('QSU,s8,H5,h-d').movement).toEqual({ hd: true });
    expect(parseGunInfo('WP8,Tow NA').movement).toEqual({ towNa: true });
  });
  it('a stroked ring round the M# is a circled M# (two-thirds MP to (un)hook, C10.11); a white disc is a small target', () => {
    expect(parseGunSvg(face({ ma: '105', m: 6, ring: 'stroked' }), undefined, undefined)).toMatchObject({ m: 6, mCircled: true, targetSize: 'normal' });
    const small = parseGunSvg(face({ ma: '37L', m: 12, ring: 'white' }), undefined, undefined)!;
    expect(small.mCircled).toBeUndefined();
    expect(small.targetSize).toBe('small');
  });
  it('a Limbered Fire side gives its own barrel length, ROF, B# and mount (C10.24)', () => {
    expect(parseLimberedSide(face({ ma: '88L', rof: 1, b: 11, m: 4, turret: true, limbered: true }))).toEqual({ barrel: 'L', rof: 1, b: 11, mount: '360' });
    expect(parseLimberedSide(face({ ma: '40', rof: 2, b: 11, m: 10, limbered: true }))).toEqual({ rof: 2, b: 11, mount: 'NT' });
  });
});
